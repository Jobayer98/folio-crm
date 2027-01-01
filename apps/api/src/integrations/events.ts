import { outbox, type Transaction } from "../platform/public.js";

/** EVT-integrations.connection-attention.v1: a connection stopped working and needs an Owner or Admin. */
export const connectionAttentionEvent = { type: "integrations.connection-attention", version: 1 } as const;
export interface ConnectionAttentionPayloadV1 {
  connectionId: string;
  status: "ERROR" | "NEEDS_REAUTH";
}

/** Adds the event in the caller's unit of work; the system is the actor. */
export async function connectionAttention(tx: Transaction, payload: ConnectionAttentionPayloadV1) {
  await outbox.add(tx, { ...connectionAttentionEvent, payload: { ...payload }, actorMembershipId: null });
}

/** EVT-integrations.webhook-paused.v1: deliveries to a webhook kept failing, so Folio stopped them until an Owner or Admin resumes it. */
export const webhookPausedEvent = { type: "integrations.webhook-paused", version: 1 } as const;
export interface WebhookPausedPayloadV1 {
  webhookId: string;
}
export async function webhookPaused(tx: Transaction, payload: WebhookPausedPayloadV1) {
  await outbox.add(tx, { ...webhookPausedEvent, payload: { ...payload }, actorMembershipId: null });
}
