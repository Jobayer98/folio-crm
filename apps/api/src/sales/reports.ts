import { Inject, Injectable } from "@nestjs/common";
import type { DashboardQuery, FunnelQuery, StageDurationQuery } from "@folio/contracts/reports";
import { dealHistory, deals, pipelineStages, pipelines } from "@folio/database/schema/sales";
import { and, asc, eq, gte, isNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { Database, endOfDay, notFound, startOfDay, type Transaction } from "../platform/public.js";
import { recordScope, reportScope, workloadOf, workspaceSettings, type ActorContext, type RecordScope } from "../tenancy/public.js";

/** Sales' part of the dashboard. Money is an exact decimal string; a figure that would divide by zero is null. */
export interface SalesAggregates {
  currency: string;
  timezone: string;
  /** Whether the viewer can see any active deal at all, whatever the period, pipeline or owner asked for. */
  hasDeals: boolean;
  openCount: number;
  openValue: string;
  weightedForecast: string;
  wonCount: number;
  lostCount: number;
  wonValue: string;
  averageDealSize: string | null;
  salesCycleDays: number | null;
}

/** What one member's deals came to in a period. */
export interface MemberDeals {
  won: number;
  wonValue: string;
  lost: number;
}

const inScope = (scope: RecordScope): SQL | undefined => scope.condition(deals.ownerMembershipId);
/** Amounts have two decimals; sums of many stay exact, because PostgreSQL adds them as decimals. */
const money = (expression: SQL) => sql<string>`round(coalesce(${expression}, 0), 2)::text`;

/**
 * What each of these members' deals won in a period of whole days, both included, in the workspace's time zone: by who
 * owns the deal now, archived deals left out, as on the dashboard. A member without a won deal is absent. The caller has
 * checked whose figures the actor may see.
 */
export async function wonByOwner(
  tx: Transaction,
  workspaceId: string,
  owners: readonly string[],
  period: { from: string; to: string },
): Promise<Map<string, { count: number; value: string }>> {
  const won = new Map<string, { count: number; value: string }>();
  if (owners.length === 0) return won;
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const rows = await tx
    .select({ owner: deals.ownerMembershipId, count: sql<number>`count(*)::int`, value: money(sql`sum(${deals.closingAmount})`) })
    .from(deals)
    .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
    .where(
      and(
        eq(deals.workspaceId, workspaceId),
        workloadOf(owners, deals.ownerMembershipId),
        isNull(deals.archivedAt),
        eq(pipelineStages.category, "WON"),
        gte(deals.closedAt, startOfDay(period.from, timezone)),
        lt(deals.closedAt, endOfDay(period.to, timezone)),
      ),
    )
    .groupBy(deals.ownerMembershipId);
  for (const { owner, count, value } of rows) if (owner) won.set(owner, { count, value });
  return won;
}

/**
 * Aggregates over the deals the actor can see now (BR-ANL-009 to BR-ANL-011). Archived deals count in none. Won and lost
 * go by the category of the deal's stage, so stages archived later still count; a reopened deal has no close time and
 * leaves both.
 */
@Injectable()
export class SalesReports {
  constructor(@Inject(Database) private readonly database: Database) {}

  aggregates(actor: ActorContext, query: DashboardQuery): Promise<SalesAggregates> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { currency, timezone } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await reportScope(tx, actor, "deals.read", query.ownerMembershipId);
      if (query.pipelineId) await this.pipeline(tx, actor, query.pipelineId);
      const open = sql`${deals.closedAt} is null`;
      const closed = (category: "WON" | "LOST") =>
        sql`${deals.closedAt} >= ${startOfDay(query.from, timezone)} and ${deals.closedAt} < ${endOfDay(query.to, timezone)} and ${pipelineStages.category} = ${category}`;
      const won = closed("WON");
      const [row] = await tx
        .select({
          openCount: sql<number>`(count(*) filter (where ${open}))::int`,
          openValue: money(sql`sum(${deals.amount}) filter (where ${open})`),
          weightedForecast: money(sql`sum(${deals.amount} * ${pipelineStages.probability}) filter (where ${open}) / 100`),
          wonCount: sql<number>`(count(*) filter (where ${won}))::int`,
          lostCount: sql<number>`(count(*) filter (where ${closed("LOST")}))::int`,
          wonValue: money(sql`sum(${deals.closingAmount}) filter (where ${won})`),
          averageDealSize: sql<string | null>`round(avg(${deals.closingAmount}) filter (where ${won}), 2)::text`,
          salesCycleDays: sql<number | null>`round((avg(extract(epoch from ${deals.closedAt} - ${deals.createdAt})) filter (where ${won}) / 86400)::numeric, 1)::float8`,
        })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(
          and(
            eq(deals.workspaceId, actor.workspaceId),
            inScope(scope),
            isNull(deals.archivedAt),
            query.pipelineId ? eq(deals.pipelineId, query.pipelineId) : undefined,
          ),
        );
      if (!row) throw new Error("An aggregate without a group always returns one row.");
      const some = await tx
        .select({ id: deals.id })
        .from(deals)
        .where(and(eq(deals.workspaceId, actor.workspaceId), inScope(await recordScope(tx, actor, "deals.read")), isNull(deals.archivedAt)))
        .limit(1);
      return { currency, timezone, hasDeals: some.length > 0, ...row };
    });
  }

  /**
   * The deals closed in a period of whole days, by who owns them now (BR-ANL-015), over the active deals the actor can
   * see now. A member without any is absent. The caller has checked whose figures the actor may see.
   */
  byMember(actor: ActorContext, members: readonly string[], period: { from: string; to: string }): Promise<Map<string, MemberDeals>> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await recordScope(tx, actor, "deals.read");
      const won = sql`${pipelineStages.category} = 'WON'`;
      const rows = await tx
        .select({
          member: deals.ownerMembershipId,
          won: sql<number>`(count(*) filter (where ${won}))::int`,
          wonValue: money(sql`sum(${deals.closingAmount}) filter (where ${won})`),
          lost: sql<number>`(count(*) filter (where ${pipelineStages.category} = 'LOST'))::int`,
        })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(
          and(
            eq(deals.workspaceId, actor.workspaceId),
            workloadOf(members, deals.ownerMembershipId),
            scope.condition(deals.ownerMembershipId, deals.id),
            isNull(deals.archivedAt),
            gte(deals.closedAt, startOfDay(period.from, timezone)),
            lt(deals.closedAt, endOfDay(period.to, timezone)),
          ),
        )
        .groupBy(deals.ownerMembershipId);
      return new Map(rows.flatMap(({ member, ...figures }) => (member ? [[member, figures] as const] : [])));
    });
  }

  /**
   * The open deals of a pipeline by stage, as they are now, in board order. An archived stage appears only while an
   * open deal is still in it, which a deal restored after the stage was archived can be.
   */
  funnel(actor: ActorContext, query: FunnelQuery) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { currency } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await reportScope(tx, actor, "deals.read", query.ownerMembershipId);
      const pipeline = await this.pipeline(tx, actor, query.pipelineId);
      const count = sql<number>`count(${deals.id})::int`;
      const stages = await tx
        .select({
          stageId: pipelineStages.id,
          name: pipelineStages.name,
          archived: sql<boolean>`${pipelineStages.archivedAt} is not null`,
          probability: pipelineStages.probability,
          count,
          value: money(sql`sum(${deals.amount})`),
          weightedValue: money(sql`sum(${deals.amount}) * ${pipelineStages.probability} / 100`),
        })
        .from(pipelineStages)
        .leftJoin(
          deals,
          and(eq(deals.workspaceId, actor.workspaceId), eq(deals.stageId, pipelineStages.id), isNull(deals.closedAt), isNull(deals.archivedAt), inScope(scope)),
        )
        .where(and(eq(pipelineStages.workspaceId, actor.workspaceId), eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.category, "OPEN")))
        .groupBy(pipelineStages.id)
        .having(sql`${pipelineStages.archivedAt} is null or count(${deals.id}) > 0`)
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.id));
      return { currency, pipeline, stages };
    });
  }

  /**
   * How long deals stay in each open stage, for visits that began in the period (BR-ANL-012). Every visit counts on its
   * own and ends with the deal's next entry that changes its stage; the last one is measured up to now. Closed stages
   * are left out, because a won or lost deal no longer waits. An archived stage appears only when it has visits.
   */
  stageDurations(actor: ActorContext, query: StageDurationQuery) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await reportScope(tx, actor, "deals.read", query.ownerMembershipId);
      const pipeline = await this.pipeline(tx, actor, query.pipelineId);
      // The next entry is looked up before the period's end is applied: a visit may well end later. Older entries cannot
      // matter and leave early, which saves sorting them; the day's margin allows for entries a moment out of order.
      const moves = tx
        .select({
          stageId: dealHistory.toStageId,
          startedAt: dealHistory.changedAt,
          endedAt: sql<Date | null>`lead(${dealHistory.changedAt}) over (partition by ${dealHistory.dealId} order by ${dealHistory.sequence})`.as("ended_at"),
        })
        .from(dealHistory)
        .innerJoin(deals, and(eq(deals.workspaceId, dealHistory.workspaceId), eq(deals.id, dealHistory.dealId)))
        .where(
          and(
            eq(dealHistory.workspaceId, actor.workspaceId),
            ne(dealHistory.kind, "AMOUNT_CHANGED"),
            gte(dealHistory.changedAt, sql`${startOfDay(query.from, timezone)} - interval '1 day'`),
            eq(deals.pipelineId, pipeline.id),
            isNull(deals.archivedAt),
            inScope(scope),
          ),
        )
        .as("moves");
      // Entries carry the time their transaction began, so two racing changes can be a moment out of order.
      const length = sql`greatest(extract(epoch from coalesce(${moves.endedAt}, now()) - ${moves.startedAt}), 0) / 3600`;
      const visits = sql<number>`count(${moves.stageId})::int`;
      const stages = await tx
        .select({
          stageId: pipelineStages.id,
          name: pipelineStages.name,
          archived: sql<boolean>`${pipelineStages.archivedAt} is not null`,
          visits,
          inProgress: sql<number>`(count(${moves.stageId}) filter (where ${moves.endedAt} is null))::int`,
          averageHours: sql<number | null>`round((avg(${length}) filter (where ${moves.stageId} is not null))::numeric, 2)::float8`,
          medianHours: sql<number | null>`round((percentile_cont(0.5) within group (order by ${length}) filter (where ${moves.stageId} is not null))::numeric, 2)::float8`,
        })
        .from(pipelineStages)
        .leftJoin(
          moves,
          and(
            eq(moves.stageId, pipelineStages.id),
            gte(moves.startedAt, startOfDay(query.from, timezone)),
            lt(moves.startedAt, endOfDay(query.to, timezone)),
          ),
        )
        .where(and(eq(pipelineStages.workspaceId, actor.workspaceId), eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.category, "OPEN")))
        .groupBy(pipelineStages.id)
        .having(sql`${pipelineStages.archivedAt} is null or count(${moves.stageId}) > 0`)
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.id));
      return { timezone, pipeline, stages };
    });
  }

  /** A pipeline of the workspace, archived or not; 404 otherwise. */
  private async pipeline(tx: Transaction, actor: ActorContext, pipelineId: string) {
    const [row] = await tx
      .select({ id: pipelines.id, name: pipelines.name })
      .from(pipelines)
      .where(and(eq(pipelines.workspaceId, actor.workspaceId), eq(pipelines.id, pipelineId)));
    if (!row) throw notFound();
    return row;
  }
}
