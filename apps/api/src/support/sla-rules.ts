import { businessHours, slaPolicies } from "@folio/database/schema/support";
import { eq, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import { BusinessCalendar } from "./business-time.js";
import type { ClockRules, PriorityTargets } from "./clocks.js";

const key = (workspaceId: string) => sql`hashtextextended(${`support:sla:${workspaceId}`}, 0)`;

/**
 * Before the targets or the hours change: waits until every ticket that went by the old ones is stored, so that what is
 * worked out again after the change finds them all. Taken before any ticket is locked.
 */
export const lockSla = (tx: Transaction, workspaceId: string) => tx.execute(sql`select pg_advisory_xact_lock(${key(workspaceId)})`);

/**
 * The workspace's targets and business hours, and the database's time. Whoever stores what follows from them `holds`
 * them until the unit of work ends, after locking the ticket; many can at once.
 */
export async function clockRules(tx: Transaction, workspaceId: string, hold = true): Promise<ClockRules> {
  if (hold) await tx.execute(sql`select pg_advisory_xact_lock_shared(${key(workspaceId)})`);
  const [hours] = await tx.select().from(businessHours).where(eq(businessHours.workspaceId, workspaceId));
  const policies = await tx.select().from(slaPolicies).where(eq(slaPolicies.workspaceId, workspaceId));
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const { rows } = await tx.execute<{ now: string }>(sql`select floor(extract(epoch from statement_timestamp()) * 1000)::text as now`);
  if (!rows[0]) throw new Error("The database gave no time.");
  const targets: PriorityTargets = {};
  for (const { priority, firstResponseMinutes, resolutionMinutes } of policies) targets[priority] = { FIRST_RESPONSE: firstResponseMinutes, RESOLUTION: resolutionMinutes };
  return { now: new Date(Number(rows[0].now)), calendar: hours ? new BusinessCalendar({ days: hours.days, holidays: hours.holidays, timezone }) : null, targets };
}
