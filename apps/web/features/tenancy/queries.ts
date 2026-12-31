"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFailure, tenancyApi, type Reassignment, type Schema, type ShareEntity, type Workspace } from "./api";
import { takeWorkspaceList } from "./entry";
import { useSession } from "./session";

// Query keys always start with the identity, and workspace data also carries the workspace ID, so switching workspace
// or identity can cancel and drop exactly the right entries.
export const keys = {
  workspaces: (userId: string) => ["identity", userId, "workspaces"] as const,
  workspace: (userId: string, id: string) => ["identity", userId, "workspace", id] as const,
  settings: (userId: string, id: string) => ["identity", userId, "workspace", id, "settings"] as const,
  mfaPolicy: (userId: string, id: string) => ["identity", userId, "workspace", id, "mfa-policy"] as const,
  suspension: (userId: string, id: string) => ["identity", userId, "workspace", id, "suspension"] as const,
  membership: (userId: string, id: string) => ["identity", userId, "workspace", id, "membership"] as const,
  members: (userId: string, id: string) => ["identity", userId, "workspace", id, "members"] as const,
  invitations: (userId: string, id: string) => ["identity", userId, "workspace", id, "invitations"] as const,
  teams: (userId: string, id: string) => ["identity", userId, "workspace", id, "teams"] as const,
  departments: (userId: string, id: string) => ["identity", userId, "workspace", id, "departments"] as const,
  roles: (userId: string, id: string) => ["identity", userId, "workspace", id, "roles"] as const,
  reassignments: (userId: string, id: string) => ["identity", userId, "workspace", id, "reassignments"] as const,
  shares: (userId: string, id: string, entity: ShareEntity, recordId: string) =>
    ["identity", userId, "workspace", id, "shares", entity, recordId] as const,
};

/** Polling while a reassignment moves records: a batch of 200 takes about a second. */
const POLL_MS = 1500;
const moving = (job: Reassignment | undefined) => job?.status === "QUEUED" || job?.status === "RUNNING";

export function useWorkspaces() {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.workspaces(identity.id),
    queryFn: ({ signal }) => tenancyApi.listWorkspaces(signal),
    initialData: () => takeWorkspaceList(identity.id),
  });
}

export function useWorkspaceSettings(id: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.settings(identity.id, id),
    queryFn: ({ signal }) => tenancyApi.getWorkspace(id, signal),
  });
}

export function useMembership(id: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.membership(identity.id, id),
    queryFn: ({ signal }) => tenancyApi.getMyMembership(id, signal),
    // A tab that was left open finds out about a changed role or plan when its member comes back to it.
    refetchOnWindowFocus: true,
  });
}

export type ModuleKey = Schema["MyMembership"]["modules"][number];

/** Whether the workspace has the module (BR-OPS-029); false until its membership is known. */
export function useModule(id: string, module: ModuleKey): boolean {
  return useMembership(id).data?.modules.includes(module) ?? false;
}

/**
 * Whether Folio suspended the workspace: the list says so, and to anyone but an Owner so does their membership. When
 * another request of the page is refused for it, the session reads the list again.
 */
export function useSuspended(id: string): boolean {
  const listed = useWorkspaces().data?.find((workspace) => workspace.id === id);
  const { error } = useMembership(id);
  return Boolean(listed?.suspended && !listed.erasureRequested) || (error instanceof ApiFailure && error.code === "WORKSPACE_SUSPENDED");
}

/**
 * Whether the workspace is closed to this member until they set up two-step sign-in (BR-IDN-011). `accepted` once it
 * opens; `reopen` forgets every refused answer of the workspace and asks again.
 */
export function useMfaRefusal(id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const { data, error } = useMembership(id);
  return {
    refused: error instanceof ApiFailure && error.code === "MFA_SETUP_REQUIRED",
    accepted: data !== undefined && error === null,
    reopen: () => void client.resetQueries({ queryKey: keys.workspace(identity.id, id) }),
  };
}

/** The rule itself, for an Owner. */
export function useMfaPolicy(id: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: keys.mfaPolicy(identity.id, id), queryFn: ({ signal }) => tenancyApi.getMfaPolicy(id, signal), staleTime: 0 });
}

export function useSetMfaPolicy(id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (requireMfa: boolean) => tenancyApi.setMfaPolicy(id, requireMfa),
    onSuccess: (policy) => client.setQueryData(keys.mfaPolicy(identity.id, id), policy),
    // Refused: somebody's sign-in or role is not what the page shows.
    onError: () => client.invalidateQueries({ queryKey: keys.mfaPolicy(identity.id, id) }),
  });
}

/** Since when, and who can help. Asked again now and then, so that the workspace opens once it is reactivated. */
export function useSuspension(id: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.suspension(identity.id, id),
    queryFn: ({ signal }) => tenancyApi.getSuspension(id, signal),
    staleTime: 0,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useCreateWorkspace() {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ input, key }: { input: Schema["CreateWorkspaceInput"]; key: string }) =>
      tenancyApi.createWorkspace(input, key),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.workspaces(identity.id) });
    },
  });
}

