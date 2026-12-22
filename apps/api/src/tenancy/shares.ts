import { Inject, Injectable } from "@nestjs/common";
import type { ShareRecordInput } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, recordShares, teams, type ShareEntity } from "@folio/database/schema/tenancy";
import { and, asc, count, eq, inArray, or } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, Participants, apiError, defineKind, notFound, type Transaction } from "../platform/public.js";
import { assertActiveMember } from "./directory.js";
import { can, type Permission } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";
import { recordScope } from "./scope.js";
import type { RecordShare } from "./types.js";

/** A shareable record as its owner reads it, under a share lock taken in the caller's unit of work. */
export interface ShareableRecord {
  ownerMembershipId: string | null;
  /** Archived or merged: it cannot be shared, and its shares have ended. */
  closed: boolean;
}

/**
 * The `share` kind (Tenancy BR-TEN-037). Customers, Leads and Sales register one per shareable entity, so Tenancy can lock
 * a record and learn its owner without reading their tables.
 */
export interface ShareParticipant {
  entity: ShareEntity;
  /** Locks the record row `FOR SHARE` in `tx` and returns it, or null when the workspace has no such record. */
  lock(tx: Transaction, workspaceId: string, recordId: string): Promise<ShareableRecord | null>;
}
export const ShareParticipants = defineKind<ShareParticipant>("share", { owner: "tenancy" });

/** At most this many shares per record (BR-TEN-037). */
export const SHARES_PER_RECORD = 50;

const prefix: Record<ShareEntity, "leads" | "contacts" | "companies" | "deals"> = {
  LEAD: "leads",
  CONTACT: "contacts",
  COMPANY: "companies",
  DEAL: "deals",
};
const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);

/**
 * `recordShareEnded`: ends every share of these records (BR-TEN-037). Owners call it in the unit of work that archives,
 * merges, converts, purges or gives a record to another owner.
 */
export async function recordShareEnded(tx: Transaction, workspaceId: string, entity: ShareEntity, recordIds: readonly string[]): Promise<void> {
  if (recordIds.length === 0) return;
  await tx
    .delete(recordShares)
    .where(and(eq(recordShares.workspaceId, workspaceId), eq(recordShares.entity, entity), inArray(recordShares.recordId, [...recordIds])));
}

/** Ends the shares a member received or made, when they are deactivated (BR-TEN-037). */
export async function endMemberShares(tx: Transaction, workspaceId: string, membershipId: string): Promise<void> {
  await tx
    .delete(recordShares)
    .where(
      and(
        eq(recordShares.workspaceId, workspaceId),
        or(eq(recordShares.granteeMembershipId, membershipId), eq(recordShares.createdByMembershipId, membershipId)),
      ),
    );
}

interface ShareRow {
  id: string;
  granteeMembershipId: string | null;
  granteeTeamId: string | null;
  access: "READ" | "EDIT";
  createdByMembershipId: string;
  createdAt: Date;
}
const columns = {
  id: recordShares.id,
  granteeMembershipId: recordShares.granteeMembershipId,
  granteeTeamId: recordShares.granteeTeamId,
  access: recordShares.access,
  createdByMembershipId: recordShares.createdByMembershipId,
  createdAt: recordShares.createdAt,
};

/**
 * Record shares (BR-TEN-037). Sharing and listing need an edit right on the record through the role, never through a
 * share, so a share cannot be passed on. Every statement runs in the workspace's unit of work under RLS; sharing locks
 * the record first, so an archive or reassignment either waits for it or ends it. Every change is audited.
 */
