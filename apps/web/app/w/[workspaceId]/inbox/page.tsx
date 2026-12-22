import type { Metadata } from "next";
import { Inbox } from "../../../../features/communication/public";

export const metadata: Metadata = { title: "Inbox · Folio CRM" };

export default function InboxPage() {
  return <Inbox />;
}
