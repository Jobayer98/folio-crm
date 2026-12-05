import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

interface RequestContext {
  requestId: string;
}

const store = new AsyncLocalStorage<RequestContext>();

/**
 * Platform §3 (REQ-PLT-003). Every request gets a new UUID v4, returned in `X-Request-Id` and used in error bodies
 * and audit entries. An inbound `X-Request-Id` is never adopted yet: only a trusted proxy may supply one, and the
 * trusted-proxy list (D23) is not configured before deployment (AC-PLT-014, TM-17).
 */
export const assignRequestId: RequestHandler = (_req, res, next) => {
  const requestId = randomUUID();
  res.setHeader("X-Request-Id", requestId);
  store.run({ requestId }, next);
};

/** The current request's ID, or undefined outside a request (jobs set their own correlation in M07). */
export function currentRequestId(): string | undefined {
  return store.getStore()?.requestId;
}

/** For error bodies: the request's ID, or a fresh one when there is no request. */
export function errorReference(): string {
  return currentRequestId() ?? randomUUID();
}
