import type { CountSegmentInput, CreateSegmentInput, SegmentEntity, UpdateSegmentInput } from "@folio/contracts/marketing";
import { segmentLimits } from "@folio/contracts/marketing";
import { segments } from "@folio/database/schema/marketing";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { ConditionInvalid, Database, apiError, checkCondition, conditionCount, conditionCounts, conditionSelect, notFound, type ConditionTarget, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, reconfirmActor, type ActorContext } from "../tenancy/public.js";
import { type Checked, checkStored, peopleOf, withVisible } from "./people.js";
import { hasRoom, readPermission, readableEntities, segmentChange } from "./rules.js";
import type { SegmentSize, Segment } from "./types.js";

type Row = typeof segments.$inferSelect;

const now = sql`statement_timestamp()`;
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const conflict = () => apiError(409, "VERSION_CONFLICT", "This segment changed since you loaded it. Reload and try again.");
const full = () => apiError(400, "SEGMENT_LIMIT", `A workspace can have ${segmentLimits.segments} segments. Delete one you no longer need.`);

/** A new condition against today's fields, or 400 naming the part that is wrong. */
function valid({ fields }: ConditionTarget, filter: unknown) {
  try {
    return checkCondition(fields, filter);
  } catch (error) {
    if (!(error instanceof ConditionInvalid)) throw error;
    throw apiError(400, "INVALID_FILTER", "This condition can't be used. Check it and try again.", { [error.path]: error.message });
  }
}

const entitiesOf = (actor: ActorContext) => readableEntities((permission) => can(actor, permission));
/** The segments a member works with. Of a kind of record they cannot read they see none (BR-MKT-010). */
const workedWith = (actor: ActorContext) => and(eq(segments.workspaceId, actor.workspaceId), inArray(segments.entity, entitiesOf(actor)));

/**
 * Segments of contacts and leads (BR-MKT-001), shared by everyone who manages them. Only the condition is kept: who is
 * in a segment, and how many, is asked of the records' owners each time, within what the person asking can see.
 */
