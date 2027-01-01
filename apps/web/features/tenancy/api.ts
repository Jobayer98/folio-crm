import type { components } from "@folio/contracts";
import { announceSessionChange, loadSession } from "../auth/public";

export type Schema = components["schemas"];
export type MfaPolicy = Schema["WorkspaceMfaPolicy"];
export type Workspace = Schema["Workspace"];
export type WorkspaceSummary = Schema["WorkspaceSummary"];
export type Membership = Schema["MyMembership"];
export type Identity = Schema["IdentityData"];
export type Member = Schema["Member"];
export type Invitation = Schema["Invitation"];
export type Team = Schema["Team"];
export type TeamMember = Schema["TeamMember"];
export type Department = Schema["Department"];
export type CustomRole = Schema["CustomRole"];
export type BuiltInRoleView = Schema["BuiltInRoleView"];
export type RoleGrant = Schema["RoleGrant"];
export type RecordShare = Schema["RecordShare"];
/** The record kinds a share names, as the share paths spell them. */
export type ShareEntity = "lead" | "contact" | "company" | "deal";
export type Reassignment = Schema["ReassignmentJob"];
export type ReassignmentPreview = Schema["ReassignmentPreview"];
export type ReassignEntity = Reassignment["counts"][number]["entity"];

const messages: Record<string, string> = {
  INVALID_INPUT: "Check the highlighted fields and try again.",
  UNAUTHORIZED: "Your session has ended. Sign in again to continue.",
  FORBIDDEN: "You do not have permission to do this.",
  DEMO_READ_ONLY: "The demo can't be changed. Create your own account to try this.",
  INVALID_CODE: "That code is not correct, or it was used already. Wait for the next one and try again.",
  MFA_SETUP_REQUIRED: "This workspace requires two-step sign-in. Turn it on for your account to continue.",
  OWNER_MFA_NEEDED: "Turn on two-step sign-in for your own account first.",
  DEMO_MEMBER: "This workspace is open to visitors of the demo, who can't use two-step sign-in. It can't be required here.",
  MFA_ALREADY_ON: "Two-step sign-in is already on.",
  MFA_NOT_ON: "Two-step sign-in is off already.",
  MFA_NOT_STARTED: "Start the set-up again to get a new key.",
  WORKSPACE_SUSPENDED: "Folio suspended this workspace. Its Owner can sort this out with Folio.",
  WORKSPACE_LOCKED: "This workspace is read-only until its subscription is paid. Nothing is lost, and you can still read and export.",
  MODULE_NOT_INCLUDED: "Your plan does not include this. An Owner can change the plan under Settings → Billing.",
  ACCESS_NOT_PENDING: "This request was already answered, withdrawn, or its time is over. The page shows how it stands now.",
  ACCESS_NOT_ACTIVE: "This access has ended already. The page shows how it stands now.",
  SEAT_LIMIT: "Every seat of your plan is taken. Remove a member or choose a larger plan, then try again.",
  PLAN_LIMIT: "Your plan has no room for more of these. Remove or pause one, or choose a larger plan.",
  BILLING_OFF: "This server does not use billing.",
  PLAN_NOT_AVAILABLE: "This plan can't be bought right now. Choose another plan.",
  ADDON_NOT_AVAILABLE: "An add-on can't be bought with this plan right now. Close this window and choose again.",
  COUPON_NOT_AVAILABLE: "This coupon can't be used.",
  SUBSCRIPTION_EXISTS: "This workspace already has a subscription. Close this window and change it under Manage payment.",
  NO_SUBSCRIPTION: "There is no subscription yet. Choose a plan first.",
  PAYMENT_PROVIDER_UNAVAILABLE: "The payment provider can't be reached. Try again in a minute.",
  NOT_FOUND: "This item is no longer available. The list has been refreshed.",
  MODEL_INVALID: "Check the highlighted rules and bands and try again.",
  RULE_INVALID: "Check the highlighted settings of the rule and try again.",
  ROUTING_INVALID: "Check the highlighted settings of the routing rule and try again.",
  RULE_LIMIT: "This workspace has 200 rules, the most it can have. Disable one you no longer need.",
  RULE_DISABLED: "This rule is disabled. Copy it to use it again.",
  RULE_NOT_ACTIVE: "The rule isn't active. Activate it and try again.",
  RUN_NOT_FAILED: "This run no longer needs another try. Its latest outcome is shown.",
  AUTHOR_INACTIVE: "This rule's author is no longer an Owner or Admin. Save the rule to take it over, then activate it.",
  WORKSPACE_LIMIT: "You already own as many workspaces as one account can have.",
  REGISTRATION_CLOSED: "New workspaces can't be created right now.",
  IDEMPOTENCY_CONFLICT: "This request was already used. Refresh the page and try again.",
  VERSION_CONFLICT: "Someone changed these settings while you were editing. The latest values are shown.",
  CURRENCY_LOCKED: "The currency can no longer change because deals already use it.",
  RATE_LIMITED: "Too many attempts. Wait a while and try again.",
  UNAVAILABLE: "The service is temporarily unavailable. Try again in a moment.",
  PAYLOAD_TOO_LARGE: "The request is too large.",
  LAST_OWNER: "A workspace needs at least one active Owner. Promote someone else first.",
  MEMBERSHIP_DEACTIVATED: "This member is deactivated. Invite them again to restore access.",
  ACCOUNT_EXISTS: "You already have an account. Sign in to accept the invitation.",
  ALREADY_MEMBER: "This person is already a member of the workspace.",
  INVITATION_NOT_PENDING: "This invitation was already accepted or revoked. The list has been refreshed.",
  INVITATION_INVALID: "This invitation is no longer valid. Ask for a new one.",
  INVITATION_EMAIL_MISMATCH: "This invitation is for another email address. Sign in with that address.",
  SKU_EXISTS: "Another product, perhaps an archived one, already has this SKU.",
  DUPLICATE_NAME: "Another team already has this name.",
  NOT_MANAGER_ROLE: "Only members with the Manager role can manage a team.",
  INACTIVE_MEMBER: "Only active members can join a team.",
  CONFIRMATION_MISMATCH: "The password or the workspace name is not correct.",
  ALREADY_REQUESTED: "Erasure of this workspace is already requested.",
  NOT_REQUESTED: "This workspace is not awaiting erasure. The list has been refreshed.",
  ERASURE_STARTED: "Erasure has started and can no longer be cancelled.",
  TARGET_NOT_ALLOWED: "Choose an active member, other than the one whose records move, who you may assign records to.",
  JOB_RUNNING: "This member's records are already being moved. Wait for that to finish.",
  INVALID_TRANSITION: "This reassignment already changed. Its latest progress is shown.",
  MERGE_NOT_ALLOWED: "These records can't be merged: both must be active and not part of another merge.",
  MERGE_UNDO_CONFLICT: "Something involved in this merge changed since, so it can't be undone automatically.",
  UNDO_EXPIRED: "This merge can no longer be undone.",
  MERGED: "This record was merged into another. Undo the merge to bring it back.",
  EMAIL_IN_USE: "Another active contact already uses this email address.",
  TEAM_IN_DEPARTMENT: "A team you chose is already in another department. Remove it there first.",
  DEPARTMENT_HAS_TEAMS: "This department still has teams. Remove them from it first.",
  GRANT_NOT_ALLOWED: "A permission you chose cannot be given to a custom role, or is wider than your own.",
  ROLE_IN_USE: "Members still hold this role. Give them another role first.",
  ROLE_LIMIT: "This workspace has the most custom roles it can have. Delete one first.",
  SHARE_LIMIT: "This record is shared with the most people and teams it can be. Remove a share first.",
  KEY_LIMIT: "This workspace has 20 active keys, the most it can have. Revoke one you no longer use.",
  WEBHOOK_LIMIT: "This workspace has 10 webhooks, the most it can have. Delete one you no longer use.",
  WEBHOOK_NOT_PAUSED: "This webhook is already running. The latest state is shown.",
  CEILING_NOT_ALLOWED: "Something you chose cannot be given away, or is more than you may do yourself.",
  EXPIRY_TOO_LONG: "A key can last at most one year.",
  RECORD_CLOSED: "This record is archived or merged, so it can't be shared.",
};

