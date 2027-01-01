import type { Metadata } from "next";
import { MyMailbox } from "../../../../features/communication/public";

export const metadata: Metadata = { title: "My mailbox" };

export default function MailboxPage() {
  return <MyMailbox />;
}
