import { ArrowDown, ArrowUp, CircleCheck, CircleDot, CirclePause, Clock, Flame, Lock, Minus } from "lucide-react";
import type { Schema } from "../lib/api";
import { Badge } from "./ui";

type Ticket = Schema["OperatorTicketSummary"];

/** The words for a support ticket, wherever one is named. */
export const ticketStatuses = {
  OPEN: { label: "Open", tone: "info", icon: CircleDot },
  PENDING: { label: "Waiting on customer", tone: "warning", icon: Clock },
  ON_HOLD: { label: "On hold", tone: "neutral", icon: CirclePause },
  SOLVED: { label: "Solved", tone: "success", icon: CircleCheck },
  CLOSED: { label: "Closed", tone: "neutral", icon: Lock },
} as const;
export const ticketPriorities = {
  LOW: { label: "Low", tone: "neutral", icon: ArrowDown },
  NORMAL: { label: "Normal", tone: "neutral", icon: Minus },
  HIGH: { label: "High", tone: "warning", icon: ArrowUp },
  URGENT: { label: "Urgent", tone: "danger", icon: Flame },
} as const;
export const ticketCategories: Record<Ticket["category"], string> = { PROBLEM: "Problem", HOW_TO: "How to", BILLING: "Billing", ACCOUNT: "Account and sign-in", OTHER: "Other" };

export function TicketStatusBadge({ status }: Pick<Ticket, "status">) {
  const { label, tone, icon } = ticketStatuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
export function TicketPriorityBadge({ priority }: Pick<Ticket, "priority">) {
  const { label, tone, icon } = ticketPriorities[priority];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
