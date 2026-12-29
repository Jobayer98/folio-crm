"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isRecordId } from "../../lib/record-id";
import { ApiFailure, useSession } from "../tenancy/public";
import { acquisitionApi } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "acquisition"] as const;

/**
 * The connection's live source with its mapping, or null when it has none. Archived sources are history: a connection
 * has at most one other (BR-ACQ-002), and a new one may follow an archived one.
 */
export function useConnectionSource(workspaceId: string, connectionId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "connection", connectionId],
    queryFn: async ({ signal }) => {
      const list = await acquisitionApi.sources(workspaceId, connectionId, signal);
      const live = list.data.find((source) => source.status !== "ARCHIVED");
      return live ? acquisitionApi.source(workspaceId, live.id, signal) : null;
    },
    enabled,
    refetchOnMount: "always",
  });
}

/** Every capture source and form of the workspace, archived ones too: a setting may still name one. */
export function useCaptureSources(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "sources"],
    queryFn: async ({ signal }) => {
      const all = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof acquisitionApi.allSources>> = await acquisitionApi.allSources(workspaceId, cursor, signal);
        all.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      return all;
    },
    enabled,
  });
}

/** The workspace's web forms, newest first. */
export function useCaptureForms(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "forms"],
    queryFn: ({ pageParam, signal }) => acquisitionApi.forms(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    refetchOnMount: "always",
  });
}

/** One web form with its current version. A missing one is the page's 404 to show. */
export function useCaptureForm(workspaceId: string, sourceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "form", sourceId],
    queryFn: ({ signal }) => acquisitionApi.form(workspaceId, sourceId, signal),
    enabled: enabled && isRecordId(sourceId),
    retry: (count, error) => count < 2 && !(error instanceof ApiFailure && error.status === 404),
    refetchOnMount: "always",
  });
}

/** A source's submissions, newest first, 10 a page. */
export function useSourceSubmissions(workspaceId: string, sourceId: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "source", sourceId, "submissions"],
    queryFn: ({ pageParam, signal }) => acquisitionApi.submissions(workspaceId, sourceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchOnMount: "always",
  });
}

/** How a lead arrived; empty for a lead typed by hand. A hidden or missing lead is the lead page's 404 to show. */
export function useLeadHistory(workspaceId: string, leadId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "lead", leadId],
    queryFn: ({ signal }) => acquisitionApi.leadHistory(workspaceId, leadId, signal),
    enabled: enabled && isRecordId(leadId),
    retry: (count, error) => count < 2 && !(error instanceof ApiFailure && error.status === 404),
  });
}

/** A change to lead capture; the workspace's capture views are asked again once it settles. */
export function useCaptureCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => client.invalidateQueries({ queryKey: key(identity.id, workspaceId) }) });
}
