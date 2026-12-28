"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleCheck, CircleSlash, Clock, Hourglass } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { money, number, plural } from "../../lib/format";

export type Coupon = Schema["OperatorCoupon"];

export const couponStatuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  SCHEDULED: { label: "Scheduled", tone: "info", icon: Hourglass },
  EXHAUSTED: { label: "Used up", tone: "neutral", icon: CircleSlash },
  EXPIRED: { label: "Expired", tone: "neutral", icon: Clock },
  DISABLED: { label: "Disabled", tone: "danger", icon: Ban },
} as const;
export function CouponBadge({ status }: { status: Coupon["status"] }) {
  const { label, tone, icon } = couponStatuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

export const discountText = ({ percent, amountMinor, currency }: Pick<Coupon, "percent" | "amountMinor" | "currency">) => (amountMinor !== null && currency ? `${money(amountMinor, currency)} off` : `${percent}% off`);
export const durationText = ({ duration, months }: Pick<Coupon, "duration" | "months">) => (duration === "ONCE" ? "First invoice" : duration === "FOREVER" ? "Every invoice" : `Invoices of ${plural(months ?? 0, "month")}`);
export const usedText = ({ used, maxUses }: Pick<Coupon, "used" | "maxUses">) => (maxUses === null ? number(used) : `${number(used)} of ${number(maxUses)}`);
/** From the first use on, or while a checkout holds one, code and discount are fixed. */
export const isLocked = ({ used, pending }: Pick<Coupon, "used" | "pending">) => used + pending > 0;

export const useSummary = (enabled = true) => useQuery({ queryKey: ["coupons-summary"], queryFn: ({ signal }) => api<Schema["OperatorCouponCountsResponse"]>("GET", "coupons-summary", { signal }), enabled });
export const useCoupon = (id: string, enabled = true) =>
  useQuery({ queryKey: ["coupon", id], queryFn: ({ signal }) => api<Schema["OperatorCouponResponse"]>("GET", `coupons/${encodeURIComponent(id)}`, { signal }), select: ({ data }) => data, enabled });

/** Brings everything about coupons up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "coupon", "coupons-summary"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
