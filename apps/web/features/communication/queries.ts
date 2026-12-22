"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { communicationApi } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "communication"] as const;

/** Mailbox providers this server offers. */
export function useMailboxProviders(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "providers"],
    queryFn: ({ signal }) => communicationApi.providers(workspaceId, signal),
    enabled,
  });
}

/** The mailboxes this member may manage. Asked again on every visit: a connection's health changes on its own. */
export function useChannelAccounts(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "accounts"],
    queryFn: ({ signal }) => communicationApi.accounts(workspaceId, signal),
    enabled,
    refetchOnMount: "always",
  });
}

export function useInboxes(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "inboxes"],
    queryFn: ({ signal }) => communicationApi.inboxes(workspaceId, signal),
    enabled,
  });
}

/**
 * A change to mailboxes or inboxes; both lists are asked again once it settles, since one names the other. The refresh
 * is not awaited: a disconnected mailbox or deleted inbox leaves its row, and the caller's `onSuccess` must run first.
 */
export function useCommunicationCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key(identity.id, workspaceId) });
    },
  });
}
