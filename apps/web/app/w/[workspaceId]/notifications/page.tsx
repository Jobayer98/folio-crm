import type { Metadata } from "next";
import { NotificationsPage } from "../../../../features/notifications/public";

export const metadata: Metadata = { title: "Notifications" };

export default function Notifications() {
  return <NotificationsPage />;
}
