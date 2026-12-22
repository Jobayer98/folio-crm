/** What a delivery says, without any provider's shapes (BR-INT-012). */
export interface NormalizedNotice {
  /** `mailbox-changed` says only that a mailbox has something new: its messages are read from the provider. */
  kind: "submission" | "mailbox-changed";
  /** The connection for a custom webhook; the provider's account otherwise. */
  externalAccountId: string;
  externalChildId?: string;
  /** Unique per connection: the sender's delivery ID, or the body's SHA-256. */
  externalObjectId: string;
  occurredAt: string;
  /** The submitted JSON object, as sent. */
  payload?: Record<string, unknown>;
}
