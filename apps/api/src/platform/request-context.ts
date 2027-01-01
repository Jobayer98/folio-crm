import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

/** Who and what the current work is about, for logs and metrics. Never used to decide what is allowed. */
export interface RequestContext {
  /** Missing for work no request caused. */
  readonly requestId?: string | undefined;
  /** The module the work belongs to, as a metric label. */
  readonly module?: string | undefined;
  userId?: string | undefined;
  workspaceId?: string | undefined;
  membershipId?: string | undefined;
  errorCode?: string | undefined;
}

const store = new AsyncLocalStorage<RequestContext>();

const modules: Record<string, string> = {
  companies: "customers", contacts: "customers", leads: "leads", pipelines: "sales", deals: "sales", activities: "engagement",
  timeline: "engagement", tasks: "engagement", meetings: "calendar", "calendar-connections": "calendar", "booking-pages": "calendar", reports: "analytics", search: "analytics", queries: "analytics", audit: "audit", metadata: "analytics",
};
function moduleOf(path: string) {
  if (path.startsWith("/public/api/")) return "public-api";
  if (path.startsWith("/public/forms/")) return "acquisition";
  if (path.startsWith("/public/quotes/")) return "sales-operations";
  if (path.startsWith("/public/booking-pages/") || path.startsWith("/public/bookings/")) return "calendar";
  const [, , , area, , part] = path.split("/");
  if (area === "auth") return "identity";
  if (area === "health") return "health";
  if (area === "operator") return "operator";
  return (part && modules[part]) || "tenancy";
}

/**
 * Every request gets a new UUID v4, returned in `X-Request-Id` and used in error bodies, log lines and audit entries.
 * An inbound `X-Request-Id` is never adopted yet: only a trusted proxy may supply one, and the trusted-proxy list is
 * not configured before deployment.
 */
export const assignRequestId: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  res.setHeader("X-Request-Id", requestId);
  store.run({ requestId, module: moduleOf(req.path) }, next);
};

/**
 * Runs background work under the request that caused it, so what it audits and logs traces back to that request. The
 * handler's or job's name says which module it belongs to.
 */
export function runAs<T>(name: string, requestId: string | null, work: () => T): T {
  return store.run({ requestId: requestId ?? undefined, module: name.split(".")[0] }, work);
}

/** The current request's or job's context, or undefined outside both. */
export const currentContext = (): RequestContext | undefined => store.getStore();

/** Runs work that finishes later, such as the closing of a response, in a context taken earlier. */
export const inContext = (context: RequestContext | undefined, work: () => void) => (context ? store.run(context, work) : work());

/** Adds what became known about the current request, once it was verified. */
export function describeRequest(facts: Omit<Partial<RequestContext>, "requestId" | "module">) {
  const context = store.getStore();
  if (context) Object.assign(context, facts);
}

/** The current request's ID, or undefined outside a request. */
export function currentRequestId(): string | undefined {
  return store.getStore()?.requestId;
}

/** For error bodies: the request's ID, or a fresh one when there is no request. */
export function errorReference(): string {
  return currentRequestId() ?? randomUUID();
}
