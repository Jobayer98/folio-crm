"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "../tenancy/public";
import {
  companiesApi,
  contactsApi,
  mergeApi,
  type MergeBody,
  type MergeEntity,
  type MergeJob,
  searchCompanies,
  searchContacts,
  type Company,
  type CompanyFilters,
  type Contact,
  type ContactFilters,
} from "./api";
import { defaultContactFilters, fetchFilters } from "./filters";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them
// (AppShell removes every ["identity", id, "workspace", other, ...] entry).
const scope = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId] as const;
const keys = {
  companies: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "companies"] as const,
  // Shown columns change no answer, so they are not part of a list's key.
  companyPage: (userId: string, workspaceId: string, { columns: _columns, ...filters }: CompanyFilters, viewId?: string) =>
    [...scope(userId, workspaceId), "companies", "list", filters, viewId ?? null] as const,
  company: (userId: string, workspaceId: string, companyId: string) =>
    [...scope(userId, workspaceId), "companies", "one", companyId] as const,
  companySearch: (userId: string, workspaceId: string, q: string) =>
    [...scope(userId, workspaceId), "companies", "search", q] as const,
  contacts: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "contacts"] as const,
  contactPage: (userId: string, workspaceId: string, { columns: _columns, ...filters }: ContactFilters, viewId?: string) =>
    [...scope(userId, workspaceId), "contacts", "list", filters, viewId ?? null] as const,
  companyContacts: (userId: string, workspaceId: string, companyId: string) =>
    [...scope(userId, workspaceId), "contacts", "company", companyId] as const,
  contact: (userId: string, workspaceId: string, contactId: string) =>
    [...scope(userId, workspaceId), "contacts", "one", contactId] as const,
  contactSearch: (userId: string, workspaceId: string, q: string) =>
    [...scope(userId, workspaceId), "contacts", "search", q] as const,
};

/**
 * Whether the caller can see any active contact: the first page of the default contacts list, so it shares that
 * list's cache and refreshes when a contact is created. `enabled` is false for roles without `contacts.read`.
 */
export function useContactTotal(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.contactPage(identity.id, workspaceId, defaultContactFilters),
    queryFn: ({ signal }) => contactsApi.list(workspaceId, defaultContactFilters, signal),
    select: (page) => page.total,
    enabled,
  });
}

/** One numbered page with the visible total. The previous page stays on screen while the next one loads. */
export function useCompanyPage(workspaceId: string, filters: CompanyFilters, viewId?: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.companyPage(identity.id, workspaceId, filters, viewId),
    queryFn: ({ signal }) => companiesApi.list(workspaceId, fetchFilters(filters), signal, viewId),
    placeholderData: keepPreviousData,
  });
}

export function useCompany(workspaceId: string, companyId: string, enabled = true) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.company(identity.id, workspaceId, companyId),
    queryFn: ({ signal }) => companiesApi.get(workspaceId, companyId, signal),
    enabled: enabled && Boolean(companyId),
  });
}

/** Names of companies by their ID, for those the viewer can see. Each is asked for once and then shared with its page. */
export function useCompanyNames(workspaceId: string, companyIds: readonly string[]): ReadonlyMap<string, string> {
  const { identity } = useSession();
  return useQueries({
    queries: companyIds.map((companyId) => ({
      queryKey: keys.company(identity.id, workspaceId, companyId),
      queryFn: ({ signal }: { signal: AbortSignal }) => companiesApi.get(workspaceId, companyId, signal),
    })),
    combine: namesOf,
  });
}
// Named, so that the map keeps its identity while no answer changes.
const namesOf = (results: Array<{ data: { id: string; name: string } | undefined }>) => new Map(results.flatMap(({ data }) => (data ? [[data.id, data.name] as const] : [])));

/** Active, visible companies matching `q`, for the company picker (`listCompanies?q=`). */
/** The contact picker's server search (active, visible contacts), loaded only once the picker opens. */
export function useContactSearch(workspaceId: string, q: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.contactSearch(identity.id, workspaceId, q),
    queryFn: ({ signal }) => searchContacts(workspaceId, q, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useCompanySearch(workspaceId: string, q: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.companySearch(identity.id, workspaceId, q),
    queryFn: ({ signal }) => searchCompanies(workspaceId, q, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Every company command. After the server answers, companies and contacts are refetched (a contact shows its company's
 * name and archive state), so screens always show server state; a success writes the returned company straight into its
 * detail entry.
 */
export function useCompanyCommand<I>(workspaceId: string, run: (input: I) => Promise<Company | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (company) => {
      if (company) client.setQueryData(keys.company(identity.id, workspaceId, company.id), company);
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.companies(identity.id, workspaceId) }),
        client.invalidateQueries({ queryKey: keys.contacts(identity.id, workspaceId) }),
      ]),
  });
}