/** A failed API call with the server's error code, field errors and request reference. */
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

/**
 * Which failure a read shows. `load`: nothing usable is shown, so the view shows its error state. `refresh`: a
 * background refetch failed on the network, the server (5xx) or the rate limit while data is shown; the data stays and
 * the view adds `RefreshFailure` above it. A refetch the server answers with any other status (403, 404, 409…) is
 * authoritative: the record is gone or no longer readable, so the data is dropped and the view shows its error or
 * not-found state. A session that ended is handled by the session gate.
 */
export function failureScope(query: { data: unknown; isError: boolean; error: unknown }): "none" | "load" | "refresh" {
  if (!query.isError) return "none";
  if (query.data === undefined) return "load";
  const transient = !(query.error instanceof ApiFailure) || query.error.status >= 500 || query.error.status === 429;
  return transient ? "refresh" : "load";
}

/** The request reference of a failure, when the server sent one. */
export function failureReference(error: unknown) {
  return error instanceof ApiFailure ? error.requestId : undefined;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Told how much of a form has left, for an upload that takes a while. */
  onProgress?: (sent: number, total: number) => void;
}

/** As `fetch` for one form, but tells how much of it has left, which `fetch` cannot. */
function send(path: string, headers: Record<string, string>, { method = "POST", signal, onProgress }: RequestOptions, body: FormData) {
  return new Promise<Response>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const stopped = () => new DOMException("The upload was cancelled.", "AbortError");
    if (signal?.aborted) return reject(stopped());
    xhr.open(method, path);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress?.(event.loaded, event.total);
    xhr.onload = () => resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status }));
    xhr.onerror = () => reject(new TypeError("The connection was lost."));
    xhr.onabort = () => reject(stopped());
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    signal?.addEventListener("abort", abort);
    xhr.send(body);
  });
}

