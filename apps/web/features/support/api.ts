import { request, type Schema } from "../tenancy/public";

export type SupportRequest = Schema["SupportRequest"];
export type SupportRequestSummary = Schema["SupportRequestSummary"];
export type NewSupportRequest = Schema["CreateSupportRequestInput"];
export type SupportAccess = Schema["SupportAccess"];
export type AccessStep = "approve" | "deny" | "end";
type One = Schema["SupportRequestResponse"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/support-requests`;
const accessBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/support-access`;
export const accessApi = {
  list: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["SupportAccessListResponse"]>(`${accessBase(workspaceId)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  decide: (workspaceId: string, id: string, step: AccessStep, note?: string) =>
    request<Schema["SupportAccessResponse"]>(`${accessBase(workspaceId)}/${id}/${step}`, { method: "POST", ...(step === "deny" && { body: { ...(note && { note }) } }) }).then((r) => r.data),
};
export const supportApi = {
  list: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["SupportRequestListResponse"]>(`${base(workspaceId)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  get: (workspaceId: string, id: string, signal?: AbortSignal) => request<One>(`${base(workspaceId)}/${id}`, { signal }).then((r) => r.data),
  create: (workspaceId: string, body: NewSupportRequest) => request<One>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  reply: (workspaceId: string, id: string, message: string) => request<One>(`${base(workspaceId)}/${id}/messages`, { method: "POST", body: { message } }).then((r) => r.data),
  solve: (workspaceId: string, id: string) => request<One>(`${base(workspaceId)}/${id}/solve`, { method: "POST" }).then((r) => r.data),
};
