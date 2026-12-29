"use client";
import { type OperatorFlagPreview, operatorFlagEnvironments } from "@folio/contracts/operator-console";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { type Schema, api } from "../../lib/api";

export type Flag = Schema["OperatorFlag"];
export type FlagDetail = Schema["OperatorFlagDetail"];
export type Environment = FlagDetail["environment"];
export type Change = OperatorFlagPreview;
export type Verdict = Schema["OperatorFlagCheck"]["verdict"];

export const environments = operatorFlagEnvironments;
export const environmentNames = { production: "Production", staging: "Staging" } as const satisfies Record<Environment, string>;

export const useFlag = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ["flag", id], queryFn: ({ signal }) => api<Schema["OperatorFlagResponse"]>("GET", `flags/${encodeURIComponent(id)}`, { signal }), select: ({ data }) => data, enabled });

/** What a change would do, counted by the server the way the CRM decides (AC-OPS-071). */
export const usePreview = ({ id, version }: Flag, change: Change | undefined) =>
  useQuery({
    queryKey: ["flag", id, "preview", version, change],
    queryFn: ({ signal }) => api<Schema["OperatorFlagPreviewResponse"]>("POST", `flags/${id}/preview`, { body: change, signal }),
    select: ({ data }) => data,
    enabled: change !== undefined,
    staleTime: 10_000,
  });
export const useCheck = (id: string, businessId: string | undefined, environment: Environment) =>
  useQuery({
    queryKey: ["flag", id, "check", businessId, environment],
    queryFn: ({ signal }) => api<Schema["OperatorFlagCheckResponse"]>("GET", `flags/${id}/businesses/${businessId}?environment=${environment}`, { signal }),
    select: ({ data }) => data,
    enabled: businessId !== undefined,
    staleTime: 0,
  });
export const useBusinesses = (search: string, enabled: boolean) =>
  useQuery({
    queryKey: ["flag-businesses", search],
    queryFn: ({ signal }) => api<Schema["OperatorBusinessListResponse"]>("GET", `businesses?sort=name&status=ACTIVE&limit=8${search && `&search=${encodeURIComponent(search)}`}`, { signal }),
    enabled,
  });

/** Brings up to date everything that tells about flags. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "flag", "module", "modules"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
