import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readMergeUndoHours } from "@folio/config/env";
import { companyMergeFields, contactMergeFields, type MergeRecordsInput, type PreviewMergeInput } from "@folio/contracts/customers";
import { companies, contacts, mergeJobs, mergeMoves, type MergeCounts, type MergeEntity } from "@folio/database/schema/customers";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { customFieldSet } from "../customization/public.js";
import {
  Database,
  ErasurePurgers,
  JobQueues,
  Jobs,
  Participants,
  PurgeParticipants,
  apiError,
  failureCode,
  idempotent,
  log,
  notFound,
  type IdempotentResult,
  type Transaction,
} from "../platform/public.js";
import { MemberDirectory, can, isAdministrator, recordScope, recordShareEnded, type ActorContext, type RecordScope } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { MergeParticipants, type MergeMove, type MergeParticipant } from "./merge-kind.js";
import { chooseOwner, currentCaller, databaseError, forbidden, member } from "./records.js";
import type { MergeJobView, MergePreview } from "./types.js";

export const MERGE_JOB = "customers.merge";
const RECOVERY = "customers.merge-recovery";
const MERGE_BATCH = 200;
type JobRow = typeof mergeJobs.$inferSelect;

/** One record of either kind, as the merge reads and writes it. */
type MergeRow = Record<string, unknown> & {
  id: string;
  ownerMembershipId: string | null;
  customValues: Record<string, unknown>;
  tagIds: string[];
  archivedAt: Date | null;
  archivedReason: string | null;
  version: number;
};

const kinds = {
  CONTACT: { table: contacts, fields: contactMergeFields, noun: "contact", permission: "contacts.merge" },
  COMPANY: { table: companies, fields: companyMergeFields, noun: "company", permission: "companies.merge" },
} as const;
// Both tables share the columns the merge filters on; one handle keeps the queries typed.
const tableOf = (entity: MergeEntity) => kinds[entity].table as unknown as typeof contacts;

const notAllowed = (reason: string, message: string) => apiError(409, "MERGE_NOT_ALLOWED", message, { reason });
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "One of these records changed since you loaded it. Reload and try again.");
const undoConflict = () =>
  apiError(409, "MERGE_UNDO_CONFLICT", "Something involved in this merge changed since, so it can't be undone automatically.");
const invalidField = (key: string) => apiError(400, "INVALID_INPUT", "Check the details and try again.", { [`resolution.${key}`]: "Unknown field." });
const TAG_LIMIT = 20;

/**
 * Merges of two contacts or two companies (Customers BR-CUS-022 to BR-CUS-027). The request decides the field values and
 * archives the loser in one unit of work; a job then re-points every reference through the registered `merge`
 * participants in batches, recording each moved row so a resumed job never moves one twice and undo can put it back.
 */
