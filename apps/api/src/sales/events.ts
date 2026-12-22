import { outbox, type EventActor, type Transaction } from "../platform/public.js";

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

/** EVT-sales.deal-created.v1. */
export const dealCreatedEvent = { type: "sales.deal-created", version: 1 } as const;
export interface DealCreatedPayloadV1 {
  dealId: string;
  pipelineId: string;
  stageId: string;
  ownerMembershipId: string | null;
}
export async function dealCreated(tx: Transaction, payload: DealCreatedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...dealCreatedEvent, payload: { ...payload }, ...actor });
}

/** EVT-sales.deal-stage-changed.v1: a deal went to another stage, whether open, won, lost or reopened. */
export const dealStageChangedEvent = { type: "sales.deal-stage-changed", version: 1 } as const;
/** EVT-sales.deal-lost.v1: a deal was closed as lost; its stage change is an event of its own. */
export const dealLostEvent = { type: "sales.deal-lost", version: 1 } as const;
export interface DealStagePayloadV1 {
  dealId: string;
  pipelineId: string;
  fromStageId: string;
  toStageId: string;
}
export async function dealStageChanged(tx: Transaction, payload: DealStagePayloadV1, lost: boolean, actor: EventActor) {
  await outbox.add(tx, { ...dealStageChangedEvent, payload: { ...payload }, ...actor });
  if (lost) await outbox.add(tx, { ...dealLostEvent, payload: { ...payload }, ...actor });
}
