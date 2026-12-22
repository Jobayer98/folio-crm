import { Inject, Injectable } from "@nestjs/common";
import type { CreateInboxInput, SetInboxChannelsInput, SetInboxMembersInput, UpdateInboxInput } from "@folio/contracts/communication";
import { channelAccounts as accounts, inboxChannels, inboxMembers, inboxes, type AssignmentStrategy } from "@folio/database/schema/communication";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, activeMembershipIds, can, resolveActor, teamNames, type ActorContext } from "../tenancy/public.js";
import type { InboxView } from "./types.js";

const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This inbox changed since you loaded it. Reload and try again.");
const duplicate = () => apiError(409, "DUPLICATE_NAME", "Another inbox already has this name.", { name: "Another inbox already has this name." });
const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can manage inboxes.");

function sqlState(error: unknown): string | undefined {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

type InboxRow = typeof inboxes.$inferSelect;

/**
 * Inboxes (BR-COM-002): a name, an optional team, active members, the mailboxes that feed it and the default
 * assignment. `inboxes.manage` (Owners, Admins) changes them; other members see the inboxes they belong to.
 */
@Injectable()
export class Inboxes {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext): Promise<{ data: InboxView[] }> {
    const loaded = await this.run(actor, async (tx, caller) => {
      const managed = can(caller, "inboxes.manage");
      const rows = managed
        ? await tx.select().from(inboxes).where(eq(inboxes.workspaceId, caller.workspaceId)).orderBy(asc(sql`lower(${inboxes.name})`), asc(inboxes.id))
        : await tx
            .select({ inbox: inboxes })
            .from(inboxMembers)
            .innerJoin(inboxes, and(eq(inboxes.workspaceId, inboxMembers.workspaceId), eq(inboxes.id, inboxMembers.inboxId)))
            .where(and(eq(inboxMembers.workspaceId, caller.workspaceId), eq(inboxMembers.membershipId, caller.membershipId)))
            .orderBy(asc(sql`lower(${inboxes.name})`), asc(inboxes.id))
            .then((found) => found.map((entry) => entry.inbox));
      return this.details(tx, caller.workspaceId, rows);
    });
    return { data: await this.views(actor, loaded) };
  }

  async create(actor: ActorContext, input: CreateInboxInput): Promise<{ data: InboxView }> {
    const id = await this.manage(actor, async (tx, caller) => {
      await this.assertTeam(tx, caller.workspaceId, input.teamId ?? null);
      const [row] = await this.unique(() =>
        tx
          .insert(inboxes)
          .values({
            workspaceId: caller.workspaceId,
            name: input.name,
            teamId: input.teamId?.toLowerCase() ?? null,
            assignmentStrategy: input.assignmentStrategy ?? "UNASSIGNED",
          })
          .returning({ id: inboxes.id }),
      );
      const inboxId = row?.id as string;
      await append(tx, member(caller), {
        action: "inbox.created",
        entityType: "inbox",
        entityId: inboxId,
        changes: { name: input.name, teamId: input.teamId ?? null, assignmentStrategy: input.assignmentStrategy ?? "UNASSIGNED" },
      });
      return inboxId;
    });
    return this.one(actor, id);
  }

  async update(actor: ActorContext, inboxId: string, input: UpdateInboxInput): Promise<{ data: InboxView }> {
    await this.manage(actor, async (tx, caller) => {
      const row = await this.lock(tx, caller, inboxId, input.expectedVersion);
      if (input.teamId !== undefined) await this.assertTeam(tx, caller.workspaceId, input.teamId);
      const next = {
        name: input.name ?? row.name,
        teamId: input.teamId === undefined ? row.teamId : (input.teamId?.toLowerCase() ?? null),
        assignmentStrategy: (input.assignmentStrategy ?? row.assignmentStrategy) as AssignmentStrategy,
      };
      const changes = Object.fromEntries(
        (["name", "teamId", "assignmentStrategy"] as const).flatMap((key) => (next[key] !== row[key] ? [[key, { old: row[key], new: next[key] }]] : [])),
      );
      if (Object.keys(changes).length === 0) return;
      await this.unique(() =>
        tx
          .update(inboxes)
          .set({ ...next, version: sql`${inboxes.version} + 1`, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(inboxes.workspaceId, caller.workspaceId), eq(inboxes.id, inboxId))),
      );
      await append(tx, member(caller), { action: "inbox.updated", entityType: "inbox", entityId: inboxId, changes });
    });
    return this.one(actor, inboxId);
  }

  /** Deleting an inbox ends its memberships and frees its mailboxes; the mailboxes themselves stay. */
  async delete(actor: ActorContext, inboxId: string): Promise<void> {
    await this.manage(actor, async (tx, caller) => {
      const [row] = await tx
        .select({ name: inboxes.name })
        .from(inboxes)
        .where(and(eq(inboxes.workspaceId, caller.workspaceId), eq(inboxes.id, inboxId)))
        .for("update");
      if (!row) throw notFound();
      await tx.delete(inboxes).where(and(eq(inboxes.workspaceId, caller.workspaceId), eq(inboxes.id, inboxId)));
      await append(tx, member(caller), { action: "inbox.deleted", entityType: "inbox", entityId: inboxId, changes: { name: row.name } });
    });
  }

  /** The whole member list. Members must be active; each one added or removed is audited. */
  async setMembers(actor: ActorContext, inboxId: string, { expectedVersion, membershipIds }: SetInboxMembersInput): Promise<{ data: InboxView }> {
    await this.manage(actor, async (tx, caller) => {
      await this.lock(tx, caller, inboxId, expectedVersion);
      const wanted = [...new Set(membershipIds.map((id) => id.toLowerCase()))];
      const active = await activeMembershipIds(tx, caller.workspaceId, wanted);
      const inactive = wanted.find((id) => !active.has(id));
      if (inactive) throw apiError(400, "MEMBER_NOT_ACTIVE", "Choose active members of this workspace.", { membershipIds: "Choose active members of this workspace." });
      const current = await tx
        .select({ membershipId: inboxMembers.membershipId })
        .from(inboxMembers)
        .where(and(eq(inboxMembers.workspaceId, caller.workspaceId), eq(inboxMembers.inboxId, inboxId)));
      const had = new Set(current.map((entry) => entry.membershipId));
      const added = wanted.filter((id) => !had.has(id));
      const removed = [...had].filter((id) => !wanted.includes(id));
      if (removed.length) {
        await tx
          .delete(inboxMembers)
          .where(and(eq(inboxMembers.workspaceId, caller.workspaceId), eq(inboxMembers.inboxId, inboxId), inArray(inboxMembers.membershipId, removed)));
      }
      if (added.length) await tx.insert(inboxMembers).values(added.map((membershipId) => ({ workspaceId: caller.workspaceId, inboxId, membershipId })));
      for (const membershipId of added) {
        await append(tx, member(caller), { action: "inbox.member-added", entityType: "inbox", entityId: inboxId, changes: { membershipId } });
      }
      for (const membershipId of removed) {
        await append(tx, member(caller), { action: "inbox.member-removed", entityType: "inbox", entityId: inboxId, changes: { membershipId } });
      }
      if (added.length || removed.length) await this.touch(tx, caller.workspaceId, inboxId);
    });
    return this.one(actor, inboxId);
  }

  /**
   * The whole list of mailboxes feeding the inbox. A mailbox feeds at most one inbox (409 `ACCOUNT_IN_USE`); a disconnected
   * one feeds none; a personal one only by its owner's choice (BR-COM-002).
   */
  async setChannels(actor: ActorContext, inboxId: string, input: SetInboxChannelsInput): Promise<{ data: InboxView }> {
    await this.manage(actor, async (tx, caller) => {
      await this.lock(tx, caller, inboxId, input.expectedVersion);
      const wanted = [...new Set(input.channelAccountIds.map((id) => id.toLowerCase()))];
      const found = wanted.length
        ? await tx
            .select({ id: accounts.id, kind: accounts.kind, owner: accounts.ownerMembershipId, status: accounts.status })
            .from(accounts)
            .where(and(eq(accounts.workspaceId, caller.workspaceId), inArray(accounts.id, wanted)))
            .for("update")
        : [];
      const byId = new Map(found.map((row) => [row.id, row]));
      const current = await tx
        .select({ accountId: inboxChannels.channelAccountId })
        .from(inboxChannels)
        .where(and(eq(inboxChannels.workspaceId, caller.workspaceId), eq(inboxChannels.inboxId, inboxId)));
      const had = new Set(current.map((entry) => entry.accountId));
      const added = wanted.filter((id) => !had.has(id));
      for (const id of added) {
        const account = byId.get(id);
        // Another member's personal mailbox is not the caller's to know about.
        if (!account || (account.kind === "PERSONAL" && account.owner !== caller.membershipId)) {
          throw apiError(400, "ACCOUNT_NOT_FOUND", "Choose mailboxes you can add to an inbox.", { channelAccountIds: "Choose mailboxes you can add to an inbox." });
        }
        if (account.status === "DISCONNECTED") {
          throw apiError(409, "ACCOUNT_DISCONNECTED", "A disconnected mailbox can't feed an inbox. Connect it again first.");
        }
      }
      const elsewhere = added.length
        ? await tx
            .select({ accountId: inboxChannels.channelAccountId })
            .from(inboxChannels)
            .where(and(eq(inboxChannels.workspaceId, caller.workspaceId), inArray(inboxChannels.channelAccountId, added)))
        : [];
      if (elsewhere.length) throw apiError(409, "ACCOUNT_IN_USE", "A mailbox can feed only one inbox. Remove it from the other inbox first.");
      const removed = [...had].filter((id) => !wanted.includes(id));
      if (removed.length) {
        await tx
          .delete(inboxChannels)
          .where(and(eq(inboxChannels.workspaceId, caller.workspaceId), eq(inboxChannels.inboxId, inboxId), inArray(inboxChannels.channelAccountId, removed)));
      }
      if (added.length) {
        try {
          await tx.transaction((step) =>
            step.insert(inboxChannels).values(added.map((channelAccountId) => ({ workspaceId: caller.workspaceId, inboxId, channelAccountId }))),
          );
        } catch (error) {
          // Two inboxes taking the same mailbox at once: the key decides.
          if (sqlState(error) === "23505") throw apiError(409, "ACCOUNT_IN_USE", "A mailbox can feed only one inbox. Remove it from the other inbox first.");
          throw error;
        }
      }
      if (added.length || removed.length) {
        await this.touch(tx, caller.workspaceId, inboxId);
        await append(tx, member(caller), { action: "inbox.updated", entityType: "inbox", entityId: inboxId, changes: { channels: { added, removed } } });
      }
    });
    return this.one(actor, inboxId);
  }

  private async one(actor: ActorContext, inboxId: string): Promise<{ data: InboxView }> {
    const loaded = await this.run(actor, async (tx, caller) => {
      const rows = await tx.select().from(inboxes).where(and(eq(inboxes.workspaceId, caller.workspaceId), eq(inboxes.id, inboxId)));
      return this.details(tx, caller.workspaceId, rows);
    });
    const [view] = await this.views(actor, loaded);
    if (!view) throw notFound();
    return { data: view };
  }

  private async lock(tx: Transaction, caller: ActorContext, inboxId: string, expectedVersion: number) {
    const [row] = await tx
      .select()
      .from(inboxes)
      .where(and(eq(inboxes.workspaceId, caller.workspaceId), eq(inboxes.id, inboxId)))
      .for("update");
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private touch(tx: Transaction, workspaceId: string, inboxId: string) {
    return tx
      .update(inboxes)
      .set({ version: sql`${inboxes.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(inboxes.workspaceId, workspaceId), eq(inboxes.id, inboxId)));
  }

  private async assertTeam(tx: Transaction, workspaceId: string, teamId: string | null) {
    if (teamId === null) return;
    const names = await teamNames(tx, workspaceId, [teamId.toLowerCase()]);
    if (!names.size) throw apiError(400, "TEAM_NOT_FOUND", "Choose a team of this workspace.", { teamId: "Choose a team of this workspace." });
  }

  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (sqlState(error) === "23505") throw duplicate();
      throw error;
    }
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction, caller: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      return work(tx, caller);
    });
  }

  /** A change to inboxes: the caller is re-read and must still hold `inboxes.manage`. */
  private manage<T>(actor: ActorContext, work: (tx: Transaction, caller: ActorContext) => Promise<T>) {
    return this.run(actor, async (tx, caller) => {
      if (!can(caller, "inboxes.manage")) throw forbidden();
      return work(tx, caller);
    });
  }

  private async details(tx: Transaction, workspaceId: string, rows: InboxRow[]) {
    const ids = rows.map((row) => row.id);
    const memberRows = ids.length
      ? await tx
          .select({ inboxId: inboxMembers.inboxId, membershipId: inboxMembers.membershipId })
          .from(inboxMembers)
          .where(and(eq(inboxMembers.workspaceId, workspaceId), inArray(inboxMembers.inboxId, ids)))
      : [];
    const active = await activeMembershipIds(tx, workspaceId, [...new Set(memberRows.map((row) => row.membershipId))]);
    const channelRows = ids.length
      ? await tx
          .select({
            inboxId: inboxChannels.inboxId,
            id: accounts.id,
            kind: accounts.kind,
            address: accounts.address,
            displayName: accounts.displayName,
            status: accounts.status,
          })
          .from(inboxChannels)
          .innerJoin(accounts, and(eq(accounts.workspaceId, inboxChannels.workspaceId), eq(accounts.id, inboxChannels.channelAccountId)))
          .where(and(eq(inboxChannels.workspaceId, workspaceId), inArray(inboxChannels.inboxId, ids)))
          .orderBy(asc(accounts.address))
      : [];
    const teams = await teamNames(tx, workspaceId, rows.flatMap((row) => (row.teamId ? [row.teamId] : [])));
    // A deactivated member keeps their row for a later return but takes no part meanwhile.
    return { rows, members: memberRows.filter((row) => active.has(row.membershipId)), channels: channelRows, teams };
  }

  private async views(actor: ActorContext, loaded: Awaited<ReturnType<Inboxes["details"]>>): Promise<InboxView[]> {
    const names = await this.members.describeMembers(actor, [...new Set(loaded.members.map((row) => row.membershipId))]);
    return loaded.rows.map((row) => ({
      id: row.id,
      name: row.name,
      team: row.teamId ? { id: row.teamId, name: loaded.teams.get(row.teamId) ?? "" } : null,
      assignmentStrategy: row.assignmentStrategy,
      members: loaded.members
        .filter((entry) => entry.inboxId === row.id)
        .map((entry) => ({ membershipId: entry.membershipId, name: names.get(entry.membershipId)?.name ?? "Unknown member" }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      channels: loaded.channels
        .filter((entry) => entry.inboxId === row.id)
        .map((entry) => ({ id: entry.id, kind: entry.kind, address: entry.address, displayName: entry.displayName, status: entry.status })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }));
  }
}

const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
