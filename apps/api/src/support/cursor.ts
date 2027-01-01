// Support keeps its own cursor, as the other contexts do: each context owns its list paging.
import { createHash } from "node:crypto";
import { apiError } from "../platform/public.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/**
 * After the last ticket of a page: the rank of its priority, its time at microsecond precision, then its ID. `due` is
 * when its next target is due, for a list by time left; null without one.
 */
export interface Position {
  rank: number;
  at: string;
  id: string;
  due?: string | null;
}

/** A short fingerprint of the filters and sort, so a cursor never continues another list. */
export const fingerprint = (parts: Record<string, string | undefined>) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 22);

export const encodeCursor = (workspaceId: string, filter: string, { rank, at, id, due }: Position) =>
  Buffer.from(JSON.stringify({ w: workspaceId, f: filter, r: rank, t: at, i: id, d: due })).toString("base64url");

/** True for a calendar-valid UTC instant: the pattern alone accepts 2026-02-30, which the database would refuse. */
function realInstant(value: string) {
  const millis = Date.parse(`${value.slice(0, 23)}Z`);
  return !Number.isNaN(millis) && new Date(millis).toISOString().slice(0, 23) === value.slice(0, 23);
}

/** Anything but exactly our cursor, for this workspace and filter, is a 400: a tampered value never reaches a query. */
export function decodeCursor(value: string, workspaceId: string, filter: string): Position {
  const invalid = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
  const { w, f, r, t, i, d } = parsed as Record<string, unknown>;
  if (w !== workspaceId || f !== filter || typeof r !== "number" || !Number.isInteger(r) || r < 0 || r > 3) throw invalid();
  const isInstant = (value: unknown): value is string => typeof value === "string" && instant.test(value) && realInstant(value);
  if (!isInstant(t) || typeof i !== "string" || !uuid.test(i)) throw invalid();
  if (d !== undefined && d !== null && !isInstant(d)) throw invalid();
  return { rank: r, at: t, id: i, ...(d === undefined ? {} : { due: d }) };
}
