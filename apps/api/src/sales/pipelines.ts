import { Inject, Injectable } from "@nestjs/common";
import {
  fixedProbability,
  fixedProbabilityMessage,
  pipelineLimits,
  type CreatePipelineInput,
  type CreateStageInput,
  type StageCategory,
  type UpdatePipelineInput,
  type UpdateStageInput,
} from "@folio/contracts/sales";
import { deals, pipelineStages, pipelines } from "@folio/database/schema/sales";
import { and, asc, count, eq, gt, gte, inArray, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";

/** A stage as the API returns it. */
export interface StageView {
  id: string;
  name: string;
  category: StageCategory;
  probability: number;
  position: number;
  archivedAt: string | null;
}

/** A pipeline as the API returns it. */
export interface PipelineView {
  id: string;
  name: string;
  archivedAt: string | null;
  version: number;
  stages: StageView[];
  createdAt: string;
  updatedAt: string;
}

interface PipelineRow {
  id: string;
  name: string;
  archivedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

interface StageRow {
  id: string;
  pipelineId: string;
  name: string;
  category: StageCategory;
  probability: number;
  position: number;
  archivedAt: Date | null;
}

const pipelineColumns = {
  id: pipelines.id,
  name: pipelines.name,
  archivedAt: pipelines.archivedAt,
  version: pipelines.version,
  createdAt: pipelines.createdAt,
  updatedAt: pipelines.updatedAt,
};
const stageColumns = {
  id: pipelineStages.id,
  pipelineId: pipelineStages.pipelineId,
  name: pipelineStages.name,
  category: pipelineStages.category,
  probability: pipelineStages.probability,
  position: pipelineStages.position,
  archivedAt: pipelineStages.archivedAt,
};

const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This pipeline changed since you loaded it. Reload and try again.");
const invalidInput = (field: string, message: string) =>
  apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: message });
const member = (caller: ActorContext): AuditActor => ({
  type: "MEMBER",
  workspaceId: caller.workspaceId,
  membershipId: caller.membershipId,
});
const now = sql`statement_timestamp()`;

/** Active stages first in board order, then archived stages, most recently archived first. */
function stageOrder(a: StageRow, b: StageRow) {
  if (!a.archivedAt !== !b.archivedAt) return a.archivedAt ? 1 : -1;
  if (a.archivedAt && b.archivedAt) return b.archivedAt.getTime() - a.archivedAt.getTime() || a.id.localeCompare(b.id);
  return a.position - b.position;
}

