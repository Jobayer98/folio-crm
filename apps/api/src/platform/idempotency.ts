import { createHash } from "node:crypto";
import { idempotencyKeys } from "@folio/database/schema/platform";
import { and, eq, sql } from "drizzle-orm";
import { apiError } from "./errors.js";
import type { Transaction } from "./database.js";

export type IdempotencyScope =
  | { kind: "USER"; id: string }
  | { kind: "MEMBERSHIP"; id: string; workspaceId: string };

export interface IdempotentResult<T> {
  status: number;
  body: T;
}

export const idempotencyKeyRequired = () =>
  apiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Send an Idempotency-Key header with this request.");

/** Canonical JSON: object keys sorted at every level, undefined members omitted. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, member]) => `${JSON.stringify(k)}:${canonical(member)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Runs `command` at most once per scope, operation and key (Platform §4, REQ-PLT-004). Must be called inside the
 * command's transaction, whose context admits the scope's rows under RLS. Concurrent duplicates wait on an advisory
 * lock; a repeat with the same fingerprint returns the stored status and body; a different fingerprint is refused.
 * A command that throws leaves no key row, because the row is written in the same transaction.
 */
export async function idempotent<T>(
  tx: Transaction,
  request: { scope: IdempotencyScope; operation: string; key: string; input: unknown },
  command: () => Promise<IdempotentResult<T>>,
): Promise<IdempotentResult<T>> {
  const { scope, operation, key } = request;
  const fingerprint = createHash("sha256").update(canonical(request.input)).digest("hex");
  const lockKey = `idempotency:${scope.kind}:${scope.id}:${operation}:${key}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
  const [stored] = await tx
    .select({
      fingerprint: idempotencyKeys.fingerprint,
      status: idempotencyKeys.responseStatus,
      body: idempotencyKeys.responseBody,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.scopeKind, scope.kind),
        eq(idempotencyKeys.scopeId, scope.id),
        eq(idempotencyKeys.operation, operation),
        eq(idempotencyKeys.key, key),
      ),
    );
  if (stored) {
    if (stored.fingerprint !== fingerprint) {
      throw apiError(409, "IDEMPOTENCY_CONFLICT", "This request key was already used with different details.");
    }
    return { status: stored.status, body: stored.body as T };
  }
  const result = await command();
  await tx.insert(idempotencyKeys).values({
    workspaceId: scope.kind === "MEMBERSHIP" ? scope.workspaceId : null,
    scopeKind: scope.kind,
    scopeId: scope.id,
    operation,
    key,
    fingerprint,
    responseStatus: result.status,
    responseBody: result.body,
  });
  return result;
}
