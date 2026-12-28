"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { type Schema, api } from "../../lib/api";

export type Business = Schema["OperatorBusinessSummary"];
export type BusinessDetail = Schema["OperatorBusiness"];
export type Usage = Schema["OperatorBusinessUsageItem"];

export const categories: Record<NonNullable<BusinessDetail["suspension"]>["category"], string> = {
  TERMS_VIOLATION: "Terms of service violation",
  PAYMENT_ABUSE: "Payment abuse",
  SECURITY_INCIDENT: "Security incident",
  OWNER_REQUEST: "Owner request",
  OTHER: "Other",
};
export const roles: Record<Schema["OperatorBusinessMember"]["role"], string> = { OWNER: "Owner", ADMIN: "Admin", MANAGER: "Manager", REP: "Rep", CUSTOM: "Custom role" };

export const useSummary = () => useQuery({ queryKey: ["businesses-summary"], queryFn: ({ signal }) => api<Schema["OperatorBusinessCountsResponse"]>("GET", "businesses-summary", { signal }) });

/** Brings everything about businesses up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "business", "businesses-summary", "subscription", "recent-actions"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
