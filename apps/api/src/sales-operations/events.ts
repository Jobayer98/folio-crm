import type { QuoteStatus } from "@folio/contracts/sales-operations";
import { outbox, type Transaction } from "../platform/public.js";

/** EVT-sales-operations.quote-status-changed.v1: a quote was sent, answered, expired or replaced by a later version. */
export const quoteStatusChangedEvent = { type: "sales-operations.quote-status-changed", version: 1 } as const;
export interface QuoteStatusChangedPayloadV1 {
  quoteId: string;
  dealId: string;
  /** Whose deal it was at that moment; null when nobody's. */
  dealOwnerMembershipId: string | null;
  from: QuoteStatus;
  to: QuoteStatus;
}

export async function quoteStatusChanged(tx: Transaction, payload: QuoteStatusChangedPayloadV1, actorMembershipId: string | null) {
  await outbox.add(tx, { ...quoteStatusChangedEvent, payload: { ...payload }, actorMembershipId });
}
