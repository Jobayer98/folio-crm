import type { AccessHours, AccessScope, AccessState } from "@folio/contracts/support";

const HOUR_MS = 3_600_000;

/** A request as it is stored. That its time is over is read from the clock, never written. */
export interface StoredAccess {
  state: Exclude<AccessState, "EXPIRED">;
  /** Until when an Owner can answer; once approved, until when it is open. */
  expiresAt: Date;
}
const waits = ({ state }: StoredAccess) => state === "PENDING_APPROVAL" || state === "ACTIVE";

/** The end itself is outside: at `expiresAt` nothing opens any more. */
export const stateAt = (request: StoredAccess, now: Date): AccessState => (waits(request) && now >= request.expiresAt ? "EXPIRED" : request.state);

/** When it ended or will: by a member, by Folio, by a refusal, or by the clock. */
export const endOf = ({ state, expiresAt, decidedAt, endedAt }: StoredAccess & { decidedAt: Date | null; endedAt: Date | null }): Date => endedAt ?? (state === "DENIED" && decidedAt ? decidedAt : expiresAt);

export type AccessStep = "approve" | "deny" | "withdraw" | "end";
export type AccessRefusal = "ACCESS_NOT_PENDING" | "ACCESS_NOT_ACTIVE";
/**
 * Why a step does not fit; null when it does. A request is answered or withdrawn once, and only open access can end, so
 * of two steps at the same moment the second one finds the first (BR-OPS-040).
 */
export function refusalOf(step: AccessStep, request: StoredAccess, now: Date): AccessRefusal | null {
  const state = stateAt(request, now);
  if (step === "end") return state === "ACTIVE" ? null : "ACCESS_NOT_ACTIVE";
  return state === "PENDING_APPROVAL" ? null : "ACCESS_NOT_PENDING";
}

/** The time that was asked for runs from the approval, not from the request. */
export const openUntil = (approvedAt: Date, hours: AccessHours): Date => new Date(approvedAt.getTime() + hours * HOUR_MS);

export type ViewRefusal = "ACCESS_NOT_YOURS" | "ACCESS_NOT_OPEN" | "SCOPE_NOT_APPROVED";
/** Why a scope does not open; null when it does: only for whoever asked, while it is approved, and only what was named. */
export function viewRefusal(request: StoredAccess & { operatorId: string; scopes: readonly AccessScope[] }, view: { operatorId: string; scope: AccessScope }, now: Date): ViewRefusal | null {
  if (request.operatorId !== view.operatorId) return "ACCESS_NOT_YOURS";
  if (stateAt(request, now) !== "ACTIVE") return "ACCESS_NOT_OPEN";
  return request.scopes.includes(view.scope) ? null : "SCOPE_NOT_APPROVED";
}

/** What the operator who asked is told once, for each decision. The state is part of it, so a later one is another notice. */
export const decisionSubject = (requestId: string, decision: "ACTIVE" | "DENIED") => `${requestId} ${decision}`;
export function decisionOf(subject: string): { requestId: string; decision: "ACTIVE" | "DENIED" } | null {
  const [requestId, decision, more] = subject.split(" ");
  return requestId && more === undefined && (decision === "ACTIVE" || decision === "DENIED") ? { requestId, decision } : null;
}
