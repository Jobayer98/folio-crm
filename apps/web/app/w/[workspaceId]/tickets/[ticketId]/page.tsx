import type { Metadata } from "next";
import { TicketConversation } from "../../../../../features/communication/public";
import { TicketDetail } from "../../../../../features/tickets/public";

export const metadata: Metadata = { title: "Ticket" };

export default function TicketPage() {
  return <TicketDetail conversation={<TicketConversation />} />;
}
