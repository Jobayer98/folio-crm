"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { type Schema, api } from "../../lib/api";

export type Module = Schema["OperatorModule"];
export type ModuleDetail = Schema["OperatorModuleDetail"];

export const useModules = (enabled = true) => useQuery({ queryKey: ["modules"], queryFn: ({ signal }) => api<Schema["OperatorModuleListResponse"]>("GET", "modules", { signal }), select: ({ data }) => data, enabled });
export const useModule = (key: string, enabled: boolean) =>
  useQuery({ queryKey: ["module", key], queryFn: ({ signal }) => api<Schema["OperatorModuleResponse"]>("GET", `modules/${encodeURIComponent(key)}`, { signal }), select: ({ data }) => data, enabled });

/** Brings up to date what an availability decides: modules, flags and what plans can offer. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["modules", "module", "flag", "plans-catalogue"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
