import type { Schema } from "../lib/api";
import { Badge, type Tone } from "./ui";

type State = Schema["OperatorBusinessConnection"]["status"];
export const connectionStates: Record<State, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "success" },
  ERROR: { label: "Failing", tone: "danger" },
  NEEDS_REAUTH: { label: "Needs sign-in", tone: "warning" },
  SUSPENDED: { label: "Paused", tone: "neutral" },
  REVOKED: { label: "Disconnected", tone: "neutral" },
};
export const ConnectionBadge = ({ status }: { status: State }) => <Badge tone={connectionStates[status].tone}>{connectionStates[status].label}</Badge>;
export const scopeName = (scope: Schema["OperatorBusinessConnection"]["scope"]) => (scope === "PERSONAL" ? "One member's own" : "Whole workspace");