async function attempt(path: string, options: RequestOptions) {
  const { method = "GET", body, idempotencyKey, signal } = options;
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    // Same CSRF proof as Identity: an HttpOnly cookie plus the matching header, sent with the same Origin.
    const csrf = await fetch("/api/v1/auth/csrf", { cache: "no-store", credentials: "same-origin", signal });
    if (!csrf.ok) throw new ApiFailure(csrf.status, "UNAVAILABLE");
    const proof: Schema["CsrfResponse"] = await csrf.json();
    // An upload's multipart Content-Type, with its boundary, comes from fetch itself.
    if (!(body instanceof FormData)) headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = proof.data.token;
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  }
  if (options.onProgress && body instanceof FormData) return send(path, headers, options, body);
  return fetch(path, {
    method,
    headers,
    cache: "no-store",
    credentials: "same-origin",
    signal,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
}

/**
 * The one transport for Tenancy calls. A 401 restores the session once (serialized with every tab through the
 * auth feature's lock, so a refresh token is never replayed) and retries; a second 401 is final.
 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await requestResponse(path, options);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

/** As `request`, but answers the successful response itself, for a body that may be a file. */
export async function requestResponse(path: string, options: RequestOptions = {}): Promise<Response> {
  let response = await attempt(path, options);
  if (response.status === 401) {
    // `undefined` when the check itself failed (network, server): that is not proof the session ended.
    const identity = await loadSession({ kind: "restore" }, options.signal ?? new AbortController().signal).catch(
      () => undefined,
    );
    if (identity) response = await attempt(path, options);
    // The session expired: the gate in this tab (and every other tab) learns it and sends the user to sign in.
    else if (identity === null) announceSessionChange({ here: true });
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
  return response;
}

export const tenancyApi = {
  listWorkspaces: (signal?: AbortSignal) =>
    request<Schema["WorkspaceListResponse"]>("/api/v1/workspaces", { signal }).then((r) => r.data),
  createWorkspace: (input: Schema["CreateWorkspaceInput"], idempotencyKey: string) =>
    request<Schema["WorkspaceResponse"]>("/api/v1/workspaces", { method: "POST", body: input, idempotencyKey }).then(
      (r) => r.data,
    ),
  requestErasure: (id: string, input: Schema["RequestErasureInput"]) =>
    request<Schema["ErasureRequestedResponse"]>(`/api/v1/workspaces/${id}/erasure`, { method: "POST", body: input }).then(
      (r) => r.data,
    ),
  cancelErasure: (id: string) => request<void>(`/api/v1/workspaces/${id}/erasure`, { method: "DELETE" }),
  getWorkspace: (id: string, signal?: AbortSignal) =>
    request<Schema["WorkspaceResponse"]>(`/api/v1/workspaces/${id}`, { signal }).then((r) => r.data),
  updateWorkspace: (id: string, input: Schema["UpdateWorkspaceInput"]) =>
    request<Schema["WorkspaceResponse"]>(`/api/v1/workspaces/${id}`, { method: "PATCH", body: input }).then(
      (r) => r.data,
    ),
  getMfaPolicy: (id: string, signal?: AbortSignal) =>
    request<Schema["WorkspaceMfaPolicyResponse"]>(`/api/v1/workspaces/${id}/settings`, { signal }).then((r) => r.data),
  setMfaPolicy: (id: string, requireMfa: boolean) =>
    request<Schema["WorkspaceMfaPolicyResponse"]>(`/api/v1/workspaces/${id}/settings`, { method: "PATCH", body: { requireMfa } }).then((r) => r.data),
  getSuspension: (id: string, signal?: AbortSignal) =>
    request<Schema["WorkspaceSuspensionResponse"]>(`/api/v1/workspaces/${id}/suspension`, { signal }).then((r) => r.data),
  getMyMembership: (id: string, signal?: AbortSignal) =>
    request<Schema["MyMembershipResponse"]>(`/api/v1/workspaces/${id}/me`, { signal }).then((r) => r.data),
  listMembers: (id: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["MemberListResponse"]>(
      `/api/v1/workspaces/${id}/memberships?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      { signal },
    ),
  updateMember: (id: string, membershipId: string, input: Schema["UpdateMembershipInput"]) =>
    request<Schema["MemberResponse"]>(`/api/v1/workspaces/${id}/memberships/${membershipId}`, {
      method: "PATCH",
      body: input,
    }).then((r) => r.data),
  listInvitations: (id: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["InvitationListResponse"]>(
      `/api/v1/workspaces/${id}/invitations?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      { signal },
    ),
  createInvitation: (id: string, input: Schema["CreateInvitationInput"]) =>
    request<Schema["InvitationResponse"]>(`/api/v1/workspaces/${id}/invitations`, { method: "POST", body: input }).then(
      (r) => r.data,
    ),
  resendInvitation: (id: string, invitationId: string) =>
    request<Schema["InvitationResponse"]>(`/api/v1/workspaces/${id}/invitations/${invitationId}/resend`, {
      method: "POST",
    }).then((r) => r.data),
  revokeInvitation: (id: string, invitationId: string) =>
    request<void>(`/api/v1/workspaces/${id}/invitations/${invitationId}`, { method: "DELETE" }),
  previewInvitation: (token: string, signal?: AbortSignal) =>
    request<Schema["InvitationPreviewResponse"]>("/api/v1/invitations/preview", {
      method: "POST",
      body: { token },
      signal,
    }).then((r) => r.data),
  joinInvitation: (input: Schema["JoinInvitationInput"]) =>
    request<Schema["InvitationAcceptanceResponse"]>("/api/v1/invitations/join", { method: "POST", body: input }).then((r) => r.data),
  acceptInvitation: (token: string) =>
    request<Schema["InvitationAcceptanceResponse"]>("/api/v1/invitations/accept", { method: "POST", body: { token } }).then(
      (r) => r.data,
    ),
  listTeams: (id: string, signal?: AbortSignal) =>
    request<Schema["TeamListResponse"]>(`/api/v1/workspaces/${id}/teams`, { signal }).then((r) => r.data),
  createTeam: (id: string, name: string) =>
    request<Schema["TeamResponse"]>(`/api/v1/workspaces/${id}/teams`, { method: "POST", body: { name } }).then(
      (r) => r.data,
    ),
  renameTeam: (id: string, teamId: string, name: string) =>
    request<Schema["TeamResponse"]>(`/api/v1/workspaces/${id}/teams/${teamId}`, { method: "PATCH", body: { name } }).then(
      (r) => r.data,
    ),
  deleteTeam: (id: string, teamId: string) =>
    request<void>(`/api/v1/workspaces/${id}/teams/${teamId}`, { method: "DELETE" }),
  putTeamMember: (id: string, teamId: string, membershipId: string, isManager: boolean) =>
    request<Schema["TeamMemberResponse"]>(`/api/v1/workspaces/${id}/teams/${teamId}/members/${membershipId}`, {
      method: "PUT",
      body: { isManager },
    }).then((r) => r.data),
  removeTeamMember: (id: string, teamId: string, membershipId: string) =>
    request<void>(`/api/v1/workspaces/${id}/teams/${teamId}/members/${membershipId}`, { method: "DELETE" }),
  listDepartments: (id: string, signal?: AbortSignal) =>
    request<Schema["DepartmentListResponse"]>(`/api/v1/workspaces/${id}/departments`, { signal }).then((r) => r.data),
  createDepartment: (id: string, input: Schema["CreateDepartmentInput"]) =>
    request<Schema["DepartmentResponse"]>(`/api/v1/workspaces/${id}/departments`, { method: "POST", body: input }).then((r) => r.data),
  updateDepartment: (id: string, departmentId: string, input: Schema["UpdateDepartmentInput"]) =>
    request<Schema["DepartmentResponse"]>(`/api/v1/workspaces/${id}/departments/${departmentId}`, { method: "PATCH", body: input }).then(
      (r) => r.data,
    ),
  deleteDepartment: (id: string, departmentId: string) =>
    request<void>(`/api/v1/workspaces/${id}/departments/${departmentId}`, { method: "DELETE" }),
  listRoles: (id: string, signal?: AbortSignal) =>
    request<Schema["RoleListResponse"]>(`/api/v1/workspaces/${id}/roles`, { signal }).then((r) => ({ custom: r.data, builtIn: r.builtIn })),
  createRole: (id: string, input: Schema["CreateRoleInput"]) =>
    request<Schema["RoleResponse"]>(`/api/v1/workspaces/${id}/roles`, { method: "POST", body: input }).then((r) => r.data),
  updateRole: (id: string, roleId: string, input: Schema["UpdateRoleInput"]) =>
    request<Schema["RoleResponse"]>(`/api/v1/workspaces/${id}/roles/${roleId}`, { method: "PATCH", body: input }).then((r) => r.data),
  deleteRole: (id: string, roleId: string) => request<void>(`/api/v1/workspaces/${id}/roles/${roleId}`, { method: "DELETE" }),
  listShares: (id: string, entity: ShareEntity, recordId: string, signal?: AbortSignal) =>
    request<Schema["RecordShareListResponse"]>(`/api/v1/workspaces/${id}/shares/${entity}/${recordId}`, { signal }).then((r) => r.data),
  share: (id: string, entity: ShareEntity, recordId: string, input: Schema["ShareRecordInput"]) =>
    request<Schema["RecordShareResponse"]>(`/api/v1/workspaces/${id}/shares/${entity}/${recordId}`, { method: "POST", body: input }).then((r) => r.data),
  revokeShare: (id: string, entity: ShareEntity, recordId: string, shareId: string) =>
    request<void>(`/api/v1/workspaces/${id}/shares/${entity}/${recordId}/${shareId}`, { method: "DELETE" }),
  previewReassignment: (id: string, input: Schema["PreviewReassignmentInput"], signal?: AbortSignal) =>
    request<Schema["ReassignmentPreviewResponse"]>(`/api/v1/workspaces/${id}/reassignments/preview`, { method: "POST", body: input, signal }).then(
      (r) => r.data,
    ),
  createReassignment: (id: string, input: Schema["CreateReassignmentInput"]) =>
    request<Schema["ReassignmentResponse"]>(`/api/v1/workspaces/${id}/reassignments`, { method: "POST", body: input }).then((r) => r.data),
  listReassignments: (id: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["ReassignmentListResponse"]>(
      `/api/v1/workspaces/${id}/reassignments?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      { signal },
    ),
  getReassignment: (id: string, jobId: string, signal?: AbortSignal) =>
    request<Schema["ReassignmentResponse"]>(`/api/v1/workspaces/${id}/reassignments/${jobId}`, { signal }).then((r) => r.data),
  cancelReassignment: (id: string, jobId: string, expectedVersion: number) =>
    request<Schema["ReassignmentResponse"]>(`/api/v1/workspaces/${id}/reassignments/${jobId}/cancel`, {
      method: "POST",
      body: { expectedVersion },
    }).then((r) => r.data),
  resumeReassignment: (id: string, jobId: string, expectedVersion: number) =>
    request<Schema["ReassignmentResponse"]>(`/api/v1/workspaces/${id}/reassignments/${jobId}/resume`, {
      method: "POST",
      body: { expectedVersion },
    }).then((r) => r.data),
};
