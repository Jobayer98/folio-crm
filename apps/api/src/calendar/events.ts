import { outbox, type Transaction } from "../platform/public.js";

/** An invited customer is due an email about a meeting. `sequence` tells a newer email from an older one. */
export const customerMailEvent = { type: "calendar.customer-mail-requested", version: 1 } as const;
export const customerMailKinds = ["INVITED", "CHANGED", "CANCELED"] as const;
export type CustomerMailKind = (typeof customerMailKinds)[number];

/** Asks for the email in the caller's transaction. The event carries no address. */
export const requestCustomerMail = (tx: Transaction, mail: { meetingId: string; kind: CustomerMailKind; sequence: number }, actorMembershipId: string) =>
  outbox.add(tx, { ...customerMailEvent, payload: { ...mail }, actorMembershipId });
