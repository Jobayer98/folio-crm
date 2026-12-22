import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { bandOf, checkScoringModel, scoreFields, scoreOf, type ScoringModelDraft } from "@folio/contracts/scoring";
import { leads, scoringModels, type ScoreReason, type ScoringBandRow, type ScoringRuleRow } from "@folio/database/schema/leads";
import { and, asc, desc, eq, gt, isNull, lt, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import {
  ConditionInvalid,
  Database,
  ErasurePurgers,
  Jobs,
  MAX_CONDITION_BATCH,
  Participants,
  apiError,
  checkCondition,
  conditionMatching,
  describeFields,
  failureCode,
  log,
  notFound,
  type ConditionTarget,
  type QueryField,
  type Transaction,
} from "../platform/public.js";
import { MemberDirectory, can, recordScope, resolveActor, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { leadQueryFields } from "./fields.js";

export const SCORING_JOB = "leads.scoring";
export const SCORING_ERASURE = "leads.scoring-models";
/** How long a lead rests after a change before it is scored, so that a burst of edits is scored once (BR-LEA-025). */
export const DEBOUNCE_SECONDS = 10;
const EVERY_SECONDS = 5;
/** Batches of one workspace in one round, so that a large one does not hold up the others. */
const BATCHES_A_ROUND = 10;
const DEFAULT_PAGE = 20;

type ModelRow = typeof scoringModels.$inferSelect;
type Rules = Pick<ModelRow, "rules" | "bands">;

export interface ScoringModelView {
  version: number;
  status: ModelRow["status"];
  /** `problem` says why a rule is skipped: its condition names a field or an option that is gone. */
  rules: Array<ScoringRuleRow & { problem: string | null }>;
  bands: ScoringBandRow[];
  needsAttention: boolean;
  createdAt: string;
  createdByName: string;
  activatedAt: string | null;
  /** How far the rescoring that activation started has come; null unless this version is active. */
  rescoring: { done: boolean; scored: number; total: number } | null;
}

const modelInvalid = (problems: Record<string, string>) => {
  const [path = "rules", message = "Check the model."] = Object.entries(problems)[0] ?? [];
  const place = /^(rules|bands)\[(\d+)\]/.exec(path);
  const where = place ? `${place[1] === "rules" ? "Rule" : "Band"} ${Number(place[2]) + 1}: ` : "";
  return apiError(400, "MODEL_INVALID", `${where}${message}`, problems);
};
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "The scoring rules changed since you loaded them. Reload and try again.");

/**
 * Lead scoring (BR-LEA-022 to BR-LEA-026). A model is saved as a new version and scores leads once it is activated.
 * Scores are written by the worker only: it rescores every active lead after an activation, in ID order, and then the
 * leads whose version moved on since they were scored. Both are read from the database each round, so nothing is lost
 * when a round is interrupted, and no way of changing a lead has to remember scoring.
 */
@Injectable()
export class LeadScoring implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: SCORING_JOB, everySeconds: EVERY_SECONDS, run: () => this.round() });
    this.participants.register(ErasurePurgers, {
      name: SCORING_ERASURE,
      impl: {
        name: SCORING_ERASURE,
        purge: async (tx, workspaceId, limit) => {
          const deleted = await tx.execute(
            sql`delete from ${scoringModels} where id = any(array(select id from ${scoringModels} where workspace_id = ${workspaceId} limit ${limit}))`,
          );
          return deleted.rowCount ?? 0;
        },
      },
    });
  }

  /** The active version, then the latest one when it was saved but not activated, and the number to save against. */
  async get(actor: ActorContext) {
    const { rows, latestVersion, fields } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [latest] = await tx.select().from(scoringModels).where(eq(scoringModels.workspaceId, actor.workspaceId)).orderBy(desc(scoringModels.version)).limit(1);
      const [active] = await tx.select().from(scoringModels).where(and(eq(scoringModels.workspaceId, actor.workspaceId), eq(scoringModels.status, "ACTIVE")));
      return {
        latestVersion: latest?.version ?? 0,
        rows: [active, latest?.status === "DRAFT" ? latest : undefined].filter((row) => row !== undefined),
        fields: latest ? await leadQueryFields(tx, actor.workspaceId) : [],
      };
    });
    return { latestVersion, models: await this.views(actor, rows, fields) };
  }

  /** Every version, newest first. */
  async versions(actor: ActorContext, query: { before?: number | undefined; limit?: number | undefined }) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const { rows, fields } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => ({
      rows: await tx
        .select()
        .from(scoringModels)
        .where(and(eq(scoringModels.workspaceId, actor.workspaceId), query.before ? lt(scoringModels.version, query.before) : undefined))
        .orderBy(desc(scoringModels.version))
        .limit(limit + 1),
      fields: await leadQueryFields(tx, actor.workspaceId),
    }));
    const page = rows.slice(0, limit);
    return { data: await this.views(actor, page, fields), nextBefore: rows.length > limit ? (page.at(-1)?.version ?? null) : null };
  }

  /** Saves the rules as the next version, a draft until it is activated. 409 when another version was saved meanwhile. */
  async save(actor: ActorContext, expectedVersion: number, raw: { rules: unknown; bands: unknown }): Promise<ScoringModelView> {
    const { row, fields } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.manager(tx, actor);
      const fields = await leadQueryFields(tx, caller.workspaceId);
      const model = checked(raw, fields);
      const [latest] = await tx
        .select({ version: scoringModels.version })
        .from(scoringModels)
        .where(eq(scoringModels.workspaceId, caller.workspaceId))
        .orderBy(desc(scoringModels.version))
        .limit(1);
      if ((latest?.version ?? 0) !== expectedVersion) throw versionConflict();
      const [created] = await tx
        .insert(scoringModels)
        .values({ workspaceId: caller.workspaceId, version: expectedVersion + 1, rules: model.rules, bands: model.bands, createdByMembershipId: caller.membershipId })
        // Two authors who saved at the same moment: the later one finds the version taken.
        .onConflictDoNothing()
        .returning();
      if (!created) throw versionConflict();
      await this.audit(tx, caller, created, "scoring-model.saved");
      return { row: created, fields };
    });
    return (await this.views(actor, [row], fields))[0] as ScoringModelView;
  }

  /** Makes a saved version the one that scores leads, and starts rescoring. Activating the active version changes nothing. */
  async activate(actor: ActorContext, version: number): Promise<ScoringModelView> {
    const { row, fields } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.manager(tx, actor);
      const fields = await leadQueryFields(tx, caller.workspaceId);
      const inWorkspace = eq(scoringModels.workspaceId, caller.workspaceId);
      // All versions are locked in one order, so two activations at once leave exactly one active.
      const locked = await tx.select({ version: scoringModels.version, status: scoringModels.status }).from(scoringModels).where(inWorkspace).orderBy(asc(scoringModels.version)).for("update");
      const target = locked.find((one) => one.version === version);
      if (!target) throw apiError(404, "NOT_FOUND", "This version was not found.");
      const chosen = and(inWorkspace, eq(scoringModels.version, version));
      if (target.status === "ACTIVE") {
        const [current] = await tx.select().from(scoringModels).where(chosen);
        if (!current) throw notFound();
        return { row: current, fields };
      }
      await tx.update(scoringModels).set({ status: "SUPERSEDED", rescoring: false }).where(and(inWorkspace, eq(scoringModels.status, "ACTIVE")));
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(leads).where(and(eq(leads.workspaceId, caller.workspaceId), isNull(leads.archivedAt)));
      const [activated] = await tx
        .update(scoringModels)
        .set({ status: "ACTIVE", activatedAt: sql`statement_timestamp()`, rescoring: true, rescoreCursor: null, rescoredCount: 0, rescoreTotal: counted?.total ?? 0 })
        .where(chosen)
        .returning();
      if (!activated) throw notFound();
      await this.audit(tx, caller, activated, "scoring-model.activated");
      return { row: activated, fields };
    });
    return (await this.views(actor, [row], fields))[0] as ScoringModelView;
  }

  /** What the given rules would make of one lead; nothing is stored. 404 for a lead the caller cannot see. */
  async test(actor: ActorContext, leadId: string, raw: { rules: unknown; bands: unknown }) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.manager(tx, actor);
      const fields = await leadQueryFields(tx, caller.workspaceId);
      const model = checked(raw, fields);
      const scope = await recordScope(tx, caller, "leads.read");
      const [lead] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.workspaceId, caller.workspaceId), eq(leads.id, leadId), scope.condition(leads.ownerMembershipId, leads.id)));
      if (!lead) throw notFound();
      const result = (await evaluate(tx, await targetOf(tx, caller.workspaceId, fields), model, [lead.id])).get(lead.id);
      if (!result) throw notFound();
      return result;
    });
  }

  /** One round over every workspace with an active model. A workspace that fails is tried again in the next round. */
  async round(): Promise<void> {
    const workspaces = await this.database.run({ systemJob: "lead-scoring" }, (tx) => tx.select({ id: scoringModels.workspaceId }).from(scoringModels).where(eq(scoringModels.status, "ACTIVE")));
    for (const { id } of workspaces) {
      try {
        for (let batch = 0; batch < BATCHES_A_ROUND; batch += 1) if (!(await this.scoreBatch(id))) break;
      } catch (error) {
        log.error("Lead scoring failed for a workspace.", { workspaceId: id, errorCode: failureCode(error) });
      }
    }
  }

  /** Scores the workspace's next batch in one unit of work; true when more may be waiting. */
  async scoreBatch(workspaceId: string, limit = MAX_CONDITION_BATCH): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      // The model's lock keeps a second worker, and an activation, out of this batch.
      const [model] = await tx.select().from(scoringModels).where(and(eq(scoringModels.workspaceId, workspaceId), eq(scoringModels.status, "ACTIVE"))).for("update", { skipLocked: true });
      if (!model) return false;
      const due: SQL | undefined = model.rescoring
        ? model.rescoreCursor
          ? gt(leads.id, model.rescoreCursor)
          : undefined
        : sql`${leads.scoredLeadVersion} is distinct from ${leads.version} and ${leads.updatedAt} <= now() - make_interval(secs => ${DEBOUNCE_SECONDS})`;
      // The leads stay as they are until they are scored, so the version stored with a score is the one it was made from.
      const batch = await tx
        .select({ id: leads.id, version: leads.version })
        .from(leads)
        .where(and(eq(leads.workspaceId, workspaceId), isNull(leads.archivedAt), due))
        .orderBy(asc(leads.id))
        .limit(limit)
        .for("no key update");
      const full = batch.length === limit;
      if (batch.length > 0) {
        const fields = await leadQueryFields(tx, workspaceId);
        const results = await evaluate(tx, await targetOf(tx, workspaceId, fields), model, batch.map((lead) => lead.id));
        const rows = batch.map((lead) => ({ id: lead.id, version: lead.version, ...results.get(lead.id) }));
        await tx.execute(sql`
          update ${leads} set score = made.score, score_band = made.band, score_breakdown = made.breakdown, scored_version = ${model.version},
            scored_lead_version = made.version, scored_at = statement_timestamp()
          from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as made(id uuid, version int, score int, band text, breakdown jsonb)
          where ${leads.workspaceId} = ${workspaceId} and ${leads.id} = made.id`);
      }
      if (model.rescoring) {
        await tx
          .update(scoringModels)
          .set({ rescoring: full, rescoreCursor: batch.at(-1)?.id ?? model.rescoreCursor, rescoredCount: model.rescoredCount + batch.length })
          .where(eq(scoringModels.id, model.id));
        // Leads that changed behind the cursor meanwhile come next.
        return true;
      }
      return full;
    });
  }

  /** The caller as they are now, who may manage scoring. */
  private async manager(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "scoring.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
    return caller;
  }

  private audit(tx: Transaction, caller: ActorContext, row: ModelRow, action: "scoring-model.saved" | "scoring-model.activated") {
    return append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
      action,
      entityType: "scoring-model",
      entityId: row.id,
      changes: { version: row.version, rules: row.rules.length, bands: row.bands.length },
    });
  }

  private async views(actor: ActorContext, rows: readonly ModelRow[], fields: readonly QueryField[]): Promise<ScoringModelView[]> {
    if (rows.length === 0) return [];
    const authors = await this.members.describeMembers(actor, rows.map((row) => row.createdByMembershipId));
    const usable = scorable(fields);
    return rows.map((row) => {
      const rules = row.rules.map((rule) => ({ label: rule.label, points: rule.points, condition: rule.condition, problem: problemOf(usable, rule.condition) }));
      return {
        version: row.version,
        status: row.status,
        rules,
        bands: row.bands,
        needsAttention: rules.some((rule) => rule.problem !== null),
        createdAt: row.createdAt.toISOString(),
        createdByName: authors.get(row.createdByMembershipId)?.name ?? "Unknown member",
        activatedAt: row.activatedAt?.toISOString() ?? null,
        rescoring: row.status === "ACTIVE" ? { done: !row.rescoring, scored: row.rescoredCount, total: Math.max(row.rescoreTotal, row.rescoredCount) } : null,
      };
    });
  }
}