@Injectable()
export class Segments {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext): Promise<Segment[]> {
    const found = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await ordered(tx, actor);
      const targets = await targetsOf(tx, actor, rows);
      return rows.map((row) => ({ row, checked: checkStored(targets.get(row.entity)?.fields ?? [], row.filter) }));
    });
    return this.views(actor, found);
  }

  /** How many people are in each listed segment now; null for one whose condition no longer works. */
  counts(actor: ActorContext): Promise<SegmentSize[]> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await ordered(tx, actor);
      const sizes = new Map<string, number | null>();
      for (const [entity, target] of await targetsOf(tx, actor, rows)) {
        const own = rows.filter((row) => row.entity === entity);
        const usable = own.flatMap((row) => {
          const checked = checkStored(target.fields, row.filter);
          return "filter" in checked ? [checked.filter] : [];
        });
        const totals = await conditionCounts(tx, await withVisible(tx, actor, target, usable), own.map((row) => row.filter));
        own.forEach((row, index) => {
          sizes.set(row.id, totals[index] ?? null);
        });
      }
      return rows.map((row) => ({ segmentId: row.id, count: sizes.get(row.id) ?? null }));
    });
  }

  /** How many people meet a condition that need not be saved. */
  count(actor: ActorContext, { entity, filter }: CountSegmentInput): Promise<number> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const target = await readable(tx, actor, entity);
      const checked = valid(target, filter);
      return conditionCount(tx, await withVisible(tx, actor, target, [checked]), checked);
    });
  }

  async create(actor: ActorContext, { name, entity, filter }: CreateSegmentInput): Promise<Segment> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const checked = valid(await readable(tx, caller, entity), filter);
      const { workspaceId, membershipId } = caller;
      // One new segment at a time, so that two at once cannot both take the last place.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`marketing:segments:${workspaceId}`}, 0))`);
      const [kept] = await tx.select({ total: sql<number>`count(*)::int` }).from(segments).where(eq(segments.workspaceId, workspaceId));
      if (!hasRoom(kept?.total ?? 0)) throw full();
      const [created] = await tx
        .insert(segments)
        .values({ workspaceId, name, entity, filter: { ...checked }, createdByMembershipId: membershipId })
        .returning();
      if (!created) throw new Error("Insert returned no row.");
      await audit(tx, caller, "segment.saved", created, { name, entity });
      return created;
    });
    return this.one(actor, row);
  }

  async update(actor: ActorContext, segmentId: string, { expectedVersion, name, filter }: UpdateSegmentInput): Promise<Segment> {
    const found = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await locked(tx, caller, segmentId, expectedVersion);
      const target = await peopleOf(tx, caller, row.entity);
      const change = segmentChange(row, {
        ...(name === undefined ? {} : { name }),
        ...(filter === undefined ? {} : { filter: { ...valid(target, filter) } }),
      });
      if (!change) return { row, checked: checkStored(target.fields, row.filter) };
      const [saved] = await tx
        .update(segments)
        .set({ ...change.values, version: row.version + 1, updatedAt: now })
        .where(and(eq(segments.workspaceId, row.workspaceId), eq(segments.id, row.id)))
        .returning();
      if (!saved) throw notFound();
      await audit(tx, caller, "segment.saved", saved, change.audit);
      return { row: saved, checked: checkStored(target.fields, saved.filter) };
    });
    return this.one(actor, found.row, found.checked);
  }

  async delete(actor: ActorContext, segmentId: string, expectedVersion: number): Promise<void> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await locked(tx, caller, segmentId, expectedVersion);
      await tx.delete(segments).where(and(eq(segments.workspaceId, row.workspaceId), eq(segments.id, row.id)));
      await audit(tx, caller, "segment.deleted", row, { name: row.name, entity: row.entity });
    });
  }

  private async one(actor: ActorContext, row: Row, checked: Checked | null = null): Promise<Segment> {
    const [view] = await this.views(actor, [{ row, checked }]);
    if (!view) throw notFound();
    return view;
  }

  /** Names come from Identity, so they are read after the unit of work. */
  private async views(actor: ActorContext, found: ReadonlyArray<{ row: Row; checked: Checked | null }>): Promise<Segment[]> {
    const names = await this.members.describeMembers(actor, found.map(({ row }) => row.createdByMembershipId));
    return found.map(({ row, checked }) => ({
      id: row.id,
      entity: row.entity,
      name: row.name,
      filter: row.filter,
      createdBy: { membershipId: row.createdByMembershipId, name: names.get(row.createdByMembershipId)?.name ?? "Unknown member" },
      problem: checked && "problem" in checked ? checked.problem : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}

/**
 * `segmentMembers`: who is in a segment now, as IDs in order, at most `limit` (1 to 500) a call, in the caller's unit of
 * work. Only people the actor can see (404 for a segment of a kind of record they cannot read). `next` goes on after
 * the last one. Throws `ConditionInvalid` when the segment's condition no longer works.
 */
export async function segmentMembers(
  tx: Transaction,
  actor: ActorContext,
  segmentId: string,
  { cursor, limit }: { cursor?: string | undefined; limit: number },
): Promise<{ entity: SegmentEntity; ids: string[]; next?: string }> {
  const [row] = await tx.select().from(segments).where(and(workedWith(actor), eq(segments.id, segmentId)));
  if (!row) throw notFound();
  const target = await peopleOf(tx, actor, row.entity);
  const filter = checkCondition(target.fields, row.filter);
  return { entity: row.entity, ...(await conditionSelect(tx, await withVisible(tx, actor, target, [filter]), filter, cursor, limit)) };
}

const ordered = (tx: Transaction, actor: ActorContext): Promise<Row[]> =>
  tx.select().from(segments).where(workedWith(actor)).orderBy(asc(sql`lower(${segments.name})`), asc(segments.id));

/** The people each kind of these segments is about, read once for all of them. */
async function targetsOf(tx: Transaction, actor: ActorContext, rows: readonly Row[]) {
  const targets = new Map<SegmentEntity, ConditionTarget>();
  for (const entity of new Set(rows.map((row) => row.entity))) targets.set(entity, await peopleOf(tx, actor, entity));
  return targets;
}

/** The member as they are now, if they may still change segments. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller, "segments.manage")) throw forbidden();
  return caller;
}

async function readable(tx: Transaction, actor: ActorContext, entity: SegmentEntity): Promise<ConditionTarget> {
  if (!can(actor, readPermission[entity])) throw forbidden();
  return peopleOf(tx, actor, entity);
}

async function locked(tx: Transaction, actor: ActorContext, segmentId: string, expectedVersion: number): Promise<Row> {
  const [row] = await tx.select().from(segments).where(and(workedWith(actor), eq(segments.id, segmentId))).for("update");
  if (!row) throw notFound();
  if (row.version !== expectedVersion) throw conflict();
  return row;
}

const audit = (tx: Transaction, { workspaceId, membershipId }: ActorContext, action: string, row: Row, changes: Record<string, unknown>) =>
  append(tx, { type: "MEMBER", workspaceId, membershipId }, { action, entityType: "segment", entityId: row.id, changes });
