"use client";
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFailure, useSession, useSignal } from "../tenancy/public";
import { type ConversationDetail, type ConversationFilter, communicationApi, type ConsentPersonType, type EmailAttachment, type Inbox, type QuoteDocument, type QuoteDocumentsOf, type SetConsentBody } from "./api";

/** How often what is being checked for malware is read again: the end of a check sends no signal. */
const CHECKING_MS = 3000;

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

/**
 * A change to one inbox. The list takes the server's answer at once: until it is read again it would hold the old
 * version, and the next change to the same inbox would be refused as a conflict.
 */
export function useInboxCommand<I>(workspaceId: string, run: (input: I) => Promise<Inbox>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useCommunicationCommand(workspaceId, async (input: I) => {
    const saved = await run(input);
    client.setQueryData<Inbox[]>([...key(identity.id, workspaceId), "inboxes"], (inboxes) => inboxes?.map((inbox) => (inbox.id === saved.id ? saved : inbox)));
    return saved;
  });
}

const conversationsKey = (identity: string, workspaceId: string) => [...key(identity, workspaceId), "conversations"] as const;

/**
 * Every conversation query of the workspace is asked again when the server signals a change to one: a new email, an
 * assignment, a status, a note or a link. The signal carries IDs only; the lists and counts are read again in scope.
 */
export function useConversationSignal(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  useSignal("conversation", () => void client.invalidateQueries({ queryKey: conversationsKey(identity.id, workspaceId) }));
}

/** One view of the inbox, newest activity first, a page at a time. */
export function useConversationList(workspaceId: string, filter: ConversationFilter, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...conversationsKey(identity.id, workspaceId), "list", filter],
    queryFn: ({ pageParam, signal }) => communicationApi.conversations(workspaceId, filter, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
  });
}

/** How many open conversations each view holds, inside one inbox or mailbox or across all of them. */
export function useConversationCounts(workspaceId: string, scope: Pick<ConversationFilter, "inboxId" | "accountId">, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...conversationsKey(identity.id, workspaceId), "counts", scope],
    queryFn: ({ signal }) => communicationApi.counts(workspaceId, scope, signal),
    enabled,
  });
}

export function useConversation(workspaceId: string, conversationId: string | null) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...conversationsKey(identity.id, workspaceId), "one", conversationId],
    queryFn: ({ signal }) => communicationApi.conversation(workspaceId, conversationId ?? "", signal),
    enabled: conversationId !== null,
    refetchInterval: ({ state }) => (state.data?.messages.some((message) => message.attachments.some((file) => file.status === "CHECKING")) ? CHECKING_MS : false),
  });
}

/** The files added to an email that is being written, each as the server last said, until its check has ended. */
export function useDrafts(workspaceId: string, added: readonly EmailAttachment[]): EmailAttachment[] {
  const { identity } = useSession();
  return useQueries({
    queries: added.map((draft) => ({
      queryKey: [...key(identity.id, workspaceId), "draft", draft.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        communicationApi.attachment(workspaceId, draft.id, signal).catch((error: unknown) => {
          // Removed by the server's own clean-up, a day after it was added.
          if (error instanceof ApiFailure && error.status === 404) return { ...draft, status: "DELETED" as const, fileId: null };
          throw error;
        }),
      initialData: draft,
      refetchInterval: ({ state }: { state: { data: EmailAttachment | undefined } }) => (state.data?.status === "CHECKING" ? CHECKING_MS : false as const),
    })),
    combine: latestDrafts,
  });
}
// Named, so that the list keeps its identity while no answer changes.
const latestDrafts = (results: Array<{ data: EmailAttachment | undefined }>) => results.flatMap((result) => result.data ?? []);

/**
 * A change to one conversation. A command that answers with the conversation puts it in place at once; every list and
 * count is then asked again, since the change can move it between views. The refresh is awaited only after a version
 * conflict: the command stays pending until the latest version is on screen, so trying again uses it.
 */
export function useConversationCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (output) => {
      if (isDetail(output)) client.setQueryData([...conversationsKey(identity.id, workspaceId), "one", output.id], output);
    },
    onSettled: async (_output, error) => {
      const refresh = client.invalidateQueries({ queryKey: conversationsKey(identity.id, workspaceId) });
      if (error instanceof ApiFailure && error.code === "VERSION_CONFLICT") await refresh;
    },
  });
}

const isDetail = (value: unknown): value is ConversationDetail =>
  typeof value === "object" && value !== null && "canWork" in value && "messages" in value;

/** The quote PDFs an email about these records can carry, each once. */
export function useQuoteDocuments(workspaceId: string, records: readonly QuoteDocumentsOf[], enabled: boolean) {
  const { identity } = useSession();
  return useQueries({
    queries: records.map((record) => ({
      queryKey: [...key(identity.id, workspaceId), "quote-documents", record.by, record.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => communicationApi.quoteDocuments(workspaceId, record, signal),
      enabled,
      // A quote may have been sent a moment ago on another page.
      staleTime: 0,
    })),
    combine: allDocuments,
  });
}
const allDocuments = (results: Array<{ data: QuoteDocument[] | undefined; error: unknown; refetch: () => unknown }>) => {
  const failed = results.filter((result) => !result.data && result.error);
  return {
    data: results.every((result) => result.data) ? [...new Map(results.flatMap((result) => result.data ?? []).map((document) => [document.fileId, document])).values()] : undefined,
    error: failed[0]?.error ?? null,
    refetch: () => {
      for (const result of failed) result.refetch();
    },
  };
};

/** The mailboxes this member may send from. */
export function useSendingAccounts(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "sending"],
    queryFn: ({ signal }) => communicationApi.sendingAccounts(workspaceId, signal),
    enabled,
  });
}

/** The shared email templates and this member's own. */
export function useTemplates(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "templates"],
    queryFn: ({ signal }) => communicationApi.templates(workspaceId, signal),
    enabled,
  });
}

/** A change to a template; the list is asked again, without waiting for it, once it settles. */
export function useTemplateCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: [...key(identity.id, workspaceId), "templates"] });
    },
  });
}

const consentKey = (identity: string, workspaceId: string, type: ConsentPersonType, id: string) => [...key(identity, workspaceId), "consent", type, id] as const;

/** Whether a contact or lead agreed to messages. Asked again on every visit: customers change it themselves. */
export function useConsent(workspaceId: string, type: ConsentPersonType, id: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: consentKey(identity.id, workspaceId, type, id),
    queryFn: ({ signal }) => communicationApi.consent(workspaceId, type, id, signal),
    enabled,
    refetchOnMount: "always",
  });
}

/** Records a change. After a refusal it stays pending until the latest state is on screen, so the member chooses on that. */
export function useSetConsent(workspaceId: string, type: ConsentPersonType, id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const queryKey = consentKey(identity.id, workspaceId, type, id);
  return useMutation({
    mutationFn: (body: SetConsentBody) => communicationApi.setConsent(workspaceId, type, id, body),
    onSuccess: async (saved) => {
      // A refresh that started before the change would put the old state back.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, saved);
    },
    onError: async (error) => {
      if (error instanceof ApiFailure && error.status === 409) await client.invalidateQueries({ queryKey });
    },
  });
}
