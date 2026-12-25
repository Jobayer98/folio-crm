import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { CreateReassignmentInput, ReassignEntity } from "@folio/contracts/tenancy";
import { reassignmentJobs, type ReassignCounts } from "@folio/database/schema/tenancy";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, ErasurePurgers, JobQueues, Jobs, Participants, apiError, failureCode, log, notFound, type Transaction } from "../platform/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { MemberDirectory, memberActor } from "./directory.js";
import { resolveActor, type ActorContext } from "./pipeline.js";
import { can, isAdministrator } from "./permissions.js";
import { REASSIGN_BATCH, ReassignParticipants, reassignOrder, type ReassignParticipant } from "./reassign.js";
import { memberScope } from "./scope.js";
import type { ReassignmentJob, ReassignmentListResponse, ReassignmentPreview } from "./types.js";

export const REASSIGN_JOB = "tenancy.reassign";
const RECOVERY = "tenancy.reassignment-recovery";
export const REASSIGN_ERASURE = "tenancy.reassignments";
type JobRow = typeof reassignmentJobs.$inferSelect;

const targetNotAllowed = (message: string) => apiError(400, "TARGET_NOT_ALLOWED", message, { targetMembershipId: message });
const outsideTeams = () => apiError(403, "FORBIDDEN", "You can only reassign between members of the teams you manage.");
const jobRunning = () => apiError(409, "JOB_RUNNING", "Records of this member are already being reassigned. Wait for that job to finish.");

/**
 * Bulk reassignment (Tenancy BR-TEN-031 to BR-TEN-033). The job moves a member's records through each owner's
 * registered `reassign` participant, one batch of 200 per unit of work; the batch and the job's cursor commit together,
 * so a resumed or repeated run never moves a record twice. Owners and Admins see every job; a Manager sees the jobs
 * they started.
 */
