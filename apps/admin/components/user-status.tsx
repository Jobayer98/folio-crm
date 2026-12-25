import { Ban, CircleCheck, Lock, MailQuestion } from "lucide-react";
import type { Schema } from "../lib/api";
import { Badge } from "./ui";

/** The state of a user's account, wherever a user is named. */
export const userStatuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  PENDING: { label: "Pending", tone: "info", icon: MailQuestion },
  LOCKED: { label: "Locked", tone: "warning", icon: Lock },
  DISABLED: { label: "Disabled", tone: "danger", icon: Ban },
} as const;

export function UserStatusBadge({ status }: { status: Schema["OperatorUserSummary"]["status"] }) {
  const { label, tone, icon } = userStatuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
