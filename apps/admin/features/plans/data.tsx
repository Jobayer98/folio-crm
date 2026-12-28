"use client";
import { UNLIMITED } from "@folio/contracts/billing";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CircleCheck, History, Pencil } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { bytes, money, number, plural } from "../../lib/format";

export type Plan = Schema["OperatorPlanSummary"];
export type PlanDetail = Schema["OperatorPlan"];
export type PlanVersion = Schema["OperatorPlanVersion"];
export type PlanChange = Schema["OperatorPlanChange"];
export type PlanIssue = Schema["OperatorPlanIssue"];
export type Catalogue = Schema["OperatorPlanCatalogue"];
export type PlanAddon = Schema["OperatorPlanAddon"];
export type LimitKey = Catalogue["entitlements"][number]["key"];

export const planStatuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  DRAFT: { label: "Draft", tone: "warning", icon: Pencil },
  ARCHIVED: { label: "Archived", tone: "neutral", icon: Archive },
} as const;
const versionStates = {
  PUBLISHED: { label: "Published", tone: "success", icon: CircleCheck },
  DRAFT: { label: "Draft", tone: "warning", icon: Pencil },
  SUPERSEDED: { label: "Superseded", tone: "neutral", icon: History },
} as const;
export function PlanBadge({ status }: { status: Plan["status"] }) {
  const { label, tone, icon } = planStatuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
export function VersionBadge({ state }: { state: PlanVersion["state"] }) {
  const { label, tone, icon } = versionStates[state];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

export const priceText = (minor: number | null, currency: string) => (minor === null ? "Not sold" : money(minor, currency));
export const trialText = (days: number) => (days === 0 ? "None" : plural(days, "day"));
export function limitText(key: LimitKey, value: number): string {
  if (value === 0) return "Not included";
  if (value === UNLIMITED) return "Unlimited";
  return key === "storage_bytes" ? bytes(value) : number(value);
}

type AddonTerms = Pick<PlanAddon, "entitlement" | "amount" | "monthlyMinor" | "yearlyMinor">;
/** What an add-on brings: "+5 Seats", "+10 GB Storage", "+1,000 Campaign emails a month". */
export function addonGain({ entitlement, amount }: Pick<PlanAddon, "entitlement" | "amount">, { entitlements }: Catalogue): string {
  const limit = entitlements.find(({ key }) => key === entitlement);
  return `+${limitText(entitlement, amount)} ${limit?.name ?? entitlement}${limit?.kind === "QUOTA" ? " a month" : ""}`;
}
export const addonPrices = ({ monthlyMinor, yearlyMinor }: Pick<PlanAddon, "monthlyMinor" | "yearlyMinor">, currency: string) =>
  [monthlyMinor !== null && `${money(monthlyMinor, currency)} a month`, yearlyMinor !== null && `${money(yearlyMinor, currency)} a year`].filter(Boolean).join(" or ") || "No price yet";

/** What a version changed, in one line. */
export function changeText({ kind, key, from, to }: PlanChange, catalogue: Catalogue, currency: string): string {
  const quoted = (value: string | null) => (value === null ? "nothing" : `“${value}”`);
  const pair = (name: string, text: (value: string | null) => string) => `${name}: ${text(from)} → ${text(to)}`;
  const price = (value: string | null) => priceText(value === null ? null : Number(value), currency);
  switch (kind) {
    case "NAME":
      return pair("Name", quoted);
    case "DESCRIPTION":
      return pair("Description", quoted);
    case "MONTHLY":
      return pair("Price per month", price);
    case "YEARLY":
      return pair("Price per year", price);
    case "TRIAL":
      return pair("Trial", (value) => trialText(Number(value)));
    case "MODULE": {
      const name = catalogue.modules.find((module) => module.key === key)?.name ?? key;
      return to === null ? `${name}: removed` : `${name}: added`;
    }
    case "ENTITLEMENT": {
      const limit = catalogue.entitlements.find((entitlement) => entitlement.key === key);
      return pair(limit?.name ?? key ?? "", (value) => (limit ? limitText(limit.key, Number(value)) : (value ?? "")));
    }
    case "ADDON": {
      const terms = (value: string | null) => {
        if (value === null) return "none";
        const addon = JSON.parse(value) as AddonTerms;
        return `${addonGain(addon, catalogue)} for ${addonPrices(addon, currency)}`;
      };
      const name = `Add-on ${key}`;
      if (to === null) return `${name}: removed`;
      return from === null ? `${name}: added, ${terms(to)}` : pair(name, terms);
    }
  }
}
export const ChangeList = ({ changes, catalogue, currency }: { changes: readonly PlanChange[]; catalogue: Catalogue; currency: string }) => (
  <ul className="stack-sm small">
    {changes.map((change) => (
      <li key={`${change.kind}-${change.key}`} className="change-line">
        {changeText(change, catalogue, currency)}
      </li>
    ))}
  </ul>
);

export const useSummary = () => useQuery({ queryKey: ["plans-summary"], queryFn: ({ signal }) => api<Schema["OperatorPlanCountsResponse"]>("GET", "plans-summary", { signal }) });
/** Changes only with a new release, or with the first plans. */
export const useCatalogue = (enabled = true) => useQuery({ queryKey: ["plans-catalogue"], queryFn: ({ signal }) => api<Schema["OperatorPlanCatalogueResponse"]>("GET", "plans-catalogue", { signal }), select: ({ data }) => data, staleTime: 300_000, enabled });
export const usePlan = (code: string, enabled = true) =>
  useQuery({ queryKey: ["plan", code], queryFn: ({ signal }) => api<Schema["OperatorPlanResponse"]>("GET", `plans/${encodeURIComponent(code)}`, { signal }), select: ({ data }) => data, enabled });

/** Brings everything about plans up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "plan", "plans-summary", "plans-comparison"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}

/** The latest versions, as many as one answer holds. */
export const useVersions = (code: string) => useQuery({ queryKey: ["plan", code, "versions"], queryFn: ({ signal }) => api<Schema["OperatorPlanHistoryResponse"]>("GET", `plans/${encodeURIComponent(code)}/versions?limit=100`, { signal }) });
