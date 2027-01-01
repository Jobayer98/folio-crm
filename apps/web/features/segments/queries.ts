"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useMembers, useMembership, useSession } from "../tenancy/public";
import { segmentsApi, type Segment, type SegmentCondition, type SegmentEntity } from "./api";

const segmentsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "segments"] as const;

export function useSegments(workspaceId: string, allowed: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...segmentsKey(identity.id, workspaceId), "list"],
    queryFn: ({ signal }) => segmentsApi.list(workspaceId, signal),
    enabled: allowed,
  });
}

/** Apart from the list, so that the segments show at once while their people are counted. */
export function useSegmentCounts(workspaceId: string, allowed: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...segmentsKey(identity.id, workspaceId), "counts"],
    queryFn: async ({ signal }) => new Map((await segmentsApi.counts(workspaceId, signal)).map(({ segmentId, count }) => [segmentId, count])),
    enabled: allowed,
  });
}

const SETTLE_MS = 400;

/** Who meets a condition now, asked once the member stops changing it. `condition` is JSON, or null while unfinished. */
export function useLiveCount(workspaceId: string, entity: SegmentEntity, condition: string | null) {
  const { identity } = useSession();
  const [settled, setSettled] = useState<{ entity: SegmentEntity; condition: string | null }>({ entity, condition });
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled({ entity, condition }), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [entity, condition]);
  const waiting = settled.entity !== entity || settled.condition !== condition;
  const count = useQuery({
    queryKey: [...segmentsKey(identity.id, workspaceId), "count", settled.entity, settled.condition],
    queryFn: ({ signal }) => segmentsApi.count(workspaceId, settled.entity, JSON.parse(settled.condition as string) as SegmentCondition, signal),
    placeholderData: keepPreviousData,
    enabled: settled.condition !== null,
  });
  return { count, counting: waiting || count.isFetching };
}

/** Every segment command. Whatever the answer, the segments and their counts are read again. */
export function useSegmentCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => void client.invalidateQueries({ queryKey: segmentsKey(identity.id, workspaceId) }),
  });
}

/** Deletes a segment, which leaves the list at once. */
export function useSegmentDelete(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = segmentsKey(identity.id, workspaceId);
  return useMutation({
    mutationFn: (segment: Segment) => segmentsApi.delete(workspaceId, segment),
    onSuccess: (_answer, { id }) => client.setQueryData<Segment[]>([...key, "list"], (shown) => shown?.filter((segment) => segment.id !== id)),
    onSettled: () => void client.invalidateQueries({ queryKey: key }),
  });
}

/** Every member by name, those who left too, so that a saved condition can still be named. */
export function useMemberOptions(workspaceId: string) {
  const members = useMembers(workspaceId);
  const me = useMembership(workspaceId).data?.membershipId;
  const options = useMemo(
    () =>
      (members.data?.pages ?? [])
        .flatMap((page) => page.data)
        .map((member) => ({
          value: member.membershipId,
          label: `${member.name}${member.membershipId === me ? " (you)" : ""}`,
          ...(member.status === "ACTIVE" ? {} : { detail: "Deactivated" }),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" })),
    [members.data, me],
  );
  return { options, loading: members.isPending };
}
