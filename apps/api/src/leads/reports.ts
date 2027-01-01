import { Inject, Injectable } from "@nestjs/common";
import { leadAssignments, leads } from "@folio/database/schema/leads";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { Database, endOfDay, startOfDay } from "../platform/public.js";
import { recordScope, reportScope, workloadOf, workspaceSettings, type ActorContext } from "../tenancy/public.js";

/** What became of one member's leads in a period. */
export interface MemberLeads {
  /** Leads that became theirs in the period, each once however often it came back. */
  assigned: number;
  /** Of the assigned ones, those they have converted by now. */
  assignedConverted: number;
  /** Leads they converted in the period, whenever those were assigned. */
  converted: number;
}

/** Leads' part of the dashboard, over the active leads the actor can see now (BR-ANL-009, BR-ANL-010). */
@Injectable()
export class LeadReports {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** The leads created in the period, and how many of them have been converted by now. */
  conversionCohort(
    actor: ActorContext,
    query: { from: string; to: string; ownerMembershipId?: string | undefined },
  ): Promise<{ created: number; converted: number }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await reportScope(tx, actor, "leads.read", query.ownerMembershipId);
      const [row] = await tx
        .select({ created: sql<number>`count(*)::int`, converted: sql<number>`count(${leads.convertedAt})::int` })
        .from(leads)
        .where(
          and(
            eq(leads.workspaceId, actor.workspaceId),
            scope.condition(leads.ownerMembershipId),
            isNull(leads.archivedAt),
            sql`${leads.createdAt} >= ${startOfDay(query.from, timezone)} and ${leads.createdAt} < ${endOfDay(query.to, timezone)}`,
          ),
        );
      return row ?? { created: 0, converted: 0 };
    });
  }

  /**
   * Each member's leads in a period of whole days (BR-ANL-015), over the active leads the actor can see now, so a lead
   * that has moved out of the actor's sight counts for nobody. A converted lead never changes its owner, so its owner now
   * is who converted it. A member without any is absent. The caller has checked whose figures the actor may see.
   */
  byMember(actor: ActorContext, members: readonly string[], period: { from: string; to: string }): Promise<Map<string, MemberLeads>> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const scope = await recordScope(tx, actor, "leads.read");
      const visible = and(eq(leads.workspaceId, actor.workspaceId), isNull(leads.archivedAt), scope.condition(leads.ownerMembershipId, leads.id));
      const within = (column: SQL) => sql`${column} >= ${startOfDay(period.from, timezone)} and ${column} < ${endOfDay(period.to, timezone)}`;
      const assigned = await tx
        .select({
          member: leadAssignments.ownerMembershipId,
          assigned: sql<number>`count(distinct ${leads.id})::int`,
          assignedConverted: sql<number>`(count(distinct ${leads.id}) filter (where ${leads.convertedAt} is not null and ${leads.ownerMembershipId} = ${leadAssignments.ownerMembershipId}))::int`,
        })
        .from(leadAssignments)
        .innerJoin(leads, and(eq(leads.workspaceId, leadAssignments.workspaceId), eq(leads.id, leadAssignments.leadId)))
        .where(
          and(
            eq(leadAssignments.workspaceId, actor.workspaceId),
            workloadOf(members, leadAssignments.ownerMembershipId),
            within(sql`${leadAssignments.assignedAt}`),
            visible,
          ),
        )
        .groupBy(leadAssignments.ownerMembershipId);
      const converted = await tx
        .select({ member: leads.ownerMembershipId, converted: sql<number>`count(*)::int` })
        .from(leads)
        .where(and(visible, workloadOf(members, leads.ownerMembershipId), within(sql`${leads.convertedAt}`)))
        .groupBy(leads.ownerMembershipId);
      const found = new Map<string, MemberLeads>(assigned.map(({ member, ...counts }) => [member, { ...counts, converted: 0 }]));
      for (const row of converted) {
        if (row.member) found.set(row.member, { assigned: 0, assignedConverted: 0, ...found.get(row.member), converted: row.converted });
      }
      return found;
    });
  }
}
