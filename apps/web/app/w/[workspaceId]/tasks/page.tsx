import type { Metadata } from "next";
import { MyTasks } from "../../../../features/engagement/public";

export const metadata: Metadata = { title: "My tasks · Folio CRM" };

export default function TasksPage() {
  return <MyTasks />;
}
