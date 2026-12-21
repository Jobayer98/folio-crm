// Integrations keeps its own cursor, as the other contexts do: each context owns its list paging.
import { sql, type AnyColumn } from "drizzle-orm";
import { apiError } from "../platform/public.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Keyset position after the last row of a page: creation time at microsecond precision, then ID. */
export interface Position {
  at: string;
  id: string;
}

interface Cursor {
  w: string;
  s: string;
  t: string;
  i: string;
}

/** A timestamp column rendered at the database's microsecond precision; `Date` would drop microseconds. */
export const microseconds = (column: AnyColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Cursors are bound to the workspace and the list's filter (same rule as BR-ANL-005). */
export function encodeCursor(workspaceId: string, filter: string, position: Position) {
  const cursor: Cursor = { w: workspaceId, s: filter, t: position.at, i: position.id };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

/** True for a calendar-valid UTC instant: rejects 2026-13-45 or 2026-02-30 that the pattern alone accepts. */
function realInstant(value: string) {
  const millis = Date.parse(`${value.slice(0, 23)}Z`);
  return !Number.isNaN(millis) && new Date(millis).toISOString().slice(0, 23) === value.slice(0, 23);
}

/**
 * Anything but exactly our cursor shape, for this workspace and filter, is a 400, never a TypeError or a PostgreSQL
 * cast error.
 */
export function decodeCursor(value: string, workspaceId: string, filter: string): Position {
  const invalid = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
  const cursor = parsed as Partial<Cursor>;
  const at = cursor.t;
  if (
    cursor.w !== workspaceId ||
    cursor.s !== filter ||
    typeof at !== "string" ||
    !instant.test(at) ||
    !realInstant(at) ||
    typeof cursor.i !== "string" ||
    !uuid.test(cursor.i)
  ) {
    throw invalid();
  }
  return { at, id: cursor.i };
}

/** `(created, id) > (position)` for a keyset page. */
export const after = (created: AnyColumn, id: AnyColumn, position: Position) =>
  sql`(${created}, ${id}) > (${position.at}::timestamptz, ${position.id}::uuid)`;
