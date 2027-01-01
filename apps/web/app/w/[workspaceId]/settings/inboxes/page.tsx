import type { Metadata } from "next";
import { InboxesSettings } from "../../../../../features/communication/public";

export const metadata: Metadata = { title: "Inboxes" };

export default function InboxesPage() {
  return <InboxesSettings />;
}
