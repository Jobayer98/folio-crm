"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CirclePause, CircleX, Hourglass, TriangleAlert } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { date } from "../../lib/format";

export type Subscription = Schema["OperatorSubscriptionSummary"];
export type SubscriptionDetail = Schema["OperatorSubscription"];
export type SubscriptionEvent = Schema["OperatorSubscriptionEvent"];

/** What the billing agreement is, apart from whether the business is active. */
export const statuses = {
  TRIALING: { label: "Trial", tone: "info", icon: Hourglass },
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  PAST_DUE: { label: "Past due", tone: "warning", icon: TriangleAlert },
  PAUSED: { label: "Paused", tone: "neutral", icon: CirclePause },
  CANCELED: { label: "Canceled", tone: "neutral", icon: CircleX },
  EXPIRED: { label: "Trial expired", tone: "neutral", icon: Hourglass },
} as const;
export const categories: Record<NonNullable<SubscriptionEvent["category"]>, string> = {
  CUSTOMER_REQUEST: "Customer request",
  NON_PAYMENT: "Non-payment",
  OTHER_PRODUCT: "Moving to another product",
  OTHER: "Other",
};
const nextKinds: Record<NonNullable<Subscription["nextKind"]>, string> = {
  TRIAL_ENDS: "Trial ends",
  RENEWS: "Renews",
  ENDS: "Ends",
  READ_ONLY: "Read-only from",
  PAUSED: "Paused",
  CANCELED: "Ended",
  EXPIRED: "Expired",
};
export const nextText = ({ nextKind, nextAt }: Pick<Subscription, "nextKind" | "nextAt">) => (nextKind && nextAt ? `${nextKinds[nextKind]} ${date(nextAt)}` : null);

export function SubscriptionStatus({ subscription: { status, ending, pending } }: { subscription: Pick<Subscription, "status" | "ending" | "pending"> }) {
  const { label, tone, icon } = statuses[status];
  return (
    <span className="row-wrap">
      <Badge tone={tone} icon={icon}>
        {label}
      </Badge>
      {ending && <Badge tone="warning">Ending</Badge>}
      {pending && (
        <Badge tone="warning" icon={Hourglass}>
          Waiting for Stripe
        </Badge>
      )}
    </span>
  );
}

export const planText = ({ planName, planVersion }: Pick<Subscription, "planName" | "planVersion">) => `${planName} v${planVersion}`;
export const periodOf = (interval: Subscription["interval"]) => (interval === "YEAR" ? "year" : "month");
export const billedText = (interval: Subscription["interval"]) => (interval === "YEAR" ? "yearly" : "monthly");

export const useSummary = (enabled = true) =>
  useQuery({ queryKey: ["subscriptions-summary"], queryFn: ({ signal }) => api<Schema["OperatorSubscriptionCountsResponse"]>("GET", "subscriptions-summary", { signal }), select: ({ data }) => data, enabled });

const SETTLING_MS = 5_000;
/** While Stripe has not confirmed a change, the page asks again by itself. */
export const useSubscription = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ["subscription", id],
    queryFn: ({ signal }) => api<Schema["OperatorSubscriptionResponse"]>("GET", `subscriptions/${encodeURIComponent(id)}`, { signal }),
    select: ({ data }) => data,
    enabled,
    refetchInterval: ({ state }) => (state.data?.data.pending ? SETTLING_MS : false),
  });

/** Brings everything that shows a subscription up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(
    () =>
      Promise.all(
        ["table", "subscription", "subscriptions-summary", "business", "businesses-summary", "business-invoices", "invoice", "billing-revenue", "overview", "recent-actions"].map((name) => client.invalidateQueries({ queryKey: [name] })),
      ),
    [client],
  );
}
