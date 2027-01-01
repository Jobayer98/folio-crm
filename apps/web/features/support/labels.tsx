import { Check } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { ApiFailure, failureMessage } from "../tenancy/public";
import type { SupportRequestSummary } from "./api";

export const topics = [
  { value: "PROBLEM", label: "Something isn’t working" },
  { value: "HOW_TO", label: "How do I…" },
  { value: "BILLING", label: "Billing" },
  { value: "ACCOUNT", label: "Account and sign-in" },
  { value: "OTHER", label: "Other" },
] as const;

export function StateBadge({ state }: Pick<SupportRequestSummary, "state">) {
  if (state === "ANSWERED") return <Badge tone="accent">Answered</Badge>;
  if (state === "WAITING") return <Badge>With Folio</Badge>;
  return (
    <Badge tone="success">
      <Check aria-hidden="true" />
      Solved
    </Badge>
  );
}
export const sentFailure = (error: unknown) => (error instanceof ApiFailure && error.status === 429 ? "You have written a lot in the last hour. Try again later; what you typed stays here." : failureMessage(error));
export const pageTitle = "Support";
export const pageDescription = "Your workspace’s questions to Folio. Members see their own; Owners and Admins see all.";
export const accessTitle = "Support access";
export const accessDescription = "Folio’s support can look at your workspace only when an Owner allows it.";
