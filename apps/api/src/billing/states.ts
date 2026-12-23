import type { SubscriptionState } from "@folio/database/schema/billing";

/** What can happen to a subscription (BR-BIL-003). */
export type SubscriptionChange =
  | { type: "PAID"; periodEndsAt: Date }
  | { type: "PAYMENT_FAILED" }
  | { type: "CANCELED"; periodEndsAt: Date }
  | { type: "CANCELLATION_UNDONE" }
  /** The trial, the grace period or the last paid period is over. */
  | { type: "TIME_OVER" };

const transitions: Record<SubscriptionChange["type"], Partial<Record<SubscriptionState, SubscriptionState>>> = {
  // A payment while a cancellation waits for the period's end does not undo it.
  PAID: { TRIALING: "ACTIVE", PAST_DUE: "ACTIVE", LOCKED: "ACTIVE" },
  PAYMENT_FAILED: { ACTIVE: "PAST_DUE" },
  CANCELED: { ACTIVE: "CANCELING" },
  CANCELLATION_UNDONE: { CANCELING: "ACTIVE" },
  TIME_OVER: { TRIALING: "LOCKED", PAST_DUE: "LOCKED", CANCELING: "LOCKED" },
};

/** The state after the change, or null when the change does not apply to the state. */
export const nextState = (state: SubscriptionState, change: SubscriptionChange["type"]): SubscriptionState | null => transitions[change][state] ?? null;

/** The calendar month in UTC that a use counts in (BR-BIL-006). */
export const meterPeriod = (at: Date): string => at.toISOString().slice(0, 7);
