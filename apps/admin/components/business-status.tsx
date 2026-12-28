import { Ban, CircleCheck, CirclePause, CircleX, Hourglass, Lock, Trash2, TriangleAlert } from "lucide-react";
import type { Schema } from "../lib/api";
import { Badge } from "./ui";

/** The state of a business and of its subscription, wherever a business is named. */
export const businessStatuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  SUSPENDED: { label: "Suspended", tone: "danger", icon: Ban },
  ERASING: { label: "Being erased", tone: "neutral", icon: Trash2 },
} as const;
export const subscriptionStates = {
  TRIALING: { label: "Trial", tone: "info", icon: Hourglass },
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  PAST_DUE: { label: "Past due", tone: "warning", icon: TriangleAlert },
  CANCELING: { label: "Canceled", tone: "neutral", icon: CircleX },
  PAUSED: { label: "Paused", tone: "neutral", icon: CirclePause },
  LOCKED: { label: "Read-only", tone: "danger", icon: Lock },
} as const;

export function BusinessStatusBadge({ status }: { status: Schema["OperatorBusinessSummary"]["status"] }) {
  const { label, tone, icon } = businessStatuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
/** Apart from the status of the business: neither changes the other. */
export function SubscriptionBadge({ state }: { state: Schema["OperatorBusinessSummary"]["subscription"] }) {
  if (!state) return <span className="muted">None</span>;
  const { label, tone, icon } = subscriptionStates[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
