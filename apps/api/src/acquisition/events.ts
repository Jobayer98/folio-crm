import { outbox, type EventActor, type Transaction } from "../platform/public.js";

/** EVT-acquisition.lead-captured.v1: a submission of a capture source or form became a lead. */
export const leadCapturedEvent = { type: "acquisition.lead-captured", version: 1 } as const;
export interface LeadCapturedPayloadV1 {
  submissionId: string;
  leadId: string;
  sourceId: string;
}

export async function leadCaptured(tx: Transaction, payload: LeadCapturedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...leadCapturedEvent, payload: { ...payload }, ...actor });
}
