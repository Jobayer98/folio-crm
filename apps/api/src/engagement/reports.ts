import { Inject, Injectable } from "@nestjs/common";
import { activities, tasks } from "@folio/database/schema/engagement";
import { and, eq, inArray, isNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { visibleCustomerIds } from "../customers/public.js";
import { visibleLeadIds } from "../leads/public.js";
import { Database, endOfDay, startOfDay, type Transaction } from "../platform/public.js";
import { visibleDealIds } from "../sales/public.js";
import { isAdministrator, workloadOf, workspaceSettings, type ActorContext } from "../tenancy/public.js";

/** The activities one member logged in a period. */
export interface MemberActivities {
  calls: number;
  emails: number;
  meetings: number;
  notes: number;
}
export interface MemberTasks {
  completed: number;
  overdue: number;
}

/** Engagement's part of the team report (BR-ANL-015), over what the actor can see now (BR-ANL-016). */
@Injectable()
export class EngagementReports {
  constructor(@Inject(Database) private readonly database: Database) {}

  /**
   * What each member logged, by when it happened, in a period of whole days. Archived activities do not count, nor do
   * the notes an automation rule wrote in a member's name. A member without any is absent. The caller has checked whose
   * figures the actor may see.
   */
  activitiesByMember(actor: ActorContext, members: readonly string[], period: { from: string; to: string }): Promise<Map<string, MemberActivities>> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const of = (type: "CALL" | "EMAIL" | "MEETING" | "NOTE") => sql<number>`(count(*) filter (where ${activities.type} = ${type}))::int`;
      const rows = await tx
        .select({ member: activities.authorMembershipId, calls: of("CALL"), emails: of("EMAIL"), meetings: of("MEETING"), notes: of("NOTE") })
        .from(activities)
        .where(
          and(
            eq(activities.workspaceId, actor.workspaceId),
            workloadOf(members, activities.authorMembershipId),
            isNull(activities.archivedAt),
            isNull(activities.ruleId),
            sql`${activities.occurredAt} >= ${startOfDay(period.from, timezone)} and ${activities.occurredAt} < ${endOfDay(period.to, timezone)}`,
            await onVisibleRecord(tx, actor, activities),
          ),
        )
        .groupBy(activities.authorMembershipId);
      return new Map(rows.map(({ member, ...counts }) => [member, counts]));
    });
  }

  /**
   * Each assignee's tasks: those completed in the period, and those that were open past their due time when it ended,
   * or are now while it is still going on. A task finished or cancelled only after the period's end was still overdue at
   * it. The actor's own tasks count even on records they can no longer see, as in their own list.
   */
  tasksByMember(actor: ActorContext, members: readonly string[], period: { from: string; to: string }): Promise<Map<string, MemberTasks>> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { timezone } = await workspaceSettings(tx, actor.workspaceId);
      const end = sql`least(${endOfDay(period.to, timezone)}, now())`;
      const completed = sql`(${tasks.completedAt} >= ${startOfDay(period.from, timezone)} and ${tasks.completedAt} < ${endOfDay(period.to, timezone)})`;
      const overdue = sql`(${tasks.dueAt} < ${end} and (${tasks.status} = 'PENDING' or ${tasks.completedAt} >= ${end} or ${tasks.cancelledAt} >= ${end}))`;
      const visible = await onVisibleRecord(tx, actor, tasks);
      const rows = await tx
        .select({
          member: tasks.assigneeMembershipId,
          completed: sql<number>`(count(*) filter (where ${completed}))::int`,
          overdue: sql<number>`(count(*) filter (where ${overdue}))::int`,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.workspaceId, actor.workspaceId),
            workloadOf(members, tasks.assigneeMembershipId),
            or(completed, overdue),
            visible && or(eq(tasks.assigneeMembershipId, actor.membershipId), visible),
          ),
        )
        .groupBy(tasks.assigneeMembershipId);
      return new Map(rows.flatMap(({ member, ...counts }) => (member ? [[member, counts] as const] : [])));
    });
  }
}

/** The row's record is one the actor can see, by its owner's rule; no condition for those who see every record. */
async function onVisibleRecord(
  tx: Transaction,
  actor: ActorContext,
  target: { leadId: SQLWrapper; contactId: SQLWrapper; companyId: SQLWrapper; dealId: SQLWrapper },
): Promise<SQL | undefined> {
  if (isAdministrator(actor)) return undefined;
  const { contactIds, companyIds } = await visibleCustomerIds(tx, actor);
  const { leadIds } = await visibleLeadIds(tx, actor);
  const { dealIds } = await visibleDealIds(tx, actor);
  return or(inArray(target.leadId, leadIds), inArray(target.contactId, contactIds), inArray(target.companyId, companyIds), inArray(target.dealId, dealIds));
}
