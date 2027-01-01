import { Badge } from "../../components/ui/badge";
import type { TicketPriority } from "./api";
import { ticketPriority } from "./labels";

export function TicketPriorityBadge({ priority }: { priority: TicketPriority }) {
  return <Badge tone={ticketPriority[priority].tone}>{ticketPriority[priority].label}</Badge>;
}
