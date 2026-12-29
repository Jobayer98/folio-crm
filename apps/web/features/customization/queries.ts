"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useModule, useSession } from "../tenancy/public";
import { customizationApi, type CustomFieldEntity, type OptionSet, type OptionSetPurpose } from "./api";

const scope = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "customization"] as const;
const key = (identity: string, workspaceId: string) => [...scope(identity, workspaceId), "option-sets"] as const;
const fieldsKey = (identity: string, workspaceId: string, entity: CustomFieldEntity) => [...scope(identity, workspaceId), "custom-fields", entity] as const;

/** One record type's custom fields, archived ones included (record pages show their values read-only). */
export function useCustomFields(workspaceId: string, entity: CustomFieldEntity) {
  const { identity } = useSession();
  return useQuery({
    queryKey: fieldsKey(identity.id, workspaceId, entity),
    queryFn: ({ signal }) => customizationApi.customFields(workspaceId, entity, signal),
    staleTime: 60_000,
  });
}

/** The saved views of one list the member may use, each already checked by the server against today's fields. */
export function useSavedViews(workspaceId: string, entity: CustomFieldEntity) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...scope(identity.id, workspaceId), "saved-views", entity],
    queryFn: ({ signal }) => customizationApi.savedViews(workspaceId, entity, signal),
    enabled: useModule(workspaceId, "customization"),
  });
}

/**
 * The workspace's tags, archived ones too: records keep archived tags and show their names. Record counts come only
 * to members who manage tags.
 */
export function useTags(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...scope(identity.id, workspaceId), "tags"],
    queryFn: ({ signal }) => customizationApi.tags(workspaceId, signal),
    staleTime: 60_000,
  });
}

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

/**
 * A change to a pick list or a field; every list and field is asked again once it settles, because a field's options
 * are a pick list of their own.
 */
export function useOptionCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => client.invalidateQueries({ queryKey: scope(identity.id, workspaceId) }) });
}