export function useUpdateWorkspace(id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Schema["UpdateWorkspaceInput"]) => tenancyApi.updateWorkspace(id, input),
    onSuccess: async (workspace: Workspace) => {
      client.setQueryData(keys.settings(identity.id, id), workspace);
      await client.invalidateQueries({ queryKey: keys.workspaces(identity.id) });
    },
  });
}

/**
 * Requests or cancels erasure. Either way the workspace list changes (the switcher flags or unflags it), and every
 * cached read of the workspace is dropped: after a request it is hidden, after a cancel it is readable again.
 */
export function useErasure(id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const settle = async () => {
    client.removeQueries({ queryKey: keys.workspace(identity.id, id) });
    await client.invalidateQueries({ queryKey: keys.workspaces(identity.id) });
  };
  return {
    request: useMutation({
      mutationFn: (input: Schema["RequestErasureInput"]) => tenancyApi.requestErasure(id, input),
      onSuccess: settle,
    }),
    cancel: useMutation({ mutationFn: () => tenancyApi.cancelErasure(id), onSuccess: settle }),
  };
}

/** Every member, page by page (cursor pages of 100; the MVP scale is under 50 members). */
export function useMembers(id: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.members(identity.id, id),
    queryFn: ({ pageParam, signal }) => tenancyApi.listMembers(id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useInvitations(id: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.invitations(identity.id, id),
    queryFn: ({ pageParam, signal }) => tenancyApi.listInvitations(id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export function useTeams(id: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: keys.teams(identity.id, id), queryFn: ({ signal }) => tenancyApi.listTeams(id, signal) });
}

/** Built-in and custom roles; every member reads them. */
export function useRoles(id: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: keys.roles(identity.id, id), queryFn: ({ signal }) => tenancyApi.listRoles(id, signal) });
}

/** Who one record is shared with; read only while the share dialog is open. */
export function useRecordShares(id: string, entity: ShareEntity, recordId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.shares(identity.id, id, entity, recordId),
    queryFn: ({ signal }) => tenancyApi.listShares(id, entity, recordId, signal),
  });
}

/** Shares or ends a share, then reloads the record's share list from the server. */
export function useShareCommand<I, O>(id: string, entity: ShareEntity, recordId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: keys.shares(identity.id, id, entity, recordId) }),
  });
}

export function useDepartments(id: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: keys.departments(identity.id, id), queryFn: ({ signal }) => tenancyApi.listDepartments(id, signal) });
}

/**
 * One mutation hook for the Members, Invitations and Teams screens. After the server confirms (or refuses with a
 * conflict), the affected lists are refetched, so the screen always shows server state.
 */
export function useTenancyCommand<I, O>(id: string, run: (input: I) => Promise<O>, refresh: ReadonlyArray<"members" | "invitations" | "teams" | "departments" | "roles" | "membership">) {
  const { identity } = useSession();
  const client = useQueryClient();
  const reload = () =>
    Promise.all(refresh.map((name) => client.invalidateQueries({ queryKey: keys[name](identity.id, id) })));
  return useMutation({ mutationFn: run, onSettled: reload });
}

/** Recent reassignments, newest first; refreshed while one of them is still moving records. */
export function useReassignments(id: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...keys.reassignments(identity.id, id), "list"],
    queryFn: ({ pageParam, signal }) => tenancyApi.listReassignments(id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: (query) => (query.state.data?.pages.some((page) => page.data.some(moving)) ? POLL_MS * 2 : false),
  });
}

/** One reassignment, refreshed until it ends; nothing is fetched without a job ID. */
export function useReassignment(id: string, jobId: string | null) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...keys.reassignments(identity.id, id), "job", jobId ?? ""],
    queryFn: ({ signal }) => tenancyApi.getReassignment(id, jobId as string, signal),
    enabled: Boolean(jobId),
    refetchInterval: (query) => (moving(query.state.data) ? POLL_MS : false),
  });
}

/** What a reassignment from `source` would move now. Read-only on the server, so it is a query, not a command. */
export function useReassignmentPreview(id: string, source: string, openOnly: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...keys.reassignments(identity.id, id), "preview", source, openOnly],
    queryFn: ({ signal }) => tenancyApi.previewReassignment(id, { sourceMembershipId: source, openOnly }, signal),
    enabled: Boolean(source),
  });
}

/** Starts, cancels or resumes a reassignment; the job, the list, the previews and the members refresh after. */
export function useReassignmentCommand<I>(id: string, run: (input: I) => Promise<Reassignment>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (job) => client.setQueryData([...keys.reassignments(identity.id, id), "job", job.id], job),
    onSettled: () => client.invalidateQueries({ queryKey: keys.reassignments(identity.id, id) }),
  });
}