@Injectable()
export class Shares {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  async list(actor: ActorContext, entity: ShareEntity, recordId: string) {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await reconfirmActor(tx, actor);
      await this.editable(tx, caller, entity, recordId);
      return (await tx
        .select(columns)
        .from(recordShares)
        .where(and(eq(recordShares.workspaceId, caller.workspaceId), eq(recordShares.entity, entity), eq(recordShares.recordId, recordId)))
        .orderBy(asc(recordShares.createdAt), asc(recordShares.id))) as ShareRow[];
    });
    return { data: await this.views(actor, rows) };
  }

  async share(actor: ActorContext, entity: ShareEntity, recordId: string, input: ShareRecordInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "records.share")) throw forbidden();
      await this.editable(tx, caller, entity, recordId);
      const granteeId = input.granteeId.toLowerCase();
      if (input.granteeType === "MEMBER") {
        if (granteeId === caller.membershipId) {
          throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { granteeId: "You already have this record." });
        }
        await assertActiveMember(tx, caller, granteeId);
      } else {
        const [team] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.workspaceId, caller.workspaceId), eq(teams.id, granteeId))).for("share");
        if (!team) throw apiError(404, "NOT_FOUND", "This team is no longer available.");
      }
      const grantee = input.granteeType === "MEMBER" ? eq(recordShares.granteeMembershipId, granteeId) : eq(recordShares.granteeTeamId, granteeId);
      const onRecord = and(eq(recordShares.workspaceId, caller.workspaceId), eq(recordShares.entity, entity), eq(recordShares.recordId, recordId));
      const [existing] = (await tx.select(columns).from(recordShares).where(and(onRecord, grantee)).for("update")) as ShareRow[];
      let saved: ShareRow;
      if (existing) {
        if (existing.access === input.access) return existing;
        [saved] = (await tx.update(recordShares).set({ access: input.access }).where(eq(recordShares.id, existing.id)).returning(columns)) as [ShareRow];
      } else {
        const [held] = await tx.select({ n: count() }).from(recordShares).where(onRecord);
        if ((held?.n ?? 0) >= SHARES_PER_RECORD) {
          throw apiError(409, "SHARE_LIMIT", `A record can be shared at most ${SHARES_PER_RECORD} times. Remove a share first.`);
        }
        [saved] = (await tx
          .insert(recordShares)
          .values({
            workspaceId: caller.workspaceId,
            entity,
            recordId,
            granteeMembershipId: input.granteeType === "MEMBER" ? granteeId : null,
            granteeTeamId: input.granteeType === "TEAM" ? granteeId : null,
            access: input.access,
            createdByMembershipId: caller.membershipId,
          })
          .returning(columns)) as [ShareRow];
      }
      await append(tx, member(caller), {
        action: "record.shared",
        entityType: "record-share",
        entityId: saved.id,
        changes: {
          entity,
          recordId,
          granteeType: input.granteeType,
          granteeId,
          access: existing ? { old: existing.access, new: input.access } : input.access,
        },
      });
      return saved;
    });
    const [view] = await this.views(actor, [row]);
    return { data: view as RecordShare };
  }

  /** The one who shared, or anyone with `records.share` and an edit right on the record, may end a share. */
  async revoke(actor: ActorContext, entity: ShareEntity, recordId: string, shareId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "records.share")) throw forbidden();
      const [row] = (await tx
        .select(columns)
        .from(recordShares)
        .where(
          and(
            eq(recordShares.workspaceId, caller.workspaceId),
            eq(recordShares.entity, entity),
            eq(recordShares.recordId, recordId),
            eq(recordShares.id, shareId),
          ),
        )
        .for("update")) as ShareRow[];
      if (!row) throw notFound();
      if (row.createdByMembershipId !== caller.membershipId) await this.editable(tx, caller, entity, recordId);
      await tx.delete(recordShares).where(eq(recordShares.id, row.id));
      await append(tx, member(caller), {
        action: "record.unshared",
        entityType: "record-share",
        entityId: row.id,
        changes: { entity, recordId, granteeId: row.granteeMembershipId ?? row.granteeTeamId, access: row.access },
      });
    });
  }

  /**
   * The record, locked, when the caller may edit it through their role. A record they cannot see at all is 404; one they
   * see but may not edit through their role is 403; an archived or merged one is 409 `RECORD_CLOSED`.
   */
  private async editable(tx: Transaction, caller: ActorContext, entity: ShareEntity, recordId: string) {
    const participant = this.participants.list(ShareParticipants).find((entry) => entry.impl.entity === entity)?.impl;
    if (!participant) throw new Error(`No share participant for ${entity}.`);
    const record = await participant.lock(tx, caller.workspaceId, recordId);
    if (!record) throw notFound();
    const area = prefix[entity];
    // The role's edit right only: `allows` without the record's ID never counts a share.
    if (!(await recordScope(tx, caller, `${area}.update` as Permission)).allows(record.ownerMembershipId)) {
      if ((await recordScope(tx, caller, `${area}.read` as Permission)).allows(record.ownerMembershipId, recordId)) {
        throw forbidden("Only someone who can edit this record through their role can share it.");
      }
      throw notFound();
    }
    if (record.closed) throw apiError(409, "RECORD_CLOSED", "This record is archived or merged, so it cannot be shared.");
    return record;
  }

  private async views(actor: ActorContext, rows: ShareRow[]): Promise<RecordShare[]> {
    const memberIds = [...new Set(rows.flatMap((row) => (row.granteeMembershipId ? [row.granteeMembershipId] : [])))];
    const teamIds = [...new Set(rows.flatMap((row) => (row.granteeTeamId ? [row.granteeTeamId] : [])))];
    const [people, teamRows] = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => [
      memberIds.length
        ? await tx
            .select({ id: memberships.id, userId: memberships.userId })
            .from(memberships)
            .where(and(eq(memberships.workspaceId, actor.workspaceId), inArray(memberships.id, memberIds)))
        : [],
      teamIds.length
        ? await tx.select({ id: teams.id, name: teams.name }).from(teams).where(and(eq(teams.workspaceId, actor.workspaceId), inArray(teams.id, teamIds)))
        : [],
    ]);
    const users = await this.identity.describeUsers(people.map((p) => p.userId));
    const memberName = new Map(people.map((p) => [p.id, users.get(p.userId)?.name ?? "Unknown member"]));
    const teamName = new Map(teamRows.map((t) => [t.id, t.name]));
    return rows.map((row) => ({
      shareId: row.id,
      granteeType: row.granteeMembershipId ? "MEMBER" : "TEAM",
      granteeId: (row.granteeMembershipId ?? row.granteeTeamId) as string,
      granteeName: row.granteeMembershipId ? (memberName.get(row.granteeMembershipId) ?? "Unknown member") : (teamName.get(row.granteeTeamId as string) ?? "Unknown team"),
      access: row.access,
      createdByMembershipId: row.createdByMembershipId,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

