import type { Metadata } from "next";
import { TicketDetail } from "../../../../../features/tickets/public";

export const metadata: Metadata = { title: "Ticket · Folio CRM" };

export default function TicketPage() {
  return <TicketDetail />;
}
