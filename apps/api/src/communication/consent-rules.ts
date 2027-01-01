import type { ConsentStatus } from "@folio/contracts/communication";

/** A consent as it is kept; a channel nobody recorded has none and counts as UNKNOWN at version 0. */
export interface KeptConsent {
  status: ConsentStatus;
  version: number;
}

/**
 * What a wanted state does to a kept one (BR-COM-022). Without `expectedVersion` the change is not a member's and always
 * applies. A member's is refused when the consent changed since they saw it, so nobody subscribes a person again who
 * unsubscribed a moment ago; asking for the state it already has is no conflict.
 */
export function consentStep(kept: KeptConsent | null, wanted: ConsentStatus, expectedVersion?: number): "KEEP" | "CHANGE" | "CONFLICT" {
  if ((kept?.status ?? "UNKNOWN") === wanted) return "KEEP";
  return expectedVersion !== undefined && expectedVersion !== (kept?.version ?? 0) ? "CONFLICT" : "CHANGE";
}

const strictness: Record<ConsentStatus, number> = { UNKNOWN: 0, SUBSCRIBED: 1, UNSUBSCRIBED: 2 };

/**
 * Whether the state of another record of the same person replaces the one kept, when two contacts are merged or a lead
 * becomes a contact: a "no" always wins, and any answer wins over none.
 */
export const takesOver = (other: ConsentStatus, kept: ConsentStatus | undefined): boolean => strictness[other] > strictness[kept ?? "UNKNOWN"];
