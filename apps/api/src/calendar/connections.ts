import type { StartCalendarConnectionInput } from "@folio/contracts/calendar";
import { busyBlocks, calendarLinks as links } from "@folio/database/schema/calendar";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Response } from "express";
import { ConnectionListeners, Disconnections, IntegrationProviders, OAuthConnections, connectionStates, type ConnectedConnection } from "../integrations/public.js";
import { Database, Participants, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import { calendarHealth } from "./sync-rules.js";
import { CalendarSync } from "./sync.js";
import type { CalendarConnection, CalendarProvider } from "./types.js";

type LinkRow = typeof links.$inferSelect;

/**
 * A member's linked calendars, one per Integrations connection of a CALENDAR provider. Each belongs to the member who
 * linked it: for anyone else, an owner of the workspace too, it does not exist (404).
 */
@Injectable()
export class CalendarConnections implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(OAuthConnections) private readonly oauth: OAuthConnections,
    @Inject(Disconnections) private readonly disconnections: Disconnections,
    @Inject(CalendarSync) private readonly sync: CalendarSync,
  ) {}

  onModuleInit() {
    this.participants.register(ConnectionListeners, {
      name: "calendar.links",
      impl: {
        connected: (tx, connection) => this.connected(tx, connection),
        reauthorized: (tx, connection) => this.reauthorized(tx, connection),
        disconnected: (tx, connection) => this.disconnected(tx, connection),
      },
    });
  }

  /** The caller's linked calendars, and the providers this server offers. */
  async list(actor: ActorContext): Promise<{ data: CalendarConnection[]; providers: CalendarProvider[] }> {
    const { rows, states } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const found = await tx
        .select()
        .from(links)
        .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.membershipId, actor.membershipId), eq(links.status, "ACTIVE")))
        .orderBy(asc(links.address), asc(links.provider));
      return { rows: found, states: await connectionStates(tx, actor.workspaceId, found.map((row) => row.connectionId)) };
    });
    const offered = (await this.providers.enabled()).filter(({ category }) => category === "CALENDAR");
    return {
      data: rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        providerName: this.providers.find(row.provider)?.name ?? row.provider,
        address: row.address,
        health: calendarHealth(row, states.get(row.connectionId)?.status),
        lastSyncedAt: row.lastSuccessAt?.toISOString() ?? null,
        lastErrorCode: row.lastErrorCode,
        version: row.version,
      })),
      providers: offered.map(({ code, name }) => ({ code, name })),
    };
  }

  /** The provider's consent page. The link itself is made when the member comes back, together with the connection. */
  start(actor: ActorContext, res: Response, sessionKey: Buffer, input: StartCalendarConnectionInput) {
    if (this.providers.find(input.provider)?.category !== "CALENDAR") throw apiError(400, "PROVIDER_NOT_AVAILABLE", "This provider is not available on this server.");
    return this.oauth.start(actor, res, sessionKey, input.provider, undefined, "PERSONAL");
  }

  /** The consent page again for the same account, when access ended at the provider. */
  async reauthorize(actor: ActorContext, res: Response, sessionKey: Buffer, linkId: string, expectedVersion: number) {
    const { row, version } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor, "meetings.write");
      const own = await this.own(tx, caller, linkId, expectedVersion);
      const state = (await connectionStates(tx, actor.workspaceId, [own.connectionId])).get(own.connectionId);
      if (!state) throw notFound();
      return { row: own, version: state.version };
    });
    return this.oauth.start(actor, res, sessionKey, row.provider, { connectionId: row.connectionId, expectedVersion: version }, "PERSONAL");
  }

  /** Ends the connection through Integrations; the listener then ends the link in the same transaction. */
  async disconnect(actor: ActorContext, linkId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      // Whoever may see the calendar at all can always take back access to their own.
      const caller = await this.caller(tx, actor, "meetings.read");
      const row = await this.own(tx, caller, linkId, expectedVersion);
      await this.disconnections.revokeIn(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, row.connectionId);
    });
    return this.list(actor);
  }

  /** Re-reads the caller in this transaction, so a member who lost the right since the request began is refused. */
  private async caller(tx: Transaction, actor: ActorContext, right: "meetings.read" | "meetings.write") {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, right)) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
    return caller;
  }

  private async own(tx: Transaction, caller: ActorContext, linkId: string, expectedVersion: number): Promise<LinkRow> {
    const [row] = await tx
      .select()
      .from(links)
      .where(and(eq(links.workspaceId, caller.workspaceId), eq(links.id, linkId), eq(links.membershipId, caller.membershipId), eq(links.status, "ACTIVE")));
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This calendar changed since you loaded it. Reload and try again.");
    return row;
  }

  /** Linking an account again takes up its earlier link, and with it the events Folio already wrote there. */
  private async connected(tx: Transaction, connection: ConnectedConnection) {
    const { workspaceId, ownerMembershipId: membershipId, connectionId, provider, address } = connection;
    if (connection.category !== "CALENDAR" || !address || !membershipId) return;
    const [row] = await tx
      .insert(links)
      .values({ workspaceId, membershipId, connectionId, provider, address })
      .onConflictDoUpdate({
        target: [links.workspaceId, links.membershipId, links.provider, links.address],
        set: {
          connectionId,
          status: "ACTIVE",
          watchExpiresAt: null,
          lastSuccessAt: null,
          lastErrorAt: null,
          lastErrorCode: null,
          failures: 0,
          version: sql`${links.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        },
      })
      .returning({ id: links.id });
    if (row) this.database.afterCommit(() => this.sync.request(workspaceId, row.id));
  }

  private async reauthorized(tx: Transaction, { workspaceId, connectionId }: { workspaceId: string; connectionId: string }) {
    const [row] = await tx
      .update(links)
      .set({ watchExpiresAt: null, failures: 0, lastErrorCode: null, version: sql`${links.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(links.workspaceId, workspaceId), eq(links.connectionId, connectionId), eq(links.status, "ACTIVE")))
      .returning({ id: links.id });
    if (row) this.database.afterCommit(() => this.sync.request(workspaceId, row.id));
  }

  /** The busy times go at once. What the calendar holds stays known, for when the same account is linked again. */
  private async disconnected(tx: Transaction, { workspaceId, connectionId }: { workspaceId: string; connectionId: string }) {
    const [row] = await tx
      .update(links)
      .set({ status: "DISCONNECTED", version: sql`${links.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(links.workspaceId, workspaceId), eq(links.connectionId, connectionId)))
      .returning({ id: links.id });
    if (row) await tx.delete(busyBlocks).where(and(eq(busyBlocks.workspaceId, workspaceId), eq(busyBlocks.linkId, row.id)));
  }
}
