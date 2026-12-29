// The console's own cursor for the one list it gives to members; each context owns its list paging.
import { sql, type AnyColumn } from "drizzle-orm";
import { apiError } from "../platform/public.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Keyset position after the last row of a page: creation time at microsecond precision, then ID. */
export interface Position {
  at: string;
  id: string;
}

/** A timestamp column rendered at the database's microsecond precision; `Date` would drop microseconds. */
export const microseconds = (column: AnyColumn) => sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Cursors are bound to the workspace and the list's filter. */
export const encodeCursor = (workspaceId: string, filter: string, { at, id }: Position) =>
  Buffer.from(JSON.stringify({ w: workspaceId, s: filter, t: at, i: id })).toString("base64url");

/** Anything but exactly our cursor, for this workspace and filter, is a 400, never a PostgreSQL cast error. */
export function decodeCursor(value: string, workspaceId: string, filter: string): Position {
  const invalid = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let cursor: { w?: unknown; s?: unknown; t?: unknown; i?: unknown } | null;
  try {
    cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!cursor || typeof cursor !== "object" || cursor.w !== workspaceId || cursor.s !== filter) throw invalid();
  const { t: at, i: id } = cursor;
  if (typeof at !== "string" || !instant.test(at) || typeof id !== "string" || !uuid.test(id)) throw invalid();
  const millis = Date.parse(`${at.slice(0, 23)}Z`);
  if (Number.isNaN(millis) || new Date(millis).toISOString().slice(0, 23) !== at.slice(0, 23)) throw invalid();
  return { at, id };
}
