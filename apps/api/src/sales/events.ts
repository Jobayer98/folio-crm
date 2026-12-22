import { outbox, type Transaction } from "../platform/public.js";

/** EVT-sales.deal-assigned.v1: a deal got an owner other than the one it had. */
export const dealAssignedEvent = { type: "sales.deal-assigned", version: 1 } as const;
export interface DealAssignedPayloadV1 {
  dealId: string;
  fromMembershipId: string | null;
  toMembershipId: string;
  /** The bulk reassignment that moved it, so its notifications collapse (BR-NTF-002). */
  jobId: string | null;
}

/** Adds the event in the caller's unit of work; nothing when the deal has no owner now or kept its owner. */
export async function dealAssigned(tx: Transaction, input: { dealId: string; from: string | null; to: string | null; jobId?: string | null; actorMembershipId: string | null }) {
  if (!input.to || input.to === input.from) return;
  const payload: DealAssignedPayloadV1 = { dealId: input.dealId, fromMembershipId: input.from, toMembershipId: input.to, jobId: input.jobId ?? null };
  await outbox.add(tx, { ...dealAssignedEvent, payload: { ...payload }, actorMembershipId: input.actorMembershipId });
}
