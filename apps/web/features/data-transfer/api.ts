import { request, type Schema } from "../tenancy/public";

export type ImportJob = Schema["ImportJobView"];
export type ImportEntity = ImportJob["entity"];
export type ImportColumn = Schema["ImportColumnMapping"];
export type SaveImportMappingBody = Schema["SaveImportMappingInput"];
export type ImportSummary = Schema["ImportSummary"];
export type ImportRow = Schema["ImportRowView"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/imports`;

export const dataTransferApi = {
  createImport: (workspaceId: string, entity: ImportEntity, file: File, idempotencyKey: string) => {
    const body = new FormData();
    body.set("entity", entity);
    body.set("file", file, file.name);
    return request<Schema["ImportJobResponse"]>(base(workspaceId), { method: "POST", body, idempotencyKey }).then((r) => r.data);
  },
  getImport: (workspaceId: string, jobId: string, signal?: AbortSignal) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}`, { signal }).then((r) => r.data),
  saveMapping: (workspaceId: string, jobId: string, body: SaveImportMappingBody) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}/mapping`, { method: "PUT", body }).then((r) => r.data),
  validateImport: (workspaceId: string, jobId: string, expectedVersion: number) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}/validate`, { method: "POST", body: { expectedVersion } }).then((r) => r.data),
  commitImport: (workspaceId: string, jobId: string, expectedVersion: number) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}/commit`, { method: "POST", body: { expectedVersion } }).then((r) => r.data),
  listImports: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["ImportListResponse"]>(`${base(workspaceId)}?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  importRows: (workspaceId: string, jobId: string, verdict: "ERROR" | "DUPLICATE", signal?: AbortSignal) =>
    request<Schema["ImportRowListResponse"]>(`${base(workspaceId)}/${jobId}/rows?verdict=${verdict}&limit=50`, { signal }),
  issuesHref: (workspaceId: string, jobId: string) => `${base(workspaceId)}/${jobId}/issues.csv`,
  cancelImport: (workspaceId: string, jobId: string, expectedVersion: number) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}/cancel`, { method: "POST", body: { expectedVersion } }).then((r) => r.data),
};
