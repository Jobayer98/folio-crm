import type { ActivityTargetType } from "@folio/contracts/engagement";
import { tasks } from "@folio/database/schema/engagement";
import { and, eq, sql } from "drizzle-orm";
import { endOfDay, startOfDay, type Transaction } from "../platform/public.js";

const columns = { lead: tasks.leadId, contact: tasks.contactId, company: tasks.companyId, deal: tasks.dealId };

/** The IDs of the records of one type with an open task due on that day in the time zone, as a subquery. The caller applies visibility. */
export const recordsWithTaskDue = (tx: Transaction, workspaceId: string, type: ActivityTargetType, day: string, timeZone: string) =>
  tx
    .select({ id: columns[type] })
    .from(tasks)
    .where(
      and(
        eq(tasks.workspaceId, workspaceId),
        eq(tasks.status, "PENDING"),
        sql`${columns[type]} is not null and ${tasks.dueAt} >= ${startOfDay(day, timeZone)} and ${tasks.dueAt} < ${endOfDay(day, timeZone)}`,
      ),
    );
