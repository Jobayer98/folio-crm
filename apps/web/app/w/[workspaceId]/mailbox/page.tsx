import type { Metadata } from "next";
import { MyMailbox } from "../../../../features/communication/public";

export const metadata: Metadata = { title: "My mailbox · Folio CRM" };

export default function MailboxPage() {
  return <MyMailbox />;
}
