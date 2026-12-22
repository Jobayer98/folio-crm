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
