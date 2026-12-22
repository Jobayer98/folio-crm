import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { StartMailboxConnectionInput } from "@folio/contracts/communication";
import { channelAccounts as accounts, channelSyncStates as syncStates, inboxChannels, type ChannelAccountStatus } from "@folio/database/schema/communication";
import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import { append, type AuditActor } from "../audit/public.js";
import {
  ConnectionListeners,
  Disconnections,
  IntegrationProviders,
  OAuthConnections,
  connectionStates,
  type ConnectedConnection,
} from "../integrations/public.js";
import { Database, Participants, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, resolveActor, type ActorContext } from "../tenancy/public.js";
import { MailboxSync } from "./sync.js";
import type { ChannelAccountView, MailboxProvider } from "./types.js";

const iso = (value: Date | null) => (value ? value.toISOString() : null);
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This mailbox changed since you loaded it. Reload and try again.");
const disconnected = () => apiError(409, "ACCOUNT_DISCONNECTED", "This mailbox is disconnected. Connect it again instead.");

type AccountRow = typeof accounts.$inferSelect;

/**
 * Mailbox accounts (BR-COM-001), one per Integrations connection of a MAILBOX provider. A member manages their own
 * PERSONAL accounts; Owners and Admins (`integrations.manage`) the SHARED ones. Nobody else learns that an account
 * exists: it answers 404.
 */
