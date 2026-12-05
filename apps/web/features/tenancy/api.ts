import type { components } from "@folio/contracts";
import { loadSession } from "../auth/public";

export type Schema = components["schemas"];
export type Workspace = Schema["Workspace"];
export type WorkspaceSummary = Schema["WorkspaceSummary"];
export type Membership = Schema["MyMembership"];
export type Identity = Schema["IdentityData"];

const messages: Record<string, string> = {
  INVALID_INPUT: "Check the highlighted fields and try again.",
  UNAUTHORIZED: "Your session has ended. Sign in again to continue.",
  FORBIDDEN: "You do not have permission to do this.",
  NOT_FOUND: "This workspace is not available to you.",
  WORKSPACE_LIMIT: "You already own the maximum of 10 workspaces.",
  IDEMPOTENCY_CONFLICT: "This request was already used. Refresh the page and try again.",
  VERSION_CONFLICT: "Someone changed these settings while you were editing. The latest values are shown.",
  CURRENCY_LOCKED: "The currency can no longer change because deals already use it.",
  RATE_LIMITED: "Too many attempts. Wait a while and try again.",
  UNAVAILABLE: "The service is temporarily unavailable. Try again in a moment.",
  PAYLOAD_TOO_LARGE: "The request is too large.",
};

/** A failed API call with the server's error code, field errors and request reference (Platform §J). */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId?: string,
    readonly details: Record<string, string> = {},
  ) {
    super(messages[code] ?? "Something went wrong. Try again.");
  }
}

export function failureMessage(error: unknown) {
  if (error instanceof ApiFailure) return error.message;
  if (error instanceof TypeError) return "Check your connection and try again.";
  return "Something went wrong. Try again.";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

async function attempt(path: string, { method = "GET", body, idempotencyKey, signal }: RequestOptions) {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    // Same CSRF proof as Identity: an HttpOnly cookie plus the matching header, sent with the same Origin.
    const csrf = await fetch("/api/v1/auth/csrf", { cache: "no-store", credentials: "same-origin", signal });
    if (!csrf.ok) throw new ApiFailure(csrf.status, "UNAVAILABLE");
    const proof: Schema["CsrfResponse"] = await csrf.json();
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = proof.data.token;
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  }
  return fetch(path, {
    method,
    headers,
    cache: "no-store",
    credentials: "same-origin",
    signal,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * The one transport for Tenancy calls. A 401 restores the session once (serialized with every tab through the
 * auth feature's lock, so a refresh token is never replayed) and retries; a second 401 is final.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await attempt(path, options);
  if (response.status === 401) {
    const identity = await loadSession({ kind: "restore" }, options.signal ?? new AbortController().signal).catch(
      () => null,
    );
    if (identity) response = await attempt(path, options);
  }
  if (!response.ok) {
    const body: Schema["ApiError"] | null = await response.json().catch(() => null);
    throw new ApiFailure(
      response.status,
      body?.error?.code ?? "UNKNOWN",
      body?.error?.requestId,
      body?.error?.details ?? {},
    );
  }
  return response.json() as Promise<T>;
}

export const tenancyApi = {
  listWorkspaces: (signal?: AbortSignal) =>
    request<Schema["WorkspaceListResponse"]>("/api/v1/workspaces", { signal }).then((r) => r.data),
  createWorkspace: (input: Schema["CreateWorkspaceInput"], idempotencyKey: string) =>
    request<Schema["WorkspaceResponse"]>("/api/v1/workspaces", { method: "POST", body: input, idempotencyKey }).then(
      (r) => r.data,
    ),
  getWorkspace: (id: string, signal?: AbortSignal) =>
    request<Schema["WorkspaceResponse"]>(`/api/v1/workspaces/${id}`, { signal }).then((r) => r.data),
  updateWorkspace: (id: string, input: Schema["UpdateWorkspaceInput"]) =>
    request<Schema["WorkspaceResponse"]>(`/api/v1/workspaces/${id}`, { method: "PATCH", body: input }).then(
      (r) => r.data,
    ),
  getMyMembership: (id: string, signal?: AbortSignal) =>
    request<Schema["MyMembershipResponse"]>(`/api/v1/workspaces/${id}/me`, { signal }).then((r) => r.data),
};
