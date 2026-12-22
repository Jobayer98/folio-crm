import type { Metadata } from "next";
import { InboxesSettings } from "../../../../../features/communication/public";

export const metadata: Metadata = { title: "Inboxes · Folio CRM" };

export default function InboxesPage() {
  return <InboxesSettings />;
}