@Injectable()
export class ChannelAccounts implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(OAuthConnections) private readonly oauth: OAuthConnections,
    @Inject(Disconnections) private readonly disconnections: Disconnections,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(MailboxSync) private readonly sync: MailboxSync,
  ) {}

  onModuleInit() {
    this.participants.register(ConnectionListeners, {
      name: "communication.channel-accounts",
      impl: {
        connected: (tx, connection) => this.connected(tx, connection),
        disconnected: (tx, connection) => this.disconnected(tx, connection),
      },
    });
  }

  /** Mailbox providers this server offers, for the connect buttons. */
  providerList(): { data: MailboxProvider[] } {
    return {
      data: this.providers
        .enabled()
        .filter((descriptor) => descriptor.category === "MAILBOX")
        .map((descriptor) => ({ code: descriptor.code, name: descriptor.name })),
    };
  }

  async list(actor: ActorContext): Promise<{ data: ChannelAccountView[] }> {
    const { rows, states, inboxOf, syncs } = await this.run(actor, async (tx, caller) => {
      const found = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.workspaceId, caller.workspaceId), visibleTo(caller)))
        .orderBy(asc(accounts.kind), asc(accounts.address), asc(accounts.id));
      return this.context(tx, caller.workspaceId, found);
    });
    return { data: await this.views(actor, rows, states, inboxOf, syncs) };
  }

  async get(actor: ActorContext, accountId: string): Promise<{ data: ChannelAccountView }> {
    const { rows, states, inboxOf, syncs } = await this.run(actor, async (tx, caller) => {
      const found = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.workspaceId, caller.workspaceId), eq(accounts.id, accountId), visibleTo(caller)));
      return this.context(tx, caller.workspaceId, found);
    });
    const [view] = await this.views(actor, rows, states, inboxOf, syncs);
    if (!view) throw notFound();
    return { data: view };
  }

  /**
   * `startMailboxConnection`: the provider's consent page. The account itself is made when the member comes back, in
   * the same transaction as the connection.
   */
  start(actor: ActorContext, res: Response, sessionKey: Buffer, input: StartMailboxConnectionInput) {
    if (this.providers.find(input.provider)?.category !== "MAILBOX") {
      throw apiError(400, "PROVIDER_NOT_AVAILABLE", "This provider is not available on this server.");
    }
    return this.oauth.start(actor, res, sessionKey, input.provider, undefined, input.kind === "PERSONAL" ? "PERSONAL" : "WORKSPACE");
  }

  /** Pausing stops sync and sending; the connection and its tokens stay. */
  pause(actor: ActorContext, accountId: string, expectedVersion: number) {
    return this.setStatus(actor, accountId, expectedVersion, "PAUSED");
  }

  resume(actor: ActorContext, accountId: string, expectedVersion: number) {
    return this.setStatus(actor, accountId, expectedVersion, "ACTIVE");
  }

  /** Disconnecting revokes the connection through Integrations; the listener then marks the account. */
  async disconnect(actor: ActorContext, accountId: string, expectedVersion: number) {
    await this.run(actor, async (tx, caller) => {
      const row = await this.lockManaged(tx, caller, accountId, expectedVersion);
      if (row.status === "DISCONNECTED") throw disconnected();
      await this.disconnections.revokeIn(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, row.connectionId);
    });
    return this.get(actor, accountId);
  }

  private async setStatus(actor: ActorContext, accountId: string, expectedVersion: number, status: "ACTIVE" | "PAUSED") {
    await this.run(actor, async (tx, caller) => {
      // A resumed mailbox catches up at once rather than at the next poll.
      if (status === "ACTIVE") this.database.afterCommit(() => this.sync.request(caller.workspaceId, accountId));
      const row = await this.lockManaged(tx, caller, accountId, expectedVersion);
      if (row.status === "DISCONNECTED") throw disconnected();
      if (row.status === status) return;
      await tx
        .update(accounts)
        .set({ status, version: sql`${accounts.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(accounts.workspaceId, caller.workspaceId), eq(accounts.id, accountId)));
    });
    return this.get(actor, accountId);
  }

  /** The account, locked, if the caller may manage it: its owner for a personal one, Owners and Admins for a shared one. */
  private async lockManaged(tx: Transaction, caller: ActorContext, accountId: string, expectedVersion: number) {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.workspaceId, caller.workspaceId), eq(accounts.id, accountId), visibleTo(caller)))
      .for("update");
    // Visible means manageable: a shared mailbox is visible only to those who manage integrations.
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  /** Listener: a new connection of a MAILBOX provider becomes an account, in the connection's transaction. */
  private async connected(tx: Transaction, connection: ConnectedConnection) {
    if (connection.category !== "MAILBOX" || !connection.address) return;
    const kind = connection.scope === "PERSONAL" ? "PERSONAL" : "SHARED";
    const [row] = await tx
      .insert(accounts)
      .values({
        workspaceId: connection.workspaceId,
        connectionId: connection.connectionId,
        kind,
        ownerMembershipId: kind === "PERSONAL" ? connection.ownerMembershipId : null,
        address: connection.address,
        displayName: connection.displayName,
      })
      .returning({ id: accounts.id });
    await append(tx, { type: "MEMBER", workspaceId: connection.workspaceId, membershipId: connection.actorMembershipId }, {
      action: "channel-account.connected",
      entityType: "channel-account",
      entityId: row?.id as string,
      changes: { kind, provider: connection.provider, connectionId: connection.connectionId },
    });
    const accountId = row?.id as string;
    this.database.afterCommit(() => this.sync.request(connection.workspaceId, accountId));
  }

  /** Listener: a revoked connection's account stops at once and leaves its inbox. */
  private async disconnected(tx: Transaction, connection: { workspaceId: string; connectionId: string; actor: AuditActor }) {
    const [row] = await tx
      .update(accounts)
      .set({ status: "DISCONNECTED", version: sql`${accounts.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(accounts.workspaceId, connection.workspaceId), eq(accounts.connectionId, connection.connectionId)))
      .returning({ id: accounts.id, kind: accounts.kind });
    if (!row) return;
    await tx.delete(inboxChannels).where(and(eq(inboxChannels.workspaceId, connection.workspaceId), eq(inboxChannels.channelAccountId, row.id)));
    await append(tx, connection.actor, {
      action: "channel-account.disconnected",
      entityType: "channel-account",
      entityId: row.id,
      changes: { kind: row.kind, connectionId: connection.connectionId, status: "DISCONNECTED" },
    });
  }

  /** The caller as they are now, in the workspace's unit of work. */
  private run<T>(actor: ActorContext, work: (tx: Transaction, caller: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      return work(tx, caller);
    });
  }

  private async context(tx: Transaction, workspaceId: string, rows: AccountRow[]) {
    const states = await connectionStates(tx, workspaceId, rows.map((row) => row.connectionId));
    const fed = rows.length
      ? await tx
          .select({ accountId: inboxChannels.channelAccountId, inboxId: inboxChannels.inboxId })
          .from(inboxChannels)
          .where(and(eq(inboxChannels.workspaceId, workspaceId), inArray(inboxChannels.channelAccountId, rows.map((row) => row.id))))
      : [];
    const synced = rows.length
      ? await tx
          .select({ accountId: syncStates.channelAccountId, lastSuccessAt: syncStates.lastSuccessAt, lastErrorCode: syncStates.lastErrorCode, lagSeconds: syncStates.lagSeconds })
          .from(syncStates)
          .where(and(eq(syncStates.workspaceId, workspaceId), inArray(syncStates.channelAccountId, rows.map((row) => row.id))))
      : [];
    return {
      rows,
      states,
      inboxOf: new Map(fed.map((entry) => [entry.accountId, entry.inboxId])),
      syncs: new Map(synced.map((entry) => [entry.accountId, entry])),
    };
  }

  private async views(
    actor: ActorContext,
    rows: AccountRow[],
    states: Awaited<ReturnType<typeof connectionStates>>,
    inboxOf: Map<string, string>,
    syncs: Map<string, { lastSuccessAt: Date | null; lastErrorCode: string | null; lagSeconds: number | null }>,
  ): Promise<ChannelAccountView[]> {
    const owners = await this.members.describeMembers(
      actor,
      rows.flatMap((row) => (row.ownerMembershipId ? [row.ownerMembershipId] : [])),
    );
    return rows.map((row) => {
      const state = states.get(row.connectionId);
      return {
        id: row.id,
        kind: row.kind,
        channelType: row.channelType,
        address: row.address,
        displayName: row.displayName,
        status: row.status as ChannelAccountStatus,
        owner: row.ownerMembershipId ? { membershipId: row.ownerMembershipId, name: owners.get(row.ownerMembershipId)?.name ?? "Unknown member" } : null,
        provider: state?.provider ?? "",
        providerName: (state && this.providers.find(state.provider)?.name) ?? state?.provider ?? "",
        connection: {
          status: state?.status ?? "REVOKED",
          lastSuccessAt: iso(state?.lastSuccessAt ?? null),
          lastErrorCode: state?.lastErrorCode ?? null,
        },
        sync: {
          lastSuccessAt: iso(syncs.get(row.id)?.lastSuccessAt ?? null),
          lastErrorCode: syncs.get(row.id)?.lastErrorCode ?? null,
          lagSeconds: syncs.get(row.id)?.lagSeconds ?? null,
        },
        inboxId: inboxOf.get(row.id) ?? null,
        createdAt: row.createdAt.toISOString(),
        version: row.version,
      };
    });
  }
}

/** A member sees their own personal accounts; Owners and Admins also every shared one. */
function visibleTo(caller: ActorContext): SQL {
  const own = and(eq(accounts.kind, "PERSONAL"), eq(accounts.ownerMembershipId, caller.membershipId)) as SQL;
  return can(caller, "integrations.manage") ? (or(own, eq(accounts.kind, "SHARED")) as SQL) : own;
}
