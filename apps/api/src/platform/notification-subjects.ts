import type { Transaction } from "./database.js";
import { defineKind } from "./participants.js";

/** What a notification names, as the reader may see it now (BR-NTF-003). */
export interface DescribedSubject {
  id: string;
  title: string;
  /** The page that opens it, under `/w/{workspaceId}`. */
  href: string;
}

/**
 * The `notification-subject` kind: each owner of a notifiable record describes its records for a reader, returning
 * only those the reader may see now, so Notifications composes text without reading their tables. Defined here, not in
 * Notifications, so producers never depend on it. `reader` is the Tenancy actor of the member reading.
 */
export interface NotificationSubject<Reader = unknown> {
  type: string;
  describe(tx: Transaction, reader: Reader, ids: readonly string[]): Promise<DescribedSubject[]>;
}
export const NotificationSubjects = defineKind<NotificationSubject>("notification-subject", { owner: "notifications" });
