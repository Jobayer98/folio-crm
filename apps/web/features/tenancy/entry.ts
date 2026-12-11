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
 * or the first that can be opened. The workspace page lists the choices only when none can be opened (all awaiting
 * erasure) or the list cannot be loaded, where it offers a retry. The API authorizes the workspace again.
 */
export async function signedInPath(userId: string, signal: AbortSignal): Promise<string> {
  try {
    const list = await tenancyApi.listWorkspaces(signal);
    handedOver = { userId, list, at: Date.now() };
    if (list.length === 0) return "/onboarding";
    const open = list.filter((w) => !w.erasureRequested);
    const target = open.find((w) => w.id === lastWorkspace(userId)) ?? open[0];
    return target ? `/w/${target.id}` : "/workspaces";
  } catch {
    return "/workspaces";
  }
}
