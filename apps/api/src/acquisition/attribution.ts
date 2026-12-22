import { Inject, Injectable } from "@nestjs/common";
import { attributionLimits, type AttributionReportQuery } from "@folio/contracts/reports";
import { leadSubmissions as submissions } from "@folio/database/schema/acquisition";
import { and, eq, sql } from "drizzle-orm";
import { pickListChoices } from "../customization/public.js";
import { visibleActiveLeads } from "../leads/public.js";
import { Database, endOfDay, startOfDay } from "../platform/public.js";
import { workspaceSettings, type ActorContext } from "../tenancy/public.js";

export interface AttributionCounts {
  leads: number;
  converted: number;
  disqualified: number;
}

/** Where captured leads came from (BR-ACQ-019). */
@Injectable()
export class AttributionReports {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * The leads that submissions created in the period, by their lead source or by campaign, with how many of them are
   * converted or disqualified by now. Only active leads the actor can see count, and test submissions never do. The
   * largest groups come first and the one without a value last; the totals also cover groups beyond the limit, because
   * campaign names come from visitors and have no bound of their own.
   */
  bySource(actor: ActorContext, query: AttributionReportQuery) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const { visible } = await visibleActiveLeads(tx, actor);
      const campaign = sql<string | null>`coalesce(nullif(btrim(${submissions.attribution} ->> 'utmCampaign'), ''), nullif(btrim(${submissions.attribution} ->> 'campaign'), ''))`;
      const value = query.groupBy === "source" ? sql<string | null>`${visible.source}` : campaign;
      const rows = await tx
        .select({
          key: value,
          leads: sql<number>`count(*)::int`,
          converted: sql<number>`count(*) filter (where ${visible.status} = 'CONVERTED')::int`,
          disqualified: sql<number>`count(*) filter (where ${visible.status} = 'DISQUALIFIED')::int`,
          groupCount: sql<number>`(count(*) over ())::int`,
          allLeads: sql<number>`(sum(count(*)) over ())::int`,
          allConverted: sql<number>`(sum(count(*) filter (where ${visible.status} = 'CONVERTED')) over ())::int`,
          allDisqualified: sql<number>`(sum(count(*) filter (where ${visible.status} = 'DISQUALIFIED')) over ())::int`,
        })
        .from(submissions)
        .innerJoin(visible, eq(visible.id, submissions.leadId))
        .where(
          and(
            eq(submissions.workspaceId, actor.workspaceId),
            eq(submissions.outcome, "CREATED"),
            eq(submissions.isTest, false),
            sql`${submissions.receivedAt} >= ${startOfDay(query.from, timezone)} and ${submissions.receivedAt} < ${endOfDay(query.to, timezone)}`,
          ),
        )
        .groupBy(value)
        // The group without a value is read first, so that the limit never drops it.
        .orderBy(sql`${value} is not null`, sql`count(*) desc`, value)
        .limit(attributionLimits.groups);
      const labels = query.groupBy === "source" ? new Map((await pickListChoices(tx, actor.workspaceId, "LEAD_SOURCE")).map((one) => [one.value, one.label])) : new Map<string, string>();
      const groups = rows.map(({ key, leads, converted, disqualified }) => ({ key, label: key === null ? null : (labels.get(key) ?? key), leads, converted, disqualified }));
      const [first] = rows;
      const totals: AttributionCounts = { leads: first?.allLeads ?? 0, converted: first?.allConverted ?? 0, disqualified: first?.allDisqualified ?? 0 };
      return {
        timezone,
        totals,
        groupCount: first?.groupCount ?? 0,
        groups: [...groups.filter((group) => group.key !== null), ...groups.filter((group) => group.key === null)],
      };
    });
  }
}
