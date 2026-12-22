import type { ActorContext } from "./pipeline.js";
import { defineKind, type Transaction } from "../platform/public.js";

export type ReassignEntity = "LEAD" | "CONTACT" | "COMPANY" | "DEAL" | "TASK";
/** The order a job moves entities in: records before tasks, so a task's new assignee can already see its record. */
export const reassignOrder: readonly ReassignEntity[] = ["LEAD", "CONTACT", "COMPANY", "DEAL", "TASK"];
/** Records per unit of work (BR-TEN-032). */
export const REASSIGN_BATCH = 200;

/** What one batch did: records moved, records skipped because they changed meanwhile, and where the next batch starts. */
export interface ReassignBatch {
  moved: number;
  skipped: number;
  /** The last record looked at, or null when nothing is left. */
  next: string | null;
}

/**
 * The B2 `reassign` kind (Tenancy W1 contracts). Leads, Customers, Sales and Engagement register one per entity, so
 * Tenancy never writes their tables. Each moves records through its own assign rule and audits each as
 * `*.reassigned` with the job ID (BR-TEN-033).
 */
export interface ReassignParticipant {
  entity: ReassignEntity;
  /** Whether `actor`'s role may move this entity's records at all. */
  allowed(actor: ActorContext): boolean;
  /** Records `from` holds that a job would move now, for the preview. */
  count(tx: Transaction, actor: ActorContext, from: string, options: { openOnly: boolean }): Promise<number>;
  /**
   * Moves up to `limit` of `from`'s records after `cursor` to `to`, in id order, in the caller's unit of work. A record
   * changed by someone else since it was read is skipped, never overwritten (optimistic version).
   */
  reassign(
    tx: Transaction,
    actor: ActorContext,
    move: { from: string; to: string; openOnly: boolean; jobId: string },
    cursor: string | null,
    limit: number,
  ): Promise<ReassignBatch>;
}
export const ReassignParticipants = defineKind<ReassignParticipant>("reassign", { owner: "tenancy" });
