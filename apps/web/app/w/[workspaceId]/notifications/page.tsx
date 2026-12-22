import type { Metadata } from "next";
import { NotificationsPage } from "../../../../features/notifications/public";

export const metadata: Metadata = { title: "Notifications · Folio CRM" };

export default function Notifications() {
  return <NotificationsPage />;
}