function view(row: PipelineRow, stages: StageRow[]): PipelineView {
  return {
    id: row.id,
    name: row.name,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    stages: [...stages].sort(stageOrder).map((stage) => ({
      id: stage.id,
      name: stage.name,
      category: stage.category,
      probability: stage.probability,
      position: stage.position,
      archivedAt: stage.archivedAt?.toISOString() ?? null,
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Pipelines and stages. Pipelines carry no owner: every member reads them and only Owner and Admin change them
 * (`pipelines.manage`, rechecked under the transaction). The pipeline's version guards the pipeline and all its stages.
 * Lock order: the pipeline row, then its stages in ID order; changes to active pipeline names or counts also take a
 * per-workspace advisory lock first, so the limit and name checks cannot race. Nothing is ever deleted (BR-SAL-026).
 */
@Injectable()
export class Pipelines {
  constructor(@Inject(Database) private readonly database: Database) {}

  async list(actor: ActorContext, includeArchived: boolean) {
    const data = await this.run(actor, async (tx) => {
      await this.caller(tx, actor);
      const rows = (await tx
        .select(pipelineColumns)
        .from(pipelines)
        .where(and(eq(pipelines.workspaceId, actor.workspaceId), includeArchived ? undefined : isNull(pipelines.archivedAt)))
        .orderBy(asc(pipelines.createdAt), asc(pipelines.id))) as PipelineRow[];
      if (rows.length === 0) return [];
      const stages = (await tx
        .select(stageColumns)
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.workspaceId, actor.workspaceId),
            inArray(
              pipelineStages.pipelineId,
              rows.map((row) => row.id),
            ),
            includeArchived ? undefined : isNull(pipelineStages.archivedAt),
          ),
        )) as StageRow[];
      return rows.map((row) =>
        view(
          row,
          stages.filter((stage) => stage.pipelineId === row.id),
        ),
      );
    });
    return { data };
  }

  /** Stage categories, unique names and the active-pipeline limit: BR-SAL-001, BR-SAL-011, BR-SAL-012. */
  async create(actor: ActorContext, input: CreatePipelineInput) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      await this.lockNames(tx, caller.workspaceId);
      await this.assertPipelineSlot(tx, caller.workspaceId);
      await this.assertPipelineNameFree(tx, caller.workspaceId, input.name);
      const [created] = (await tx
        .insert(pipelines)
        .values({ workspaceId: caller.workspaceId, name: input.name })
        .returning(pipelineColumns)) as PipelineRow[];
      if (!created) throw new Error("Insert returned no row.");
      const stages = (await tx
        .insert(pipelineStages)
        .values(
          input.stages.map((stage, index) => ({
            workspaceId: caller.workspaceId,
            pipelineId: created.id,
            name: stage.name,
            category: stage.category,
            probability: stage.probability,
            position: index + 1,
          })),
        )
        .returning(stageColumns)) as StageRow[];
      await append(tx, member(caller), {
        action: "pipeline.created",
        entityType: "pipeline",
        entityId: created.id,
        changes: { name: created.name, stageCount: stages.length },
      });
      for (const stage of stages) await this.auditStageCreated(tx, caller, stage);
      return view(created, stages);
    });
    return { data };
  }

  /** Rename (for concurrent edits). */
  async update(actor: ActorContext, pipelineId: string, input: UpdatePipelineInput) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      await this.lockNames(tx, caller.workspaceId);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, input.expectedVersion);
      if (input.name === pipeline.name) return view(pipeline, stages);
      if (!pipeline.archivedAt) await this.assertPipelineNameFree(tx, caller.workspaceId, input.name, pipeline.id);
      const updated = await this.bump(tx, pipeline, { name: input.name });
      await append(tx, member(caller), {
        action: "pipeline.updated",
        entityType: "pipeline",
        entityId: pipeline.id,
        changes: { name: { old: pipeline.name, new: updated.name } },
      });
      return view(updated, stages);
    });
    return { data };
  }

  /** Refused while the pipeline has open deals (BR-SAL-013). */
  async archive(actor: ActorContext, pipelineId: string, expectedVersion: number) {
    await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { pipeline } = await this.lock(tx, caller, pipelineId, expectedVersion);
      if (pipeline.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This pipeline is already archived.");
      // BR-SAL-013: open, non-archived deals block it; closed deals stay readable. Deal changes hold the pipeline
      // shared, so none can slip in between this count and the archive.
      if ((await openDeals(tx, eq(deals.pipelineId, pipeline.id))) > 0) {
        throw apiError(409, "PIPELINE_HAS_OPEN_DEALS", "This pipeline still has open deals. Close, move or archive them first.");
      }
      await this.bump(tx, pipeline, { archivedAt: now });
      await append(tx, member(caller), {
        action: "pipeline.archived",
        entityType: "pipeline",
        entityId: pipeline.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  /** Always allowed, within the name and count rules for active pipelines. */
  async restore(actor: ActorContext, pipelineId: string, expectedVersion: number) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      await this.lockNames(tx, caller.workspaceId);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, expectedVersion);
      if (!pipeline.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This pipeline is not archived.");
      await this.assertPipelineNameFree(tx, caller.workspaceId, pipeline.name, pipeline.id);
      await this.assertPipelineSlot(tx, caller.workspaceId);
      const restored = await this.bump(tx, pipeline, { archivedAt: null });
      await append(tx, member(caller), {
        action: "pipeline.restored",
        entityType: "pipeline",
        entityId: pipeline.id,
        changes: { archived: { old: true, new: false } },
      });
      return view(restored, stages);
    });
    return { data };
  }

  /** BR-SAL-010 to BR-SAL-012: a new stage at a board position. */
  async createStage(actor: ActorContext, pipelineId: string, input: CreateStageInput) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, input.expectedVersion);
      const active = stages.filter((stage) => !stage.archivedAt);
      if (active.length >= pipelineLimits.stages) {
        throw apiError(409, "LIMIT_REACHED", `A pipeline can have at most ${pipelineLimits.stages} active stages.`);
      }
      const position = input.position ?? active.length + 1;
      if (position > active.length + 1) invalidPosition(active.length + 1);
      assertStageNameFree(active, input.name);
      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} + 1`, updatedAt: now })
        .where(and(activeStagesOf(pipeline.id), gte(pipelineStages.position, position)));
      const [created] = (await tx
        .insert(pipelineStages)
        .values({
          workspaceId: caller.workspaceId,
          pipelineId: pipeline.id,
          name: input.name,
          category: input.category,
          probability: input.probability,
          position,
        })
        .returning(stageColumns)) as StageRow[];
      if (!created) throw new Error("Insert returned no row.");
      const updated = await this.bump(tx, pipeline, {});
      await this.auditStageCreated(tx, caller, created);
      return view(updated, await this.stagesOf(tx, pipeline.id));
    });
    return { data };
  }

  /** BR-SAL-010: rename, re-weight or move; never a category change. */
  async updateStage(actor: ActorContext, pipelineId: string, stageId: string, input: UpdateStageInput) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, input.expectedVersion);
      const stage = findStage(stages, stageId);
      if (stage.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This stage is archived. Restore it before editing it.");
      const active = stages.filter((s) => !s.archivedAt);
      const changes: Record<string, { old: unknown; new: unknown }> = {};
      const next: Partial<Pick<StageRow, "name" | "probability" | "position">> = {};
      if (input.name !== undefined && input.name !== stage.name) {
        assertStageNameFree(
          active.filter((s) => s.id !== stage.id),
          input.name,
        );
        next.name = input.name;
      }
      if (input.probability !== undefined && input.probability !== stage.probability) {
        // BR-SAL-010: Won and Lost probabilities are fixed; only Open stages are re-weighted.
        const fixed = fixedProbability(stage.category);
        if (fixed !== null) throw invalidInput("probability", fixedProbabilityMessage(stage.category as "WON" | "LOST"));
        next.probability = input.probability;
      }
      if (input.position !== undefined && input.position !== stage.position) {
        if (input.position > active.length) invalidPosition(active.length);
        next.position = input.position;
      }
      const fields = Object.keys(next) as Array<keyof typeof next>;
      if (fields.length === 0) return view(pipeline, stages);
      if (next.position !== undefined) {
        // The stages between the old and new place move one step towards the gap (deferred uniqueness).
        const from = stage.position;
        const to = next.position;
        await tx
          .update(pipelineStages)
          .set({ position: sql`${pipelineStages.position} ${sql.raw(to < from ? "+" : "-")} 1`, updatedAt: now })
          .where(
            and(
              activeStagesOf(pipeline.id),
              ne(pipelineStages.id, stage.id),
              gte(pipelineStages.position, Math.min(from, to)),
              lte(pipelineStages.position, Math.max(from, to)),
            ),
          );
      }
      await tx
        .update(pipelineStages)
        .set({ ...next, updatedAt: now })
        .where(eq(pipelineStages.id, stage.id));
      for (const field of fields) changes[field] = { old: stage[field], new: next[field] };
      const updated = await this.bump(tx, pipeline, {});
      await append(tx, member(caller), {
        action: "stage.updated",
        entityType: "stage",
        entityId: stage.id,
        changes,
      });
      return view(updated, await this.stagesOf(tx, pipeline.id));
    });
    return { data };
  }

  /**
   * BR-SAL-001, BR-SAL-007, BR-SAL-023: archives, never deletes; open deals and the last active stage of a category
   * keep it.
   */
  async archiveStage(actor: ActorContext, pipelineId: string, stageId: string, expectedVersion: number) {
    await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, expectedVersion);
      const stage = findStage(stages, stageId);
      if (stage.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This stage is already archived.");
      // BR-SAL-023: only open, non-archived deals block it, and the refusal says how many. Only Owner and Admin get
      // here, and they see every deal, so the count reveals nothing hidden.
      const open = await openDeals(tx, eq(deals.stageId, stage.id));
      if (open > 0) {
        throw apiError(
          409,
          "STAGE_HAS_DEALS",
          `${open === 1 ? "1 open deal is" : `${open} open deals are`} in this stage. Move them to another stage first.`,
          { openDealCount: String(open) },
        );
      }
      const others = stages.filter((s) => !s.archivedAt && s.id !== stage.id && s.category === stage.category);
      if (others.length === 0) {
        throw apiError(
          409,
          "LAST_STAGE_OF_CATEGORY",
          `This is the only ${categoryLabel(stage.category)} stage. Add another ${categoryLabel(stage.category)} stage before archiving it.`,
        );
      }
      await tx
        .update(pipelineStages)
        .set({ archivedAt: now, updatedAt: now })
        .where(eq(pipelineStages.id, stage.id));
      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} - 1`, updatedAt: now })
        .where(and(activeStagesOf(pipeline.id), gt(pipelineStages.position, stage.position)));
      await this.bump(tx, pipeline, {});
      await append(tx, member(caller), {
        action: "stage.archived",
        entityType: "stage",
        entityId: stage.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  /** Back as the last column, within the name and count rules for active stages. */
  async restoreStage(actor: ActorContext, pipelineId: string, stageId: string, expectedVersion: number) {
    const data = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { pipeline, stages } = await this.lock(tx, caller, pipelineId, expectedVersion);
      const stage = findStage(stages, stageId);
      if (!stage.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This stage is not archived.");
      const active = stages.filter((s) => !s.archivedAt);
      assertStageNameFree(active, stage.name);
      if (active.length >= pipelineLimits.stages) {
        throw apiError(409, "LIMIT_REACHED", `A pipeline can have at most ${pipelineLimits.stages} active stages.`);
      }
      await tx
        .update(pipelineStages)
        .set({ archivedAt: null, position: active.length + 1, updatedAt: now })
        .where(eq(pipelineStages.id, stage.id));
      const updated = await this.bump(tx, pipeline, {});
      await append(tx, member(caller), {
        action: "stage.restored",
        entityType: "stage",
        entityId: stage.id,
        changes: { archived: { old: true, new: false } },
      });
      return view(updated, await this.stagesOf(tx, pipeline.id));
    });
    return { data };
  }

  /**
   * One unit of work in the caller's workspace. The name checks run under locks, so the unique indexes are only a
   * backstop; should one still fire (the database lowercases a character differently), it is the same 409.
   */
  private async run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await this.database.run({ workspaceId: actor.workspaceId }, work);
    } catch (error) {
      if (uniqueNameViolation(error)) throw apiError(409, "DUPLICATE_NAME", "An active pipeline or stage already has this name.");
      throw error;
    }
  }

  /** Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const current = await resolveActor(tx, actor);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** Only Owner and Admin configure pipelines, checked again with the role read in this transaction. */
  private async manager(tx: Transaction, actor: ActorContext) {
    const caller = await this.caller(tx, actor);
    if (!can(caller, "pipelines.manage")) throw forbidden();
    return caller;
  }

  /** Serializes changes to the set of active pipeline names and to their count in one workspace. */
  private async lockNames(tx: Transaction, workspaceId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sales:pipelines:${workspaceId}`}, 0))`);
  }

  /** Locks the pipeline, then its stages in ID order, and checks the version (409 when stale). */
  private async lock(tx: Transaction, caller: ActorContext, pipelineId: string, expectedVersion: number) {
    const [pipeline] = (await tx
      .select(pipelineColumns)
      .from(pipelines)
      .where(and(eq(pipelines.workspaceId, caller.workspaceId), eq(pipelines.id, pipelineId)))
      .for("update")) as PipelineRow[];
    if (!pipeline) throw notFound();
    const stages = (await tx
      .select(stageColumns)
      .from(pipelineStages)
      .where(and(eq(pipelineStages.workspaceId, caller.workspaceId), eq(pipelineStages.pipelineId, pipeline.id)))
      .orderBy(asc(pipelineStages.id))
      .for("update")) as StageRow[];
    if (pipeline.version !== expectedVersion) throw versionConflict();
    return { pipeline, stages };
  }

  private async stagesOf(tx: Transaction, pipelineId: string) {
    return (await tx.select(stageColumns).from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId))) as StageRow[];
  }

  /** Every pipeline or stage change moves the pipeline to its next version. */
  private async bump(tx: Transaction, pipeline: PipelineRow, set: { name?: string; archivedAt?: SQL | null }) {
    const [updated] = (await tx
      .update(pipelines)
      .set({ ...set, version: pipeline.version + 1, updatedAt: now })
      .where(eq(pipelines.id, pipeline.id))
      .returning(pipelineColumns)) as PipelineRow[];
    if (!updated) throw notFound();
    return updated;
  }

  /** BR-SAL-012: at most 20 active pipelines per workspace. */
  private async assertPipelineSlot(tx: Transaction, workspaceId: string) {
    const [row] = await tx
      .select({ total: count() })
      .from(pipelines)
      .where(and(eq(pipelines.workspaceId, workspaceId), isNull(pipelines.archivedAt)));
    if ((row?.total ?? 0) >= pipelineLimits.pipelines) {
      throw apiError(409, "LIMIT_REACHED", `A workspace can have at most ${pipelineLimits.pipelines} active pipelines.`);
    }
  }

  /** BR-SAL-011: unique (case-insensitive, as the database compares) among active pipelines. */
  private async assertPipelineNameFree(tx: Transaction, workspaceId: string, name: string, except?: string) {
    const [taken] = await tx
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.workspaceId, workspaceId),
          isNull(pipelines.archivedAt),
          sql`lower(${pipelines.name}) = lower(${name})`,
          except ? ne(pipelines.id, except) : undefined,
        ),
      )
      .limit(1);
    if (taken) throw apiError(409, "DUPLICATE_NAME", "An active pipeline already has this name.");
  }

  private async auditStageCreated(tx: Transaction, caller: ActorContext, stage: StageRow) {
    await append(tx, member(caller), {
      action: "stage.created",
      entityType: "stage",
      entityId: stage.id,
      changes: {
        pipelineId: stage.pipelineId,
        name: stage.name,
        category: stage.category,
        probability: stage.probability,
        position: stage.position,
      },
    });
  }
}

