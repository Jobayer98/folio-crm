import { ticketPriorities, type TicketSort } from "@folio/contracts/tickets";
import { tickets } from "@folio/database/schema/support";
import { desc, sql, type SQL } from "drizzle-orm";
import type { Position } from "./cursor.js";

// The orders of a ticket list, and where the next page starts in each. Every one ends with the ID, so no ticket shows
// twice or never.

const ranked = sql.raw(ticketPriorities.map((priority) => `'${priority}'`).join(", "));
const rank = sql<number>`array_position(array[${ranked}]::text[], ${tickets.priority}) - 1`;
/**
 * When the next running target is due; null when none runs. All tickets count in the same business hours, so the one
 * due first has the least time left, and a target that has passed comes before any that has not.
 */
const due = sql`least(${tickets.firstResponseDueAt}, ${tickets.resolutionDueAt})`;
const utc = (moment: SQL) => sql<string>`to_char(${moment} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** What a cursor remembers of a row, at the database's own precision. */
export const positionColumns = { at: utc(sql`${tickets.createdAt}`), due: sql<string | null>`${utc(due)}` };

const newest = [desc(tickets.createdAt), desc(tickets.id)];
export const ticketOrder: Record<TicketSort, SQL[]> = {
  newest,
  oldest: [sql`${tickets.createdAt}`, sql`${tickets.id}`],
  priority: [sql`${rank} desc`, ...newest],
  timeLeft: [sql`${due} asc nulls last`, ...newest],
};

/** The tickets after a position, in that order. */
export function afterPosition(sort: TicketSort, { rank: priority, at, id, due: dueAt }: Position): SQL {
  const place = sql`(${at}::timestamptz, ${id}::uuid)`;
  const older = sql`(${tickets.createdAt}, ${tickets.id}) < ${place}`;
  switch (sort) {
    case "newest":
      return older;
    case "oldest":
      return sql`(${tickets.createdAt}, ${tickets.id}) > ${place}`;
    case "priority":
      return sql`(${rank}, ${tickets.createdAt}, ${tickets.id}) < (${priority}::int, ${at}::timestamptz, ${id}::uuid)`;
    case "timeLeft":
      if (!dueAt) return sql`(${due} is null and ${older})`;
      return sql`(${due} > ${dueAt}::timestamptz or ${due} is null or (${due} = ${dueAt}::timestamptz and ${older}))`;
  }
}
