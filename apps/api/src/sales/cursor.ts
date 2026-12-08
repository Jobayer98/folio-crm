// Sales keeps its own cursor, as Tenancy, Customers and Leads do: each context owns its list paging (D14).
import { createHash } from "node:crypto";
import { apiError } from "../platform/public.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Keyset position after the last row of a page: the sort value as text, then the ID tie-breaker. */
export interface Position {
  value: string;
  id: string;
}

interface Cursor {
  w: string;
  f: string;
  v: string;
  i: string;
}

/** A short fingerprint of the filters and sort, so a cursor never continues another list (BR-ANL-005 rule). */
export const fingerprint = (parts: Record<string, string | undefined>) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 22);

export function encodeCursor(workspaceId: string, filter: string, position: Position) {
  const cursor: Cursor = { w: workspaceId, f: filter, v: position.value, i: position.id };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

/**
 * Anything but exactly our cursor shape, for this workspace and filter, is a 400. The sort value is checked by the
 * caller (`valid`), so a tampered value never reaches a SQL cast.
 */
export function decodeCursor(value: string, workspaceId: string, filter: string, valid: (sortValue: string) => boolean): Position {
  const invalid = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
  const cursor = parsed as Partial<Cursor>;
  if (
    cursor.w !== workspaceId ||
    cursor.f !== filter ||
    typeof cursor.v !== "string" ||
    !valid(cursor.v) ||
    typeof cursor.i !== "string" ||
    !uuid.test(cursor.i)
  ) {
    throw invalid();
  }
  return { value: cursor.v, id: cursor.i };
}

const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** A calendar-valid UTC instant at microsecond precision, as `microseconds` renders it. */
export function isInstant(value: string) {
  if (!instant.test(value)) return false;
  const millis = Date.parse(`${value.slice(0, 23)}Z`);
  return !Number.isNaN(millis) && new Date(millis).toISOString().slice(0, 23) === value.slice(0, 23);
}
