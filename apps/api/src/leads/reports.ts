import { Inject, Injectable } from "@nestjs/common";
import { leads } from "@folio/database/schema/leads";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Database, endOfDay, startOfDay } from "../platform/public.js";
import { reportScope, workspaceSettings, type ActorContext } from "../tenancy/public.js";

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
      const scope = await reportScope(tx, actor, query.ownerMembershipId);
      const [row] = await tx
        .select({ created: sql<number>`count(*)::int`, converted: sql<number>`count(${leads.convertedAt})::int` })
        .from(leads)
        .where(
          and(
            eq(leads.workspaceId, actor.workspaceId),
            scope.all ? undefined : inArray(leads.ownerMembershipId, scope.membershipIds),
            isNull(leads.archivedAt),
            sql`${leads.createdAt} >= ${startOfDay(query.from, timezone)} and ${leads.createdAt} < ${endOfDay(query.to, timezone)}`,
          ),
        );
      return row ?? { created: 0, converted: 0 };
    });
  }
}
