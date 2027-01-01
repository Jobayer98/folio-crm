import { outbox, type EventActor, type Transaction } from "../platform/public.js";

/** An invited customer is due an email about a meeting. `sequence` tells a newer email from an older one. */
export const customerMailEvent = { type: "calendar.customer-mail-requested", version: 1 } as const;
/**
 * `BOOKED`: a visitor booked or moved a time themselves; `WITHDRAWN`: they canceled it. The others are what a member
 * did.
 */
export const customerMailKinds = ["INVITED", "CHANGED", "CANCELED", "BOOKED", "WITHDRAWN"] as const;
export type CustomerMailKind = (typeof customerMailKinds)[number];

/** Asks for the email in the caller's transaction. The event carries no address. No member acts when a visitor does. */
export const requestCustomerMail = (tx: Transaction, mail: { meetingId: string; kind: CustomerMailKind; sequence: number }, actorMembershipId: string | null) =>
  outbox.add(tx, { ...customerMailEvent, payload: { ...mail }, actorMembershipId });

/** A visitor booked a time. The record is the contact or lead the meeting is about, null without one. */
export const meetingBookedEvent = { type: "calendar.meeting-booked", version: 1 } as const;
export interface MeetingBookedPayloadV1 {
  meetingId: string;
  bookingPageId: string;
  targetType: string | null;
  targetId: string | null;
}
export const meetingBooked = (tx: Transaction, payload: MeetingBookedPayloadV1, actor: EventActor) => outbox.add(tx, { ...meetingBookedEvent, payload: { ...payload }, ...actor });
