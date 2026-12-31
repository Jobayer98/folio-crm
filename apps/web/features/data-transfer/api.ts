import { parseFilter } from "../analytics/public";
import { request, requestResponse, type Schema } from "../tenancy/public";

export type ImportJob = Schema["ImportJobView"];
export type ImportEntity = ImportJob["entity"];
export type ImportColumn = Schema["ImportColumnMapping"];
export type SaveImportMappingBody = Schema["SaveImportMappingInput"];
export type ImportSummary = Schema["ImportSummary"];
export type ExportJob = Schema["ExportJobView"];
/** A record list a member can export; the team report is exported from its own page. */
export type ExportEntity = Exclude<ExportJob["entity"], "TEAM_REPORT">;
/** The period and team a team report export covers. */
export type ExportedReport = Schema["ExportReport"];

/** A list as it is shown, in the address's terms: the filter as JSON text, the search, the archived rule and the sort. */
export interface ExportedList {
  filter: string;
  q: string;
  archived: "false" | "true" | "all";
  sort: { field: string; direction: "asc" | "desc" } | null;
}

/** A small list's file, or the job preparing a large one. */
export type ExportResult = { kind: "file"; blob: Blob; fileName: string } | { kind: "job"; job: ExportJob };

const fileNameOf = (response: Response, fallback: string) => /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? fallback;
export type ImportRow = Schema["ImportRowView"];

/** The generated type of `filter` is an empty object, so a list's filter tree is given as it is. */
async function startExport(workspaceId: string, body: Omit<Schema["CreateExportInput"], "filter"> & { filter?: unknown }): Promise<ExportResult> {
  const response = await requestResponse(`/api/v1/workspaces/${workspaceId}/exports`, { method: "POST", body });
  if (response.status === 202) return { kind: "job", job: ((await response.json()) as Schema["ExportJobResponse"]).data };
  return { kind: "file", blob: await response.blob(), fileName: fileNameOf(response, "export.csv") };
}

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
  createExport: async (workspaceId: string, entity: ExportEntity, list: ExportedList, columns: string[]): Promise<ExportResult> => {
    const body = {
      entity,
      columns,
      ...(list.filter ? { filter: parseFilter(list.filter) } : {}),
      ...(list.q.trim() ? { q: list.q.trim() } : {}),
      archived: list.archived,
      ...(list.sort ? { sort: [list.sort] } : {}),
    };
    return startExport(workspaceId, body);
  },
  exportTeamReport: (workspaceId: string, report: ExportedReport, columns: string[]) =>
    startExport(workspaceId, { entity: "TEAM_REPORT", columns, report }),
  listExports: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["ExportListResponse"]>(`/api/v1/workspaces/${workspaceId}/exports?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  exportFileHref: (workspaceId: string, exportId: string) => `/api/v1/workspaces/${workspaceId}/exports/${exportId}/file`,
  cancelImport: (workspaceId: string, jobId: string, expectedVersion: number) =>
    request<Schema["ImportJobResponse"]>(`${base(workspaceId)}/${jobId}/cancel`, { method: "POST", body: { expectedVersion } }).then((r) => r.data),
};
