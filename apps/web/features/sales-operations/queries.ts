"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRefreshDeals } from "../sales/public";
import { useModule, useSession } from "../tenancy/public";
import { offeredProducts, productsApi, quoteSettingsApi, quotesApi, targetsApi, type ProductFilters, type Quote } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const productsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "products"] as const;

/** One numbered page with the total. The previous page stays on screen while the next one loads. */
export function useProductPage(workspaceId: string, filters: ProductFilters) {
  const { identity } = useSession();
  const enabled = useModule(workspaceId, "sales_operations");
  return useQuery({
    queryKey: [...productsKey(identity.id, workspaceId), "list", filters],
    queryFn: ({ signal }) => productsApi.list(workspaceId, filters, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Every product command. Once the server answers, also with a refusal, the list is read again. */
export function useProductCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: productsKey(identity.id, workspaceId) }),
  });
}

/** Products for the picker of a quote line. The previous matches stay while the next ones load. */
export function useOfferedProducts(workspaceId: string, query: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...productsKey(identity.id, workspaceId), "offered", query.trim()],
    queryFn: ({ signal }) => offeredProducts(workspaceId, query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

const quotesKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "quotes"] as const;

/** A deal's quotes, newest first, without replaced versions. */
export function useDealQuotes(workspaceId: string, dealId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...quotesKey(identity.id, workspaceId), "deal", dealId],
    queryFn: ({ pageParam, signal }) => quotesApi.ofDeal(workspaceId, dealId, pageParam, signal),
    enabled,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** How often a sent quote is read again until its PDF is there: a few seconds while that is normal, then rarely. */
const PDF_SOON_MS = 2500;
const PDF_LATE_MS = 30_000;
const pdfWait = (quote: Quote | undefined) => {
  if (quote?.pdf?.status !== "PREPARING" && quote?.pdf?.status !== "DELAYED") return false;
  return quote.pdf.status === "PREPARING" && Date.now() - Date.parse(quote.sentAt ?? "") < 60_000 ? PDF_SOON_MS : PDF_LATE_MS;
};

export function useQuote(workspaceId: string, quoteId: string) {
  const { identity } = useSession();
  const enabled = useModule(workspaceId, "sales_operations");
  return useQuery({
    queryKey: [...quotesKey(identity.id, workspaceId), "one", quoteId],
    queryFn: ({ signal }) => quotesApi.get(workspaceId, quoteId, signal),
    enabled,
    refetchInterval: ({ state }) => pdfWait(state.data),
  });
}

/**
 * Every quote command. Never optimistic: the returned quote is shown at once, so the next command sends its new version.
 * Then, also after a refusal, quotes are read again, and deals too, as an accepted quote may have set the deal's amount.
 */
export function useQuoteCommand<I>(workspaceId: string, run: (input: I) => Promise<Quote>) {
  const { identity } = useSession();
  const client = useQueryClient();
  const refreshDeals = useRefreshDeals(workspaceId);
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => client.setQueryData([...quotesKey(identity.id, workspaceId), "one", saved.id], saved),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: quotesKey(identity.id, workspaceId) }), refreshDeals()]),
  });
}

/** Making and stopping links. Quotes are read again after the answer; the caller does not wait for it. */
export function useQuoteLinkCommand<O>(workspaceId: string, run: () => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: quotesKey(identity.id, workspaceId) });
    },
  });
}

const quoteSettingsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "quote-settings"] as const;

export function useQuoteSettings(workspaceId: string) {
  const { identity } = useSession();
  const enabled = useModule(workspaceId, "sales_operations");
  return useQuery({ queryKey: quoteSettingsKey(identity.id, workspaceId), queryFn: ({ signal }) => quoteSettingsApi.get(workspaceId, signal), enabled });
}

export function useUpdateQuoteSettings(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (prefix: string) => quoteSettingsApi.update(workspaceId, prefix),
    onSuccess: (saved) => client.setQueryData(quoteSettingsKey(identity.id, workspaceId), saved),
  });
}

const targetsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "targets"] as const;

/** One period's targets. Read again on every visit: what was won changes with any deal, whoever closes it. */
export function useTargets(workspaceId: string, period: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...targetsKey(identity.id, workspaceId), period],
    queryFn: ({ signal }) => targetsApi.list(workspaceId, period, signal),
    staleTime: 0,
    enabled,
  });
}

/** Every target command. Once the server answers, also with a refusal, the targets are read again. */
export function useTargetCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: targetsKey(identity.id, workspaceId) }),
  });
}
