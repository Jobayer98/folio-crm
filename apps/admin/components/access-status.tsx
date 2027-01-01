import { Ban, CircleCheck, CircleSlash, Clock, Hourglass } from "lucide-react";
import { accessScopeText } from "@folio/contracts/support";
import type { Schema } from "../lib/api";
import { Badge } from "./ui";

type Request = Schema["OperatorAccessRequestSummary"];

/** The words for a request for access, wherever one is named. */
export const accessStates = {
  PENDING_APPROVAL: { label: "Waiting for Owner", tone: "warning", icon: Hourglass },
  ACTIVE: { label: "Open now", tone: "success", icon: CircleCheck },
  DENIED: { label: "Denied", tone: "danger", icon: Ban },
  REVOKED: { label: "Ended early", tone: "neutral", icon: CircleSlash },
  EXPIRED: { label: "Time over", tone: "neutral", icon: Clock },
} as const;

export function AccessStateBadge({ state }: Pick<Request, "state">) {
  const { label, tone, icon } = accessStates[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
export const scopeNames = (scopes: Request["scopes"]) => scopes.map((scope) => accessScopeText[scope].name).join(", ");
