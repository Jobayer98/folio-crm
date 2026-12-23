import { sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";

/** Today in the workspace's time zone and the day that many days later, as `YYYY-MM-DD`. */
export async function workspaceDay(tx: Transaction, workspaceId: string, later = 0): Promise<{ today: string; later: string }> {
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const { rows } = await tx.execute<{ today: string; later: string }>(sql`
    select to_char(day, 'YYYY-MM-DD') as today, to_char(day + ${later}::int, 'YYYY-MM-DD') as later
    from (select (statement_timestamp() at time zone ${timezone}::text)::date as day) as here`);
  if (!rows[0]) throw new Error("The database gave no date.");
  return rows[0];
}