export function useContactPage(workspaceId: string, filters: ContactFilters, viewId?: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.contactPage(identity.id, workspaceId, filters, viewId),
    queryFn: ({ signal }) => contactsApi.list(workspaceId, fetchFilters(filters), signal, viewId),
    placeholderData: keepPreviousData,
  });
}

export function useContact(workspaceId: string, contactId: string, enabled = true) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.contact(identity.id, workspaceId, contactId),
    queryFn: ({ signal }) => contactsApi.get(workspaceId, contactId, signal),
    enabled,
  });
}

/** A company's active contacts that the viewer can see, 20 at a time (no count is shown). */
export function useCompanyContacts(workspaceId: string, companyId: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.companyContacts(identity.id, workspaceId, companyId),
    queryFn: ({ pageParam, signal }) => contactsApi.forCompany(workspaceId, companyId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** Every contact command; as `useCompanyCommand`, for contacts. */
export function useContactCommand<I>(workspaceId: string, run: (input: I) => Promise<Contact | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (contact) => {
      if (contact) client.setQueryData(keys.contact(identity.id, workspaceId, contact.id), contact);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.contacts(identity.id, workspaceId) }),
  });
}

/** `value` once it has stopped changing for `delay` ms (duplicate hints are debounced 300 ms). */
export function useDebounced<T>(value: T, delay = 300): T {
  const text = JSON.stringify(value);
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text), delay);
    return () => window.clearTimeout(timer);
  }, [text, delay]);
  return useMemo(() => JSON.parse(settled) as T, [settled]);
}

/**
 * Duplicate hints for a form. `input` is null while there is nothing worth checking. Requests run 300 ms after typing
 * stops; a newer input aborts the older request; the last result stays while the next loads. A failure (429, network,
 * anything) yields no matches, so hints never block saving.
 */
export function useDuplicateHints<I, R>(
  workspaceId: string,
  kind: "companies" | "contacts" | "leads",
  input: I | null,
  load: (workspaceId: string, input: I, signal: AbortSignal) => Promise<R[]>,
): R[] {
  const { identity } = useSession();
  const settled = useDebounced(input);
  const query = useQuery({
    queryKey: [...scope(identity.id, workspaceId), "hints", kind, settled] as const,
    queryFn: ({ signal }) => load(workspaceId, settled as I, signal),
    enabled: settled !== null && input !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
  if (input === null || settled === null || query.isError) return [];
  return query.data ?? [];
}

/** Both records and what would move, for the chosen survivor and loser; nothing is fetched until both are known. */
export function useMergePreview(workspaceId: string, entity: MergeEntity, survivorId: string, loserId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...scope(identity.id, workspaceId), "merges", "preview", entity, survivorId, loserId],
    queryFn: ({ signal }) => mergeApi.preview(workspaceId, entity, { survivorId, loserId }, signal),
    enabled: Boolean(survivorId && loserId && survivorId !== loserId),
    // A refusal (409, 404) is the answer, not a passing failure.
    retry: false,
  });
}

/** One merge, refreshed while references move. When it ends, everything shown for the workspace is read again. */
export function useMerge(workspaceId: string, jobId: string | null) {
  const { identity } = useSession();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...scope(identity.id, workspaceId), "merges", "job", jobId ?? ""],
    queryFn: ({ signal }) => mergeApi.get(workspaceId, jobId as string, signal),
    enabled: Boolean(jobId),
    refetchInterval: (q) => (q.state.data?.status === "RUNNING" ? 1500 : false),
  });
  const status = query.data?.status;
  useEffect(() => {
    if (status === "COMPLETED") void client.invalidateQueries({ queryKey: scope(identity.id, workspaceId), predicate: (q) => q.queryKey[4] !== "merges" });
  }, [status, client, identity.id, workspaceId]);
  return query;
}

/** Starts a merge with one idempotency key per dialog, or undoes one; the job is cached and the workspace re-read. */
export function useMergeCommands(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const remember = (job: MergeJob) => client.setQueryData([...scope(identity.id, workspaceId), "merges", "job", job.id], job);
  return {
    merge: useMutation({
      mutationFn: ({ entity, body, key }: { entity: MergeEntity; body: MergeBody; key: string }) => mergeApi.merge(workspaceId, entity, body, key),
      onSuccess: remember,
    }),
    undo: useMutation({
      mutationFn: (jobId: string) => mergeApi.undo(workspaceId, jobId),
      onSuccess: (job) => {
        remember(job);
        void client.invalidateQueries({ queryKey: scope(identity.id, workspaceId), predicate: (q) => q.queryKey[4] !== "merges" });
      },
    }),
  };
}
