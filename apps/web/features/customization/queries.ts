"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useSession } from "../tenancy/public";
import { customizationApi, type OptionSet, type OptionSetPurpose } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "customization", "option-sets"] as const;

/** Every pick list with archived options too: forms need the labels of archived values records still hold. */
export function useOptionSets(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId),
    queryFn: ({ signal }) => customizationApi.optionSets(workspaceId, signal),
    // Pick lists change rarely; a form opened again within a minute need not ask again.
    staleTime: 60_000,
  });
}

/**
 * One pick list as forms and lists use it: the active choices in order, and a label for any key, archived or not
 * ("Trade fair (archived)"). `choicesWith(current)` adds the record's own archived value so editing keeps it.
 */
export function usePickList(workspaceId: string, purpose: OptionSetPurpose) {
  const sets = useOptionSets(workspaceId);
  return useMemo(() => {
    const set: OptionSet | undefined = sets.data?.find((entry) => entry.purpose === purpose);
    const all = set?.options ?? [];
    const byKey = new Map(all.map((option) => [option.key, option]));
    const choices = all.filter((option) => !option.archived).map((option) => ({ value: option.key, label: option.label }));
    const label = (value: string | null | undefined) => {
      if (!value) return null;
      const found = byKey.get(value);
      if (!found) return value;
      return found.archived ? `${found.label} (archived)` : found.label;
    };
    const choicesWith = (current: string | null | undefined) =>
      current && byKey.get(current)?.archived ? [...choices, { value: current, label: label(current) ?? current }] : choices;
    return { set, choices, label, choicesWith, query: sets };
  }, [sets, purpose]);
}

/** A change to a pick list; every pick list is asked again once it settles. */
export function useOptionCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => client.invalidateQueries({ queryKey: key(identity.id, workspaceId) }) });
}
