import { membersWithPermission } from "../tenancy/public.js";
import { outbox, type Transaction } from "../platform/public.js";

/** What Owners are told by email (BR-BIL-010, BR-BIL-015). */
export type BillingNotice = "TRIAL_ENDING" | "PAYMENT_FAILED" | "LOCK_SOON" | "MODULES_LOST";

export const billingNoticeDue = { type: "billing.notice-due", version: 1 } as const;

export const invoiceCopyDue = { type: "billing.invoice-copy-due", version: 1 } as const;

/** How many days ahead the end of a trial, and any lock, is announced (BR-BIL-010). */
export const TRIAL_NOTICE_DAYS = 7;
export const LOCK_NOTICE_DAYS = 3;

/** Asks for one email to each Owner in the caller's unit of work, so that one failed address repeats nobody else's. */
export async function tellOwners(tx: Transaction, workspaceId: string, notice: BillingNotice): Promise<void> {
  for (const membershipId of await membersWithPermission(tx, workspaceId, "billing.manage")) {
    await outbox.add(tx, { ...billingNoticeDue, payload: { notice, membershipId }, actorMembershipId: null });
  }
}

/** Asks for one email about an invoice to each Owner. Returns how many. */
export async function sendInvoiceCopy(tx: Transaction, workspaceId: string, invoiceId: string): Promise<number> {
  const owners = await membersWithPermission(tx, workspaceId, "billing.manage");
  for (const membershipId of owners) await outbox.add(tx, { ...invoiceCopyDue, payload: { invoiceId, membershipId }, actorMembershipId: null });
  return owners.length;
}
