import type { SubscriptionState } from "@folio/database/schema/billing";

/** What can happen to a subscription (BR-BIL-003). */
export type SubscriptionChange =
  | { type: "PAID"; periodEndsAt: Date }
  | { type: "PAYMENT_FAILED" }
  | { type: "CANCELED"; periodEndsAt: Date }
  | { type: "CANCELLATION_UNDONE" }
  /** Nothing is charged and nothing can be changed until it is resumed. */
  | { type: "PAUSED" }
  /** It was ended before its time. */
  | { type: "ENDED" }
  /** The trial, the grace period or the last paid period is over. */
  | { type: "TIME_OVER" };

const transitions: Record<SubscriptionChange["type"], Partial<Record<SubscriptionState, SubscriptionState>>> = {
  // A payment while a cancellation waits for the period's end does not undo it.
  PAID: { TRIALING: "ACTIVE", PAST_DUE: "ACTIVE", PAUSED: "ACTIVE", LOCKED: "ACTIVE" },
  PAYMENT_FAILED: { ACTIVE: "PAST_DUE", PAUSED: "PAST_DUE" },
  CANCELED: { ACTIVE: "CANCELING" },
  CANCELLATION_UNDONE: { CANCELING: "ACTIVE" },
  PAUSED: { TRIALING: "PAUSED", ACTIVE: "PAUSED", PAST_DUE: "PAUSED", CANCELING: "PAUSED", LOCKED: "PAUSED" },
  ENDED: { TRIALING: "LOCKED", ACTIVE: "LOCKED", PAST_DUE: "LOCKED", CANCELING: "LOCKED", PAUSED: "LOCKED" },
  TIME_OVER: { TRIALING: "LOCKED", PAST_DUE: "LOCKED", CANCELING: "LOCKED" },
};

/** The state after the change, or null when the change does not apply to the state. */
export const nextState = (state: SubscriptionState, change: SubscriptionChange["type"]): SubscriptionState | null => transitions[change][state] ?? null;

/** The subscription as the payment provider has it now. */
export type ProviderStanding =
  | { standing: "PAID"; periodEndsAt: Date; cancelsAt: Date | null }
  /** The latest payment failed; the provider still tries. */
  | { standing: "UNPAID"; periodEndsAt: Date; cancelsAt: Date | null }
  | { standing: "PAUSED" }
  | { standing: "ENDED"; endedAt: Date };

/**
 * What has to happen to a subscription in `state` so that it matches the provider's (BR-BIL-007). It depends on what is
 * true now and not on what was reported, so reports may be lost, repeated or late. A state whose time is over counts as
 * LOCKED.
 */
export function changesTo(state: SubscriptionState, found: ProviderStanding): SubscriptionChange[] {
  if (found.standing === "PAUSED") return state === "PAUSED" ? [] : [{ type: "PAUSED" }];
  if (found.standing === "ENDED") {
    if (state === "PAUSED") return [{ type: "ENDED" }];
    return state === "ACTIVE" || state === "CANCELING" ? [{ type: "CANCELED", periodEndsAt: found.endedAt }, { type: "TIME_OVER" }] : [];
  }
  const paid: SubscriptionChange = { type: "PAID", periodEndsAt: found.periodEndsAt };
  const undone: SubscriptionChange[] = state === "CANCELING" && !found.cancelsAt ? [{ type: "CANCELLATION_UNDONE" }] : [];
  // A provider that failed to collect a later payment has collected the first one.
  if (found.standing === "UNPAID") return [...(state === "TRIALING" ? [paid] : undone), { type: "PAYMENT_FAILED" }];
  if (!found.cancelsAt) return [...undone, paid];
  return [...(state === "CANCELING" ? [] : [paid]), { type: "CANCELED", periodEndsAt: found.cancelsAt }];
}

/** The calendar month in UTC that a use counts in (BR-BIL-006). */
export const meterPeriod = (at: Date): string => at.toISOString().slice(0, 7);
