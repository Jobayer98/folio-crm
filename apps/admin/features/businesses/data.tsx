"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleCheck, CircleX, Hourglass, Lock, Trash2, TriangleAlert } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { bytes, number } from "../../lib/format";

export type Business = Schema["OperatorBusinessSummary"];
export type BusinessDetail = Schema["OperatorBusiness"];
export type Usage = Schema["OperatorBusinessUsageItem"];

export const statuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  SUSPENDED: { label: "Suspended", tone: "danger", icon: Ban },
  ERASING: { label: "Being erased", tone: "neutral", icon: Trash2 },
} as const;
export const subscriptions = {
  TRIALING: { label: "Trial", tone: "info", icon: Hourglass },
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  PAST_DUE: { label: "Past due", tone: "warning", icon: TriangleAlert },
  CANCELING: { label: "Canceled", tone: "neutral", icon: CircleX },
  LOCKED: { label: "Read-only", tone: "danger", icon: Lock },
} as const;
export const categories: Record<NonNullable<BusinessDetail["suspension"]>["category"], string> = {
  TERMS_VIOLATION: "Terms of service violation",
  PAYMENT_ABUSE: "Payment abuse",
  SECURITY_INCIDENT: "Security incident",
  OWNER_REQUEST: "Owner request",
  OTHER: "Other",
};
export const roles: Record<Schema["OperatorBusinessMember"]["role"], string> = { OWNER: "Owner", ADMIN: "Admin", MANAGER: "Manager", REP: "Rep", CUSTOM: "Custom role" };

export function StatusBadge({ status }: { status: Business["status"] }) {
  const { label, tone, icon } = statuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
/** Apart from the status of the business: neither changes the other. */
export function SubscriptionBadge({ state }: { state: Business["subscription"] }) {
  if (!state) return <span className="muted">None</span>;
  const { label, tone, icon } = subscriptions[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

/** What a plan limits, as far as people can use it already. */
export const usageLabels: Partial<Record<Usage["key"], string>> = {
  seats: "Members",
  storage_bytes: "Storage",
  automation_rules: "Active automation rules",
  api_keys: "API keys",
  campaign_emails_month: "Campaign emails this month",
  whatsapp_conversations_month: "WhatsApp conversations this month",
  ai_credits_month: "AI credits this month",
  automation_runs_hour: "Automation runs an hour",
  automation_history_days: "Automation history in days",
};
export const usageText = (key: Usage["key"], value: number) => (key === "storage_bytes" ? bytes(value) : number(value));

export const useSummary = () => useQuery({ queryKey: ["businesses-summary"], queryFn: ({ signal }) => api<Schema["OperatorBusinessCountsResponse"]>("GET", "businesses-summary", { signal }) });

/** Brings everything about businesses up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "business", "businesses-summary", "recent-actions"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