/** A unique violation of an active-name index, through the driver's and ORM's wrapping. */
function uniqueNameViolation(error: unknown) {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (code === "23505") return constraint === "pipelines_active_name" || constraint === "pipeline_stages_active_name";
  }
  return false;
}

/** Open (not closed), non-archived deals matching the condition; the caller holds the pipeline exclusively. */
async function openDeals(tx: Transaction, condition: SQL | undefined) {
  const [row] = await tx
    .select({ total: count() })
    .from(deals)
    .where(and(condition, isNull(deals.closedAt), isNull(deals.archivedAt)));
  return row?.total ?? 0;
}

const activeStagesOf = (pipelineId: string) =>
  and(eq(pipelineStages.pipelineId, pipelineId), isNull(pipelineStages.archivedAt));

function findStage(stages: StageRow[], stageId: string) {
  const stage = stages.find((s) => s.id === stageId);
  if (!stage) throw notFound();
  return stage;
}

/** BR-SAL-011 among the pipeline's active stages; the stage rows are locked, so the check cannot race. */
function assertStageNameFree(active: StageRow[], name: string) {
  const lower = name.toLowerCase();
  if (active.some((stage) => stage.name.toLowerCase() === lower)) {
    throw apiError(409, "DUPLICATE_NAME", "An active stage of this pipeline already has this name.");
  }
}