@Injectable()
export class Reassignments implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: REASSIGN_JOB, run: (data) => this.run(data as { workspaceId: string; jobId: string }), cancel: (tx, data) => this.stop(tx, data as { workspaceId: string; jobId: string }) });
    this.jobs.every({ name: RECOVERY, everySeconds: 300, run: () => this.recover() });
    // A workspace's erasure removes its jobs before the memberships they reference.
    this.participants.register(ErasurePurgers, {
      name: REASSIGN_ERASURE,
      impl: {
        name: REASSIGN_ERASURE,
        purge: async (tx, workspaceId, limit) => {
          const deleted = await tx.execute(
            sql`delete from ${reassignmentJobs} where id = any(array(select id from ${reassignmentJobs} where workspace_id = ${workspaceId} limit ${limit}))`,
          );
          return deleted.rowCount ?? 0;
        },
      },
    });
  }

  /** What a job from `source` would move now, per entity the caller may move; nothing changes. */
  async preview(actor: ActorContext, input: { sourceMembershipId: string; openOnly?: boolean | undefined }): Promise<ReassignmentPreview> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      await this.checkSource(tx, caller, input.sourceMembershipId);
      const counts = [];
      for (const participant of this.ordered()) {
        if (!participant.allowed(caller)) continue;
        counts.push({ entity: participant.entity, count: await participant.count(tx, caller, input.sourceMembershipId, { openOnly: input.openOnly ?? false }) });
      }
      return { counts };
    });
  }

  /**
   * Starts a job (BR-TEN-031). 400 `TARGET_NOT_ALLOWED` for a target who is inactive, the source, or outside the
   * caller's teams; 403 for a Manager whose source is outside their teams; 409 `JOB_RUNNING` while another job for the
   * same source is queued or running. Audited as `reassignment.started` with the preview counts.
   */
  async create(actor: ActorContext, input: CreateReassignmentInput): Promise<ReassignmentJob> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      await this.checkSource(tx, caller, input.sourceMembershipId);
      await this.checkTarget(tx, caller, input.sourceMembershipId, input.targetMembershipId);
      const chosen = this.ordered().filter((participant) => input.entities.includes(participant.entity));
      const previewCounts: ReassignCounts = {};
      for (const participant of chosen) {
        if (!participant.allowed(caller)) throw apiError(403, "FORBIDDEN", "You can't reassign these records.");
        previewCounts[participant.entity] = await participant.count(tx, caller, input.sourceMembershipId, { openOnly: input.openOnly });
      }
      // The partial unique index decides "one job per source", so two concurrent requests cannot both start one.
      await tx.execute(sql`savepoint reassignment_insert`);
      try {
        const [created] = await tx
          .insert(reassignmentJobs)
          .values({
            workspaceId: caller.workspaceId,
            sourceMembershipId: input.sourceMembershipId,
            targetMembershipId: input.targetMembershipId,
            entities: chosen.map((participant) => participant.entity),
            openOnly: input.openOnly,
            previewCounts,
            createdByMembershipId: caller.membershipId,
          })
          .returning();
        if (!created) throw new Error("The reassignment was not recorded.");
        await tx.execute(sql`release savepoint reassignment_insert`);
        await this.audit(tx, created, "reassignment.started", { entities: created.entities, openOnly: created.openOnly, previewCounts });
        return created;
      } catch (error) {
        if (!oneRunning(error)) throw error;
        await tx.execute(sql`rollback to savepoint reassignment_insert`);
        throw jobRunning();
      }
    });
    await this.schedule(row);
    return (await this.views(actor, [row]))[0] as ReassignmentJob;
  }

  async get(actor: ActorContext, jobId: string): Promise<ReassignmentJob> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => this.visible(tx, await this.caller(tx, actor), jobId));
    return (await this.views(actor, [row]))[0] as ReassignmentJob;
  }

  async list(actor: ActorContext, query: { cursor?: string | undefined; limit?: number | undefined }): Promise<ReassignmentListResponse> {
    const limit = query.limit ?? 20;
    const filter = "all";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const conditions: SQL[] = [eq(reassignmentJobs.workspaceId, caller.workspaceId)];
      if (!seesAll(caller)) conditions.push(eq(reassignmentJobs.createdByMembershipId, caller.membershipId));
      if (position) conditions.push(sql`(${reassignmentJobs.createdAt}, ${reassignmentJobs.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      return tx
        .select({ row: reassignmentJobs, position: microseconds(reassignmentJobs.createdAt) })
        .from(reassignmentJobs)
        .where(and(...conditions))
        .orderBy(desc(reassignmentJobs.createdAt), desc(reassignmentJobs.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page.map(({ row }) => row)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
    };
  }

  /**
   * Cancels a queued or running job. It waits for the batch in progress, which holds the job's row, so the job stops
   * after that batch with its counts (BR-TEN-032). Audited as `reassignment.cancelled`.
   */
  async cancel(actor: ActorContext, jobId: string, expectedVersion: number): Promise<ReassignmentJob> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const job = await this.visible(tx, caller, jobId, true);
      if (job.status !== "QUEUED" && job.status !== "RUNNING") throw apiError(409, "INVALID_TRANSITION", "This reassignment has already ended.");
      if (job.version !== expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This reassignment changed. Reload to see its progress.");
      const [cancelled] = await tx
        .update(reassignmentJobs)
        .set({ status: "CANCELLED", version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(reassignmentJobs.workspaceId, job.workspaceId), eq(reassignmentJobs.id, job.id)))
        .returning();
      if (!cancelled) throw notFound();
      await this.audit(tx, cancelled, "reassignment.cancelled", { movedCounts: cancelled.movedCounts, skippedCounts: cancelled.skippedCounts }, caller.membershipId);
      return cancelled;
    });
    return (await this.views(actor, [row]))[0] as ReassignmentJob;
  }

  /** Queues a FAILED job again (BR-TEN-032); it continues from its cursors. 409 `JOB_RUNNING` if another job started meanwhile. */
  async resume(actor: ActorContext, jobId: string, expectedVersion: number): Promise<ReassignmentJob> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const job = await this.visible(tx, caller, jobId, true);
      if (job.status !== "FAILED") throw apiError(409, "INVALID_TRANSITION", "Only a reassignment that stopped can be resumed.");
      if (job.version !== expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This reassignment changed. Reload to see its progress.");
      await this.checkTarget(tx, caller, job.sourceMembershipId, job.targetMembershipId);
      await tx.execute(sql`savepoint reassignment_resume`);
      try {
        const [resumed] = await tx
          .update(reassignmentJobs)
          .set({ status: "QUEUED", failureCode: null, version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: null })
          .where(and(eq(reassignmentJobs.workspaceId, job.workspaceId), eq(reassignmentJobs.id, job.id)))
          .returning();
        if (!resumed) throw notFound();
        await tx.execute(sql`release savepoint reassignment_resume`);
        return resumed;
      } catch (error) {
        if (!oneRunning(error)) throw error;
        await tx.execute(sql`rollback to savepoint reassignment_resume`);
        throw jobRunning();
      }
    });
    await this.schedule(row);
    return (await this.views(actor, [row]))[0] as ReassignmentJob;
  }

  /** Queues the job's next run; asking twice for the same version queues it once. */
  async schedule(job: Pick<JobRow, "id" | "workspaceId" | "version">, attempt = "") {
    try {
      await this.queues.schedule({
        name: REASSIGN_JOB,
        jobId: `reassign-${job.id}-${job.version}${attempt}`,
        runAt: new Date(),
        data: { workspaceId: job.workspaceId, jobId: job.id },
      });
    } catch (error) {
      // The recovery task queues it again within minutes.
      log.error("A reassignment could not be queued.", { errorCode: failureCode(error) });
    }
  }

  /** The queued work: batch after batch until the job ends, is cancelled, or fails. */
  async run({ workspaceId, jobId }: { workspaceId: string; jobId: string }): Promise<void> {
    for (;;) {
      let more: boolean;
      try {
        more = await this.database.run({ workspaceId }, (tx) => this.batch(tx, workspaceId, jobId));
      } catch (error) {
        log.error("A reassignment stopped.", { errorCode: failureCode(error) });
        await this.database.run({ workspaceId }, async (tx) => {
          const job = await lock(tx, workspaceId, jobId);
          if (job && (job.status === "QUEUED" || job.status === "RUNNING")) await this.fail(tx, job, "INTERRUPTED");
        });
        return;
      }
      if (!more) return;
    }
  }

  /** Its job was cancelled by staff before it ran. Whoever started it can resume it. */
  private async stop(tx: Transaction, { workspaceId, jobId }: { workspaceId: string; jobId: string }) {
    const job = await lock(tx, workspaceId, jobId);
    if (job && (job.status === "QUEUED" || job.status === "RUNNING")) await this.fail(tx, job, "INTERRUPTED");
  }

  /** One unit of work: rechecks who acts and for whom, moves one batch, records the cursor. False when the job is over. */
  private async batch(tx: Transaction, workspaceId: string, jobId: string): Promise<boolean> {
    const job = await lock(tx, workspaceId, jobId);
    if (!job || (job.status !== "QUEUED" && job.status !== "RUNNING")) return false;
    const actor = await memberActor(tx, job, job.createdByMembershipId);
    if (!actor || !can(actor, "members.reassign")) return this.fail(tx, job, "ACTOR_INACTIVE");
    const target = await memberActor(tx, job, job.targetMembershipId);
    if (!target) return this.fail(tx, job, "TARGET_INACTIVE");
    const people = await memberScope(tx, actor, "members.reassign");
    if (!people.allows(job.sourceMembershipId) || !people.allows(job.targetMembershipId)) return this.fail(tx, job, "TARGET_NOT_ALLOWED");
    const next = this.ordered().find((participant) => job.entities.includes(participant.entity) && job.cursors[participant.entity] !== "done");
    if (!next) {
      const [done] = await tx
        .update(reassignmentJobs)
        .set({ status: "COMPLETED", version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(reassignmentJobs.workspaceId, job.workspaceId), eq(reassignmentJobs.id, job.id)))
        .returning();
      if (done) await this.audit(tx, done, "reassignment.completed", { movedCounts: done.movedCounts, skippedCounts: done.skippedCounts });
      return false;
    }
    if (!next.allowed(actor)) return this.fail(tx, job, "ACTOR_INACTIVE");
    const cursor = job.cursors[next.entity];
    const result = await next.reassign(
      tx,
      actor,
      { from: job.sourceMembershipId, to: job.targetMembershipId, openOnly: job.openOnly, jobId: job.id },
      cursor ?? null,
      REASSIGN_BATCH,
    );
    await tx
      .update(reassignmentJobs)
      .set({
        status: "RUNNING",
        cursors: { ...job.cursors, [next.entity]: result.next ?? "done" },
        movedCounts: { ...job.movedCounts, [next.entity]: (job.movedCounts[next.entity] ?? 0) + result.moved },
        skippedCounts: { ...job.skippedCounts, [next.entity]: (job.skippedCounts[next.entity] ?? 0) + result.skipped },
        updatedAt: sql`statement_timestamp()`,
      })
      .where(and(eq(reassignmentJobs.workspaceId, job.workspaceId), eq(reassignmentJobs.id, job.id)));
    return true;
  }

  private async fail(tx: Transaction, job: JobRow, code: "ACTOR_INACTIVE" | "TARGET_INACTIVE" | "TARGET_NOT_ALLOWED" | "INTERRUPTED") {
    const [failed] = await tx
      .update(reassignmentJobs)
      .set({ status: "FAILED", failureCode: code, version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
      .where(and(eq(reassignmentJobs.workspaceId, job.workspaceId), eq(reassignmentJobs.id, job.id)))
      .returning();
    if (failed) await this.audit(tx, failed, "reassignment.failed", { failureCode: code, movedCounts: failed.movedCounts, skippedCounts: failed.skippedCounts });
    return false;
  }

  /** Jobs left queued or running for ten minutes (a worker that stopped), queued again; their cursors make this safe. */
  async recover(): Promise<void> {
    const stale = await this.database.run({ systemJob: "reassignment-recovery" }, (tx) =>
      tx
        .select({ id: reassignmentJobs.id, workspaceId: reassignmentJobs.workspaceId, version: reassignmentJobs.version })
        .from(reassignmentJobs)
        .where(sql`${reassignmentJobs.status} in ('QUEUED', 'RUNNING') and ${reassignmentJobs.updatedAt} < now() - interval '10 minutes'`)
        .limit(100),
    );
    const attempt = `-r${Math.floor(Date.now() / 600_000)}`;
    for (const job of stale) await this.schedule(job, attempt);
  }

  private ordered(): ReassignParticipant[] {
    const registered = this.participants.list(ReassignParticipants).map((entry) => entry.impl);
    return reassignOrder.flatMap((entity) => registered.filter((participant) => participant.entity === entity));
  }

  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "members.reassign")) throw apiError(403, "FORBIDDEN", "You can't reassign records.");
    return caller;
  }

  /** The source: any member of the workspace, active or not; for a Manager, a member of a team they manage. */
  private async checkSource(tx: Transaction, caller: ActorContext, sourceId: string) {
    const known = await this.members.describeMembers(caller, [sourceId]);
    if (!known.has(sourceId)) throw apiError(404, "NOT_FOUND", "This member was not found.");
    if (!(await memberScope(tx, caller, "members.reassign")).allows(sourceId)) throw outsideTeams();
  }

  /**
   * BR-TEN-031: the target is an active member, not the source, and for a Manager a member of a team they manage. Each
   * built-in role may own every reassigned entity, so no role is refused here.
   */
  private async checkTarget(tx: Transaction, caller: ActorContext, sourceId: string, targetId: string) {
    if (targetId === sourceId) throw targetNotAllowed("Choose someone other than the member whose records move.");
    const target = await memberActor(tx, caller, targetId);
    if (!target) throw targetNotAllowed("Choose an active member of this workspace.");
    if (!(await memberScope(tx, caller, "members.reassign")).allows(targetId)) throw targetNotAllowed("Choose a member of a team you manage.");
  }

  private async visible(tx: Transaction, caller: ActorContext, jobId: string, forUpdate = false): Promise<JobRow> {
    const conditions: SQL[] = [eq(reassignmentJobs.workspaceId, caller.workspaceId), eq(reassignmentJobs.id, jobId)];
    if (!seesAll(caller)) conditions.push(eq(reassignmentJobs.createdByMembershipId, caller.membershipId));
    const query = tx.select().from(reassignmentJobs).where(and(...conditions));
    const [row] = forUpdate ? await query.for("update") : await query;
    if (!row) throw notFound();
    return row;
  }

  private audit(tx: Transaction, job: JobRow, action: string, changes: Record<string, unknown>, membershipId = job.createdByMembershipId) {
    return append(tx, { type: "MEMBER", workspaceId: job.workspaceId, membershipId }, {
      action,
      entityType: "reassignment",
      entityId: job.id,
      changes: { sourceMembershipId: job.sourceMembershipId, targetMembershipId: job.targetMembershipId, ...changes },
    });
  }

  private async views(actor: ActorContext, rows: JobRow[]): Promise<ReassignmentJob[]> {
    const names = await this.members.describeMembers(actor, rows.flatMap((row) => [row.sourceMembershipId, row.targetMembershipId, row.createdByMembershipId]));
    const person = (membershipId: string) => ({ membershipId, name: names.get(membershipId)?.name ?? "Former member" });
    return rows.map((row) => ({
      id: row.id,
      source: person(row.sourceMembershipId),
      target: person(row.targetMembershipId),
      openOnly: row.openOnly,
      status: row.status,
      counts: reassignOrder
        .filter((entity) => row.entities.includes(entity))
        .map((entity: ReassignEntity) => ({
          entity,
          preview: row.previewCounts[entity] ?? 0,
          moved: row.movedCounts[entity] ?? 0,
          skipped: row.skippedCounts[entity] ?? 0,
          done: row.cursors[entity] === "done",
        })),
      failureCode: row.failureCode,
      createdBy: person(row.createdByMembershipId),
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
    }));
  }
}

/** The driver's unique violation, wrapped by the query builder, on the one-job-per-source index. */
const oneRunning = (error: unknown) => {
  const cause = (error as { cause?: { code?: string; constraint?: string } }).cause;
  return cause?.code === "23505" && cause.constraint === "reassignment_jobs_one_running";
};

const seesAll = (caller: ActorContext) => isAdministrator(caller);

async function lock(tx: Transaction, workspaceId: string, jobId: string): Promise<JobRow | undefined> {
  const [row] = await tx
    .select()
    .from(reassignmentJobs)
    .where(and(eq(reassignmentJobs.workspaceId, workspaceId), eq(reassignmentJobs.id, jobId)))
    .for("update");
  return row;
}
