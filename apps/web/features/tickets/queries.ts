"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useModule, useSession, useSignal } from "../tenancy/public";
import { type InboxTicketSettings, type SupportSettings, type Ticket, type TicketDetail, ticketsApi } from "./api";
import { listQuery, type TicketFilters } from "./filters";

/** Time left is counted by the server, so a page that shows some asks again every minute. */
const COUNTING_MS = 60_000;
const counts = (tickets: readonly Ticket[]) => tickets.some((ticket) => ticket.firstResponse?.state === "RUNNING" || ticket.resolution?.state === "RUNNING");

const ticketsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "tickets"] as const;

/** Tickets follow their conversation (a reply opens one), so its live signal reads them again too. */
export function useTicketSignal(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  useSignal("conversation", () => void client.invalidateQueries({ queryKey: ticketsKey(identity.id, workspaceId) }));
}

/** Tickets of one view, a page at a time. The previous view stays on screen while the next one loads. */
export function useTicketList(workspaceId: string, filters: TicketFilters, allowed: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...ticketsKey(identity.id, workspaceId), "list", filters],
    queryFn: ({ pageParam, signal }) => ticketsApi.list(workspaceId, listQuery(filters), pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => (counts(state.data?.pages.flatMap((page) => page.data) ?? []) ? COUNTING_MS : false),
    enabled: allowed,
  });
}

export function useTicket(workspaceId: string, ticketId: string, allowed = true) {
  const { identity } = useSession();
  const enabled = useModule(workspaceId, "support") && allowed;
  return useQuery({
    queryKey: [...ticketsKey(identity.id, workspaceId), "one", ticketId],
    queryFn: ({ signal }) => ticketsApi.get(workspaceId, ticketId, signal),
    refetchInterval: ({ state }) => (state.data && counts([state.data.ticket]) ? COUNTING_MS : false),
    enabled,
  });
}

/** The latest ticket of a conversation that the member can see, or null. */
export function useConversationTicket(workspaceId: string, conversationId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...ticketsKey(identity.id, workspaceId), "conversation", conversationId],
    queryFn: async ({ signal }) => (await ticketsApi.list(workspaceId, { conversationId, status: "ALL", limit: "1" }, null, signal)).data[0] ?? null,
  });
}

/**
 * Every ticket command. The returned ticket is shown at once, so the next change sends its new version; then, also after
 * a refusal, everything about tickets is read again.
 */
export function useTicketCommand<I>(workspaceId: string, run: (input: I) => Promise<Ticket>) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = ticketsKey(identity.id, workspaceId);
  return useMutation({
    mutationFn: run,
    onSuccess: (ticket) => client.setQueryData<TicketDetail>([...key, "one", ticket.id], (shown) => shown && { ...shown, ticket }),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
}

const settingsKey = (userId: string, workspaceId: string, inboxId: string) => [...ticketsKey(userId, workspaceId), "inbox", inboxId] as const;

/** Read again each time the dialog opens, so that it never starts from an old version. */
export function useInboxTicketSettings(workspaceId: string, inboxId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: settingsKey(identity.id, workspaceId, inboxId),
    queryFn: ({ signal }) => ticketsApi.inboxSettings(workspaceId, inboxId, signal),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSaveInboxTicketSettings(workspaceId: string, inboxId: string) {
  return useMutation({
    mutationFn: ({ version, ...body }: InboxTicketSettings) => ticketsApi.saveInboxSettings(workspaceId, inboxId, { ...body, expectedVersion: version }),
  });
}

const supportSettingsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "support-settings"] as const;

export function useSupportSettings(workspaceId: string, allowed: boolean) {
  const { identity } = useSession();
  return useQuery({ queryKey: supportSettingsKey(identity.id, workspaceId), queryFn: ({ signal }) => ticketsApi.supportSettings(workspaceId, signal), enabled: allowed });
}

/** Saves one part of the support settings. After a refusal they are read again, so the page knows what is in force. */
export function useSaveSupportSettings<I>(workspaceId: string, run: (input: I) => Promise<SupportSettings>) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = supportSettingsKey(identity.id, workspaceId);
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => {
      client.setQueryData(key, saved);
      void client.invalidateQueries({ queryKey: ticketsKey(identity.id, workspaceId) });
    },
    onError: () => void client.invalidateQueries({ queryKey: key }),
  });
}
