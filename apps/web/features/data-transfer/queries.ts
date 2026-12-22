"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { dataTransferApi, type ImportJob } from "./api";

const jobKey = (identity: string, workspaceId: string, jobId: string) =>
  ["identity", identity, "workspace", workspaceId, "imports", jobId] as const;

/** One import job; nothing is fetched without a job ID. */
export function useImportJob(workspaceId: string, jobId: string | null) {
  const { identity } = useSession();
  return useQuery({
    queryKey: jobKey(identity.id, workspaceId, jobId ?? ""),
    queryFn: ({ signal }) => dataTransferApi.getImport(workspaceId, jobId as string, signal),
    enabled: Boolean(jobId),
  });
}

/** Puts a job the server just returned into the cache, so the next step shows it without a refetch. */
export function useRememberJob(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return (job: ImportJob) => client.setQueryData(jobKey(identity.id, workspaceId, job.id), job);
}
