"use client";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { dataTransferApi, type ImportJob } from "./api";

const scope = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "imports"] as const;
const jobKey = (identity: string, workspaceId: string, jobId: string) => [...scope(identity, workspaceId), jobId] as const;

/** Polling interval while the worker checks or imports rows: progress moves in batches of 200. */
const POLL_MS = 1500;
const working = (job: ImportJob | undefined) => job?.status === "VALIDATING" || job?.status === "COMMITTING";

/** One import job, refreshed while it is being checked or imported; nothing is fetched without a job ID. */
export function useImportJob(workspaceId: string, jobId: string | null) {
  const { identity } = useSession();
  return useQuery({
    queryKey: jobKey(identity.id, workspaceId, jobId ?? ""),
    queryFn: ({ signal }) => dataTransferApi.getImport(workspaceId, jobId as string, signal),
    enabled: Boolean(jobId),
    refetchInterval: (query) => (working(query.state.data) ? POLL_MS : false),
  });
}

/** Puts a job the server just returned into the cache, so the next step shows it without a refetch. */
export function useRememberJob(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return (job: ImportJob) => {
    client.setQueryData(jobKey(identity.id, workspaceId, job.id), job);
    void client.invalidateQueries({ queryKey: [...scope(identity.id, workspaceId), "list"] });
  };
}

/** The rows a validated job will not import, errors and duplicates, the first 50 of each. */
export function useImportIssues(workspaceId: string, job: ImportJob) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...jobKey(identity.id, workspaceId, job.id), "issues", job.version],
    queryFn: async ({ signal }) => {
      const [errors, duplicates] = await Promise.all([
        dataTransferApi.importRows(workspaceId, job.id, "ERROR", signal),
        dataTransferApi.importRows(workspaceId, job.id, "DUPLICATE", signal),
      ]);
      return {
        rows: [...errors.data, ...duplicates.data].sort((a, b) => a.rowNo - b.rowNo),
        more: Boolean(errors.nextCursor || duplicates.nextCursor),
      };
    },
    enabled: job.status === "VALIDATED" && job.errorCount + job.duplicateCount > 0,
  });
}

/** Past imports, newest first: the member's own, or every import for an Owner or Admin. */
export function useImports(workspaceId: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...scope(identity.id, workspaceId), "list"],
    queryFn: ({ pageParam, signal }) => dataTransferApi.listImports(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}