const scorable = (fields: readonly QueryField[]) => fields.filter((field) => !scoreFields.has(field.key));

function checked(raw: { rules: unknown; bands: unknown }, fields: readonly QueryField[]): ScoringModelDraft {
  const result = checkScoringModel(raw, describeFields(fields));
  if ("problems" in result) throw modelInvalid(result.problems);
  return result.model;
}

function problemOf(fields: readonly QueryField[], condition: unknown): string | null {
  try {
    checkCondition(fields, condition);
    return null;
  } catch (error) {
    if (error instanceof ConditionInvalid) return error.message;
    throw error;
  }
}

/**
 * Leads as the model sees them (BR-LEA-024): the whole workspace, because its author sees every lead. The callers
 * choose which leads are scored and shown.
 */
async function targetOf(tx: Transaction, workspaceId: string, fields: readonly QueryField[]): Promise<ConditionTarget> {
  const { timezone } = await workspaceSettings(tx, workspaceId);
  return { table: leads, id: sql`${leads.id}`, fields: scorable(fields), workspaceId, timeZone: timezone, mandatory: eq(leads.workspaceId, workspaceId) };
}

/** Each lead's score, band and the rules that gave it points. A rule that no longer validates is skipped. */
async function evaluate(tx: Transaction, target: ConditionTarget, model: Rules, leadIds: readonly string[]) {
  const reasons = new Map<string, ScoreReason[]>(leadIds.map((id) => [id, []]));
  for (const [rule, { label, points, condition }] of model.rules.entries()) {
    let matching: Set<string>;
    try {
      matching = await conditionMatching(tx, target, leadIds, condition);
    } catch (error) {
      if (error instanceof ConditionInvalid) continue;
      throw error;
    }
    for (const id of matching) reasons.get(id)?.push({ rule, label, points });
  }
  return new Map(
    [...reasons].map(([id, breakdown]) => {
      const score = scoreOf(breakdown.map((reason) => reason.points));
      return [id, { score, band: bandOf(score, model.bands), breakdown }];
    }),
  );
}
