import { membersWithPermission } from "../tenancy/public.js";
import { outbox, type Transaction } from "../platform/public.js";

/** What Owners are told by email (BR-BIL-010). */
export type BillingNotice = "TRIAL_ENDING" | "PAYMENT_FAILED" | "LOCK_SOON";

export const billingNoticeDue = { type: "billing.notice-due", version: 1 } as const;

/** How many days ahead the end of a trial, and any lock, is announced (BR-BIL-010). */
export const TRIAL_NOTICE_DAYS = 7;
export const LOCK_NOTICE_DAYS = 3;

/** Asks for one email to each Owner in the caller's unit of work, so that one failed address repeats nobody else's. */
export async function tellOwners(tx: Transaction, workspaceId: string, notice: BillingNotice): Promise<void> {
  for (const membershipId of await membersWithPermission(tx, workspaceId, "billing.manage")) {
    await outbox.add(tx, { ...billingNoticeDue, payload: { notice, membershipId }, actorMembershipId: null });
  }
}
