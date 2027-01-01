/** What a delivery says, without any provider's shapes (BR-INT-012). */
export interface NormalizedNotice {
  /** The `-changed` kinds say only that a mailbox or calendar has something new: it is read from the provider. */
  kind: "submission" | "mailbox-changed" | "calendar-changed";
  /** The connection for a custom webhook; the provider's account otherwise. */
  externalAccountId: string;
  externalChildId?: string;
  /** Unique per connection: the sender's delivery ID, or the body's SHA-256. */
  externalObjectId: string;
  occurredAt: string;
  /** The submitted JSON object, as sent. */
  payload?: Record<string, unknown>;
}
