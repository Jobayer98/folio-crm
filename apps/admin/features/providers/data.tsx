"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CirclePause } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";

export type Provider = Schema["OperatorProvider"];
export type ProviderDetail = Schema["OperatorProviderDetail"];

export const statuses = {
  READY: { label: "Ready", tone: "success", icon: CircleCheck },
  FAILING: { label: "Failing", tone: "danger", icon: CircleAlert },
  DISABLED: { label: "Switched off", tone: "warning", icon: CirclePause },
  NOT_SET_UP: { label: "Not set up", tone: "neutral", icon: CircleDashed },
  UNKNOWN: { label: "Not measured", tone: "neutral", icon: CircleHelp },
} as const satisfies Record<Provider["status"], unknown>;
export const ProviderBadge = ({ status }: { status: Provider["status"] }) => (
  <Badge tone={statuses[status].tone} icon={statuses[status].icon}>
    {statuses[status].label}
  </Badge>
);
export const categoryNames: Record<Provider["category"], string> = { LEAD_SOURCE: "Lead source", MAILBOX: "Mailbox", CALENDAR: "Calendar", MESSAGING: "Messaging", PAYMENTS: "Payments", EMAIL: "Email" };

export const useProviders = () =>
  useQuery({ queryKey: ["providers"], queryFn: ({ signal }) => api<Schema["OperatorProviderListResponse"]>("GET", "providers", { signal }), select: ({ data }) => data });
export const useProvider = (code: string, enabled: boolean) =>
  useQuery({ queryKey: ["provider", code], queryFn: ({ signal }) => api<Schema["OperatorProviderResponse"]>("GET", `providers/${encodeURIComponent(code)}`, { signal }), select: ({ data }) => data, enabled });

/** Brings up to date everything that tells about providers. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "provider", "providers"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
