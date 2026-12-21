import { request, type Schema } from "../tenancy/public";

export type CaptureSource = Schema["CaptureSource"];
export type CaptureSourceDetail = Schema["CaptureSourceDetail"];
export type MappingTestResult = Schema["MappingTestResult"];
export type LeadSubmission = Schema["LeadSubmission"];
export type LeadCaptureHistoryItem = Schema["LeadCaptureHistoryItem"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/capture-sources`;

export const acquisitionApi = {
  sources: (workspaceId: string, connectionId: string, signal?: AbortSignal) =>
    request<Schema["CaptureSourceListResponse"]>(`${base(workspaceId)}?${new URLSearchParams({ connectionId, limit: "100" })}`, { signal }),
  source: (workspaceId: string, sourceId: string, signal?: AbortSignal) =>
    request<Schema["CaptureSourceResponse"]>(`${base(workspaceId)}/${sourceId}`, { signal }).then((r) => r.data),
  create: (workspaceId: string, body: Schema["CreateCaptureSourceInput"], idempotencyKey: string) =>
    request<Schema["CaptureSourceResponse"]>(base(workspaceId), { method: "POST", body, idempotencyKey }).then((r) => r.data),
  update: (workspaceId: string, sourceId: string, body: Schema["UpdateCaptureSourceInput"]) =>
    request<Schema["CaptureSourceResponse"]>(`${base(workspaceId)}/${sourceId}`, { method: "PATCH", body }).then((r) => r.data),
  saveMapping: (workspaceId: string, sourceId: string, body: Schema["SaveCaptureMappingInput"]) =>
    request<Schema["SavedMappingResponse"]>(`${base(workspaceId)}/${sourceId}/mappings`, { method: "POST", body }).then((r) => r.data),
  test: (workspaceId: string, sourceId: string, body: Schema["TestCaptureMappingInput"]) =>
    request<Schema["MappingTestResponse"]>(`${base(workspaceId)}/${sourceId}/mappings/test`, { method: "POST", body }).then((r) => r.data),
  submissions: (workspaceId: string, sourceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["LeadSubmissionListResponse"]>(
      `${base(workspaceId)}/${sourceId}/submissions?${new URLSearchParams({ limit: "10", ...(cursor ? { cursor } : {}) })}`,
      { signal },
    ),
  leadHistory: (workspaceId: string, leadId: string, signal?: AbortSignal) =>
    request<Schema["LeadCaptureHistoryResponse"]>(`/api/v1/workspaces/${workspaceId}/leads/${leadId}/submissions`, { signal }).then((r) => r.data),
  move: (workspaceId: string, sourceId: string, action: "activate" | "pause" | "archive", expectedVersion: number) =>
    request<Schema["CaptureSourceResponse"]>(`${base(workspaceId)}/${sourceId}/${action}`, { method: "POST", body: { expectedVersion } }).then(
      (r) => r.data,
    ),
};
