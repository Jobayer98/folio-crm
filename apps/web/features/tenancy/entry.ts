"use client";
import { tenancyApi } from "./api";

type WorkspaceList = Awaited<ReturnType<typeof tenancyApi.listWorkspaces>>;

// The workspace last opened on this device, per account, so signing in returns there instead of asking.
const storageKey = (userId: string) => `folio:last-workspace:${userId}`;

export function rememberWorkspace(userId: string, workspaceId: string) {
  try {
    window.localStorage.setItem(storageKey(userId), workspaceId);
  } catch {
    // Storage is blocked: signing in opens the first workspace.
  }
}

function lastWorkspace(userId: string) {
  try {
    return window.localStorage.getItem(storageKey(userId));
  } catch {
    return null;
  }
}

/** Whether a workspace opens at all: one that waits for its erasure or was suspended shows only a page about that. */
export const canOpen = (workspace: WorkspaceList[number]) => !workspace.erasureRequested && !workspace.suspended;

/** The workspace to go to without asking: the only one that opens, or the only one there is, which then says that it is suspended. */
export function onlyChoice(list: WorkspaceList): WorkspaceList[number] | undefined {
  const open = list.filter(canOpen);
  if (open.length === 1) return open[0];
  return list.length === 1 && !list[0]?.erasureRequested ? list[0] : undefined;
}

// The list fetched to choose the destination, kept for the page it leads to so it is not requested twice.
let handedOver: { userId: string; list: WorkspaceList; at: number } | null = null;

/** The list fetched while signing in, once, and only for the same account within the freshness window. */
export function takeWorkspaceList(userId: string) {
  const entry = handedOver;
  handedOver = null;
  return entry && entry.userId === userId && Date.now() - entry.at < 30_000 ? entry.list : undefined;
}

/**
 * Where a signed-in user starts: onboarding when they have no workspace, otherwise the one last opened on this device,
 * or the first that can be opened. The workspace page lists the choices only when several exist and none can be opened
 * (suspended or awaiting erasure) or the list cannot be loaded, where it offers a retry. The API authorizes the workspace again.
 */
export async function signedInPath(userId: string, signal: AbortSignal): Promise<string> {
  try {
    const list = await tenancyApi.listWorkspaces(signal);
    handedOver = { userId, list, at: Date.now() };
    if (list.length === 0) return "/onboarding";
    const open = list.filter(canOpen);
    const target = open.find((w) => w.id === lastWorkspace(userId)) ?? open[0] ?? onlyChoice(list);
    return target ? `/w/${target.id}` : "/workspaces";
  } catch {
    return "/workspaces";
  }
}