function invalidPosition(max: number): never {
  throw invalidInput("position", `Choose a position from 1 to ${max}.`);
}

const categoryLabel = (category: StageCategory) => (category === "OPEN" ? "Open" : category === "WON" ? "Won" : "Lost");

/** How a workspace's pipelines are set up. No deal, no figure of one. */
export interface PipelineOutline {
  name: string;
  archived: boolean;
  stages: Array<{ name: string; category: StageCategory; probability: number; archived: boolean }>;
}
/** The workspace's pipelines with their stages in board order, archived ones last. */
export async function pipelineOutlines(tx: Transaction, workspaceId: string): Promise<PipelineOutline[]> {
  const rows = await tx.select(pipelineColumns).from(pipelines).where(eq(pipelines.workspaceId, workspaceId)).orderBy(asc(pipelines.createdAt), asc(pipelines.id));
  const stages = await tx.select(stageColumns).from(pipelineStages).where(eq(pipelineStages.workspaceId, workspaceId));
  return [...rows.filter(({ archivedAt }) => !archivedAt), ...rows.filter(({ archivedAt }) => archivedAt)].map(({ id, name, archivedAt }) => ({
    name,
    archived: archivedAt !== null,
    stages: stages
      .filter(({ pipelineId }) => pipelineId === id)
      .sort(stageOrder)
      .map(({ name, category, probability, archivedAt }) => ({ name, category, probability, archived: archivedAt !== null })),
  }));
}
