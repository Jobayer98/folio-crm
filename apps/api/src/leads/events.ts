import { outbox, type Transaction } from "../platform/public.js";

/** EVT-leads.lead-assigned.v1: a lead got an owner other than the one it had. */
export const leadAssignedEvent = { type: "leads.lead-assigned", version: 1 } as const;
export interface LeadAssignedPayloadV1 {
  leadId: string;
  fromMembershipId: string | null;
  toMembershipId: string;
  /** The bulk reassignment or import that moved it, so its notifications collapse (BR-NTF-002). */
  jobId: string | null;
}

/** Adds the event in the caller's unit of work; nothing when the lead has no owner now or kept its owner. */
export async function leadAssigned(
  tx: Transaction,
  input: { leadId: string; from: string | null; to: string | null; jobId?: string | null; actorMembershipId: string | null; actor?: { kind: "INTEGRATION" | "AUTOMATION"; id: string } },
) {
  if (!input.to || input.to === input.from) return;
  const payload: LeadAssignedPayloadV1 = { leadId: input.leadId, fromMembershipId: input.from, toMembershipId: input.to, jobId: input.jobId ?? null };
  await outbox.add(tx, { ...leadAssignedEvent, payload: { ...payload }, actorMembershipId: input.actorMembershipId, ...(input.actor ? { actor: input.actor } : {}) });
}