@Injectable()
export class Merges implements OnModuleInit {
  private readonly undoHours = readMergeUndoHours(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(Contacts) private readonly contacts: Contacts,
    @Inject(Companies) private readonly companies: Companies,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: MERGE_JOB, run: (data) => this.run(data as { workspaceId: string; jobId: string }) });
    this.jobs.every({ name: RECOVERY, everySeconds: 300, run: () => this.recover() });
    this.participants.register(PurgeParticipants, {
      name: "customers.merge-undo",
      impl: { name: "customers.merge-undo", purgeExpired: (limit) => this.purgeUndoData(limit) },
    });
    this.participants.register(ErasurePurgers, {
      name: "customers.merges",
      impl: {
        name: "customers.merges",
        purge: async (tx, workspaceId, limit) => {
          // Moves go with their job (cascade); the count is the jobs'.
          const deleted = await tx.execute(
            sql`delete from ${mergeJobs} where id = any(array(select id from ${mergeJobs} where workspace_id = ${workspaceId} limit ${limit}))`,
          );
          return deleted.rowCount ?? 0;
        },
      },
    });
  }

  /** Both records side by side and how many rows each participant would move; nothing changes. */
  async preview(actor: ActorContext, entity: MergeEntity, input: PreviewMergeInput): Promise<MergePreview> {
    const counts = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor, entity);
      const scope = await recordScope(tx, caller, kinds[entity].permission);
      const [survivor, loser] = await this.lockPair(tx, caller, scope, entity, input.survivorId, input.loserId, false);
      await this.assertMergeable(tx, entity, survivor, loser);
      const target = { workspaceId: caller.workspaceId, entity, survivorId: survivor.id, loserId: loser.id };
      return Promise.all(this.ordered(entity).map(async (p) => ({ participant: p.name, records: p.records, count: await p.count(tx, target) })));
    });
    const read = entity === "CONTACT" ? (id: string) => this.contacts.get(actor, id) : (id: string) => this.companies.get(actor, id);
    const [survivor, loser] = await Promise.all([read(input.survivorId), read(input.loserId)]);
    return { survivor: survivor.data as unknown as Record<string, unknown>, loser: loser.data as unknown as Record<string, unknown>, counts };
  }

  /**
   * `mergeRecords` (BR-CUS-022, BR-CUS-023). Locks both records, checks they may merge and are as the member saw them,
   * archives the loser (so the survivor may take its email), writes the chosen values on the survivor with a snapshot
   * of its prior ones, audits both, and records the job. Idempotent per member and key.
   */
  async merge(actor: ActorContext, entity: MergeEntity, input: MergeRecordsInput, key: string): Promise<IdempotentResult<{ data: MergeJobView }>> {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      idempotent(tx, { scope: { kind: "MEMBERSHIP", id: actor.membershipId, workspaceId: actor.workspaceId }, operation: entity === "CONTACT" ? "mergeContacts" : "mergeCompanies", key, input }, async () => {
        const row = await this.start(tx, actor, entity, input);
        return { status: 202, body: { data: (await this.views(actor, [row]))[0] as MergeJobView } };
      }),
    );
    const job = result.body.data;
    if (job.status === "RUNNING") await this.schedule({ id: job.id, workspaceId: actor.workspaceId, version: job.version });
    return result;
  }

  private async start(tx: Transaction, actor: ActorContext, entity: MergeEntity, input: MergeRecordsInput): Promise<JobRow> {
    const caller = await this.caller(tx, actor, entity);
    const scope = await recordScope(tx, caller, kinds[entity].permission);
    const [survivor, loser] = await this.lockPair(tx, caller, scope, entity, input.survivorId, input.loserId, true);
    await this.assertMergeable(tx, entity, survivor, loser);
    if (survivor.version !== input.expectedVersions.survivor || loser.version !== input.expectedVersions.loser) throw versionConflict();
    const { fields, noun } = kinds[entity];
    const t = tableOf(entity);

    // BR-CUS-023: the winning side per field; an omitted field keeps the survivor's value.
    const fieldSet = await customFieldSet(tx, caller.workspaceId, entity);
    const next: Record<string, unknown> = {};
    const customValues = { ...survivor.customValues };
    let customChanged = false;
    for (const [key, side] of Object.entries(input.resolution)) {
      if (key.startsWith("customFields.")) {
        const id = fieldSet.idByKey.get(key.slice("customFields.".length));
        if (!id) throw invalidField(key);
        if (side === "LOSER") {
          customChanged = true;
          if (loser.customValues[id] === undefined) delete customValues[id];
          else customValues[id] = loser.customValues[id];
        }
        continue;
      }
      if (!(fields as readonly string[]).includes(key)) throw invalidField(key);
      if (side === "LOSER" && loser[key] !== survivor[key]) next[key] = loser[key];
    }
    if (next.ownerMembershipId !== undefined) {
      next.ownerMembershipId = await chooseOwner(tx, caller, next.ownerMembershipId as string | null, false, noun);
    }
    if (entity === "CONTACT") assertContactComplete({ ...survivor, ...next });
    // Tags are the union, the survivor's first, at most 20.
    const tagIds = [...survivor.tagIds, ...loser.tagIds.filter((id) => !survivor.tagIds.includes(id))].slice(0, TAG_LIMIT);

    // BR-CUS-025: the loser goes first, so the survivor may take its email without a uniqueness error.
    const [archived] = (await tx
      .update(t)
      .set({ archivedAt: sql`statement_timestamp()`, archivedReason: "MERGED", mergedIntoId: survivor.id, version: loser.version + 1, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(t.workspaceId, caller.workspaceId), eq(t.id, loser.id)))
      .returning({ version: t.version })) as Array<{ version: number }>;
    // BR-TEN-037: the merged-away record's shares end; the survivor keeps its own.
    await recordShareEnded(tx, caller.workspaceId, entity, [loser.id]);
    let updated: Array<{ version: number }>;
    try {
      updated = (await tx
        .update(t)
        .set({ ...(next as object), customValues, tagIds, version: survivor.version + 1, updatedAt: sql`statement_timestamp()` } as never)
        .where(and(eq(t.workspaceId, caller.workspaceId), eq(t.id, survivor.id)))
        .returning({ version: t.version })) as Array<{ version: number }>;
    } catch (error) {
      const { code, constraint } = databaseError(error);
      if (code === "23505" && constraint === "contacts_email_active") {
        throw apiError(409, "EMAIL_IN_USE", "Another active contact already uses this email address.", { email: "Another active contact already uses this email address." });
      }
      throw error;
    }
    if (!archived || !updated[0]) throw notFound();

    const target = { workspaceId: caller.workspaceId, entity, survivorId: survivor.id, loserId: loser.id };
    const previewCounts: MergeCounts = {};
    for (const p of this.ordered(entity)) previewCounts[p.name] = await p.count(tx, target);
    const snapshot: Record<string, unknown> = { customValues: survivor.customValues, tagIds: survivor.tagIds };
    for (const field of fields) snapshot[field] = survivor[field];
    const [job] = await tx
      .insert(mergeJobs)
      .values({
        workspaceId: caller.workspaceId,
        entity,
        survivorId: survivor.id,
        loserId: loser.id,
        resolution: input.resolution,
        survivorSnapshot: snapshot,
        survivorVersion: updated[0].version,
        loserVersion: archived.version,
        previewCounts,
        undoUntil: sql`statement_timestamp() + make_interval(hours => ${this.undoHours})` as unknown as Date,
        createdByMembershipId: caller.membershipId,
      })
      .returning();
    if (!job) throw new Error("The merge was not recorded.");
    // Values are never audited, only which side won each field (TM-105, TM-120).
    const changes = { survivorId: survivor.id, loserId: loser.id, mergeJobId: job.id, resolution: input.resolution, customFieldsChanged: customChanged, counts: previewCounts };
    for (const id of [survivor.id, loser.id]) {
      await append(tx, member(caller), { action: `${noun}.merged`, entityType: noun, entityId: id, changes });
    }
    return job;
  }

  async get(actor: ActorContext, jobId: string): Promise<MergeJobView> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => this.visible(tx, await currentCaller(tx, actor), jobId));
    return (await this.views(actor, [row]))[0] as MergeJobView;
  }

  /**
   * Undo (BR-CUS-026): within the window, and only while both records and every moved row are as the merge left them.
   * Moves go back, the survivor gets its prior values, and the loser is restored, in one unit of work.
   */
  async undo(actor: ActorContext, jobId: string): Promise<MergeJobView> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      const job = await this.visible(tx, caller, jobId, true);
      if (job.status === "UNDONE") throw apiError(409, "MERGE_UNDO_CONFLICT", "This merge was already undone.");
      const [{ expired } = { expired: true }] = (await tx.execute(sql`select ${job.undoUntil}::timestamptz < statement_timestamp() as expired`)).rows as Array<{ expired: boolean }>;
      if (expired || !job.survivorSnapshot) throw apiError(409, "UNDO_EXPIRED", "This merge can no longer be undone.");
      if (job.status !== "COMPLETED") throw apiError(409, "MERGE_UNDO_CONFLICT", "Wait until every reference has moved, then undo.");
      const { fields, noun } = kinds[job.entity];
      const t = tableOf(job.entity);
      const locked = (await tx
        .select()
        .from(t)
        .where(and(eq(t.workspaceId, job.workspaceId), inArray(t.id, [job.survivorId, job.loserId])))
        .orderBy(t.id)
        .for("update")) as unknown as MergeRow[];
      const survivor = locked.find((r) => r.id === job.survivorId);
      const loser = locked.find((r) => r.id === job.loserId);
      if (!survivor || !loser || survivor.version !== job.survivorVersion || loser.version !== job.loserVersion) throw undoConflict();
      const target = { workspaceId: job.workspaceId, entity: job.entity, survivorId: job.survivorId, loserId: job.loserId };
      const moves = await this.movesOf(tx, job);
      for (const p of this.ordered(job.entity)) {
        const mine = moves.get(p.name) ?? [];
        if (mine.length && !(await p.unchanged(tx, target, mine))) throw undoConflict();
      }
      for (const p of this.ordered(job.entity)) {
        const mine = moves.get(p.name) ?? [];
        if (mine.length) await p.restore(tx, target, mine);
      }
      const prior: Record<string, unknown> = { customValues: job.survivorSnapshot.customValues, tagIds: job.survivorSnapshot.tagIds };
      for (const field of fields) prior[field] = job.survivorSnapshot[field];
      // The survivor first gives back an email it took, then the loser can have it again.
      await tx
        .update(t)
        .set({ ...(prior as object), version: survivor.version + 1, updatedAt: sql`statement_timestamp()` } as never)
        .where(and(eq(t.workspaceId, job.workspaceId), eq(t.id, survivor.id)));
      try {
        await tx
          .update(t)
          .set({ archivedAt: null, archivedReason: null, mergedIntoId: null, version: loser.version + 1, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(t.workspaceId, job.workspaceId), eq(t.id, loser.id)));
      } catch (error) {
        const { code } = databaseError(error);
        if (code === "23505") throw undoConflict();
        throw error;
      }
      const [undone] = await tx
        .update(mergeJobs)
        .set({ status: "UNDONE", undoneAt: sql`statement_timestamp()`, survivorSnapshot: null, version: job.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(mergeJobs.workspaceId, job.workspaceId), eq(mergeJobs.id, job.id)))
        .returning();
      if (!undone) throw notFound();
      const changes = { survivorId: job.survivorId, loserId: job.loserId, mergeJobId: job.id, counts: job.movedCounts };
      for (const id of [job.survivorId, job.loserId]) {
        await append(tx, member(caller), { action: `${noun}.merge-undone`, entityType: noun, entityId: id, changes });
      }
      return undone;
    });
    return (await this.views(actor, [row]))[0] as MergeJobView;
  }

  /** Queues the job's next run; asking twice for the same version queues it once. */
  async schedule(job: { id: string; workspaceId: string; version: number }, attempt = "") {
    try {
      await this.queues.schedule({ name: MERGE_JOB, jobId: `merge-${job.id}-${job.version}${attempt}`, runAt: new Date(), data: { workspaceId: job.workspaceId, jobId: job.id } });
    } catch (error) {
      // The recovery task queues it again within minutes.
      log.error("A merge could not be queued.", { errorCode: failureCode(error) });
    }
  }

  /** The queued work: a failed job resumes from its cursors, then batch after batch until every participant is done. */
  async run({ workspaceId, jobId }: { workspaceId: string; jobId: string }): Promise<void> {
    await this.database.run({ workspaceId }, async (tx) => {
      const job = await lock(tx, workspaceId, jobId);
      if (job?.status === "FAILED") {
        await tx
          .update(mergeJobs)
          .set({ status: "RUNNING", failureCode: null, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(mergeJobs.workspaceId, workspaceId), eq(mergeJobs.id, jobId)));
      }
    });
    for (;;) {
      let more: boolean;
      try {
        more = await this.database.run({ workspaceId }, (tx) => this.batch(tx, workspaceId, jobId));
      } catch (error) {
        log.error("A merge stopped.", { errorCode: failureCode(error) });
        await this.database.run({ workspaceId }, async (tx) => {
          const job = await lock(tx, workspaceId, jobId);
          if (job?.status !== "RUNNING") return;
          await tx
            .update(mergeJobs)
            .set({ status: "FAILED", failureCode: "INTERRUPTED", attempts: job.attempts + 1, version: job.version + 1, updatedAt: sql`statement_timestamp()` })
            .where(and(eq(mergeJobs.workspaceId, workspaceId), eq(mergeJobs.id, jobId)));
        });
        return;
      }
      if (!more) return;
    }
  }

  /** One batch of one participant, its moves and cursor committed together. False when the job is over. */
  private async batch(tx: Transaction, workspaceId: string, jobId: string): Promise<boolean> {
    const job = await lock(tx, workspaceId, jobId);
    if (job?.status !== "RUNNING") return false;
    const next = this.ordered(job.entity).find((p) => job.cursors[p.name] !== "done");
    if (!next) {
      await tx
        .update(mergeJobs)
        .set({ status: "COMPLETED", version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(mergeJobs.workspaceId, workspaceId), eq(mergeJobs.id, jobId)));
      return false;
    }
    const target = { workspaceId, entity: job.entity, survivorId: job.survivorId, loserId: job.loserId };
    const result = await next.repoint(tx, target, job.cursors[next.name] ?? null, MERGE_BATCH);
    if (result.moved.length) {
      await tx
        .insert(mergeMoves)
        .values(result.moved.map((move) => ({ workspaceId, jobId, participant: next.name, rowId: move.rowId, rowVersion: move.version, detail: move.detail ?? null })))
        .onConflictDoNothing();
    }
    await tx
      .update(mergeJobs)
      .set({
        cursors: { ...job.cursors, [next.name]: result.next ?? "done" },
        movedCounts: { ...job.movedCounts, [next.name]: (job.movedCounts[next.name] ?? 0) + result.moved.length },
        updatedAt: sql`statement_timestamp()`,
      })
      .where(and(eq(mergeJobs.workspaceId, workspaceId), eq(mergeJobs.id, jobId)));
    return true;
  }

  /**
   * Jobs left running for ten minutes (a worker that stopped), or failed fewer than five times, queued again; the
   * `merge_jobs_recovery_read` policy chooses them.
   */
  async recover(): Promise<void> {
    const stale = await this.database.run({ systemJob: "merge-recovery" }, (tx) =>
      tx.select({ id: mergeJobs.id, workspaceId: mergeJobs.workspaceId, version: mergeJobs.version }).from(mergeJobs).limit(100),
    );
    const attempt = `-r${Math.floor(Date.now() / 600_000)}`;
    for (const job of stale) await this.schedule(job, attempt);
  }

  /** The daily purge: once a merge's undo window ended, its snapshot and move list are no longer needed. */
  private async purgeUndoData(limit: number): Promise<number> {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const moves = await tx.execute(
        sql`delete from ${mergeMoves} where (workspace_id, job_id, participant, row_id) in (
          select m.workspace_id, m.job_id, m.participant, m.row_id from ${mergeMoves} m
          join ${mergeJobs} j on j.workspace_id = m.workspace_id and j.id = m.job_id
          where j.undo_until < now() limit ${limit})`,
      );
      const removed = moves.rowCount ?? 0;
      if (removed >= limit) return removed;
      const cleared = await tx.execute(
        sql`update ${mergeJobs} set survivor_snapshot = null where id = any(array(select id from ${mergeJobs} where survivor_snapshot is not null limit ${limit - removed}))`,
      );
      return removed + (cleared.rowCount ?? 0);
    });
  }

  private ordered(entity: MergeEntity): MergeParticipant[] {
    return this.participants
      .list(MergeParticipants)
      .map((entry) => entry.impl)
      .filter((p) => p.entity === entity)
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  private async caller(tx: Transaction, actor: ActorContext, entity: MergeEntity) {
    const caller = await currentCaller(tx, actor);
    if (!can(caller, kinds[entity].permission)) throw forbidden();
    return caller;
  }

  /**
   * Both records, locked in ID order so two merges of the same pair cannot deadlock. A record outside the caller's scope
   * looks missing (404); an ID of the other kind is 409, as merging across kinds is never allowed.
   */
  private async lockPair(tx: Transaction, caller: ActorContext, scope: RecordScope, entity: MergeEntity, survivorId: string, loserId: string, forUpdate: boolean) {
    const t = tableOf(entity);
    const inScope: SQL | undefined = scope.condition(t.ownerMembershipId);
    const query = tx
      .select()
      .from(t)
      .where(and(eq(t.workspaceId, caller.workspaceId), inArray(t.id, [survivorId, loserId]), inScope))
      .orderBy(t.id);
    const rows = (forUpdate ? await query.for("update") : await query) as unknown as MergeRow[];
    const survivor = rows.find((r) => r.id === survivorId);
    const loser = rows.find((r) => r.id === loserId);
    if (!survivor || !loser) {
      const other = tableOf(entity === "CONTACT" ? "COMPANY" : "CONTACT");
      const missing = [survivorId, loserId].filter((id) => !rows.some((r) => r.id === id));
      const [elsewhere] = await tx.select({ id: other.id }).from(other).where(and(eq(other.workspaceId, caller.workspaceId), inArray(other.id, missing))).limit(1);
      if (elsewhere) throw notAllowed("DIFFERENT_KINDS", "Only two records of the same kind can be merged.");
      // BR-TEN-037: records the caller can open (a share, say) but may not merge are refused, not hidden.
      const readable = await recordScope(tx, caller, entity === "CONTACT" ? "contacts.read" : "companies.read");
      const seen = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.workspaceId, caller.workspaceId), inArray(t.id, missing), readable.condition(t.ownerMembershipId, t.id)));
      if (seen.length === missing.length) throw forbidden();
      throw notFound();
    }
    return [survivor, loser] as const;
  }

  /** BR-CUS-022: two active records, neither merged nor in another merge that has not finished. */
  private async assertMergeable(tx: Transaction, entity: MergeEntity, survivor: MergeRow, loser: MergeRow) {
    for (const row of [survivor, loser]) {
      if (row.archivedReason === "MERGED") throw notAllowed("MERGED", "One of these records was already merged into another.");
      if (row.archivedAt) throw notAllowed("ARCHIVED", "Restore the archived record before merging it.");
    }
    const ids = [survivor.id, loser.id];
    const [busy] = await tx
      .select({ id: mergeJobs.id })
      .from(mergeJobs)
      .where(
        and(
          eq(mergeJobs.entity, entity),
          inArray(mergeJobs.status, ["RUNNING", "FAILED"]),
          or(inArray(mergeJobs.survivorId, ids), inArray(mergeJobs.loserId, ids)),
        ),
      )
      .limit(1);
    if (busy) throw notAllowed("IN_MERGE", "One of these records is still being merged. Wait for that to finish.");
  }

  /** The creator, an Owner or an Admin sees a merge; anyone else gets 404. */
  private async visible(tx: Transaction, caller: ActorContext, jobId: string, forUpdate = false): Promise<JobRow> {
    const conditions: SQL[] = [eq(mergeJobs.workspaceId, caller.workspaceId), eq(mergeJobs.id, jobId)];
    if (!isAdministrator(caller)) conditions.push(eq(mergeJobs.createdByMembershipId, caller.membershipId));
    const query = tx.select().from(mergeJobs).where(and(...conditions));
    const [row] = forUpdate ? await query.for("update") : await query;
    if (!row) throw notFound();
    return row;
  }

  private async movesOf(tx: Transaction, job: JobRow): Promise<Map<string, MergeMove[]>> {
    const rows = await tx
      .select()
      .from(mergeMoves)
      .where(and(eq(mergeMoves.workspaceId, job.workspaceId), eq(mergeMoves.jobId, job.id)));
    const moves = new Map<string, MergeMove[]>();
    for (const row of rows) {
      moves.set(row.participant, [...(moves.get(row.participant) ?? []), { rowId: row.rowId, version: row.rowVersion, detail: row.detail }]);
    }
    return moves;
  }

  private async views(actor: ActorContext, rows: JobRow[]): Promise<MergeJobView[]> {
    const names = await this.members.describeMembers(actor, rows.map((row) => row.createdByMembershipId));
    const now = Date.now();
    return rows.map((row) => {
      const undoUntil = new Date(row.undoUntil);
      return {
        id: row.id,
        entity: row.entity,
        survivorId: row.survivorId,
        loserId: row.loserId,
        status: row.status,
        counts: this.ordered(row.entity).map((p) => ({
          participant: p.name,
          records: p.records,
          preview: row.previewCounts[p.name] ?? 0,
          moved: row.movedCounts[p.name] ?? 0,
        })),
        failureCode: row.failureCode,
        undoUntil: undoUntil.toISOString(),
        undoable: row.status === "COMPLETED" && row.survivorSnapshot !== null && undoUntil.getTime() > now,
        createdBy: { membershipId: row.createdByMembershipId, name: names.get(row.createdByMembershipId)?.name ?? "Former member" },
        version: row.version,
        createdAt: new Date(row.createdAt).toISOString(),
        finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
        undoneAt: row.undoneAt ? new Date(row.undoneAt).toISOString() : null,
      };
    });
  }
}

/** BR-CUS-011 after resolution: a contact keeps a last name and an email or a phone. */
function assertContactComplete(row: Record<string, unknown>) {
  if (!row.lastName) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { "resolution.lastName": "The kept contact needs a last name." });
  if (!row.email && !row.phone) {
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { "resolution.email": "The kept contact needs an email address or a phone number." });
  }
}

async function lock(tx: Transaction, workspaceId: string, jobId: string): Promise<JobRow | undefined> {
  const [row] = await tx.select().from(mergeJobs).where(and(eq(mergeJobs.workspaceId, workspaceId), eq(mergeJobs.id, jobId))).for("update");
  return row;
}

