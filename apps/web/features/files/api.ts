import type { FileParentPath } from "@folio/contracts/files";
import { request, type Schema } from "../tenancy/public";

export type StoredFile = Schema["StoredFileView"];
export type FilePage = Schema["FileListResponse"];

/** The record whose files are shown, as the paths name it. */
export interface RecordRef {
  type: FileParentPath;
  id: string;
}

const root = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}`;
const one = (workspaceId: string, fileId: string) => `${root(workspaceId)}/files/${fileId}`;

export const filesApi = {
  list: (workspaceId: string, record: RecordRef, cursor: string | null, signal?: AbortSignal) =>
    request<FilePage>(`${root(workspaceId)}/${record.type}/${record.id}/files${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  /** Attaches one file. The same `key` after a lost answer finds the file that was attached. */
  upload: (workspaceId: string, record: RecordRef, file: File, key: string, signal: AbortSignal, onProgress: (sent: number, total: number) => void) => {
    const body = new FormData();
    body.append("file", file, file.name);
    return request<Schema["FileResponse"]>(`${root(workspaceId)}/${record.type}/${record.id}/files`, { method: "POST", body, idempotencyKey: key, signal, onProgress }).then((r) => r.data);
  },
  rename: (workspaceId: string, file: StoredFile, name: string) =>
    request<Schema["FileResponse"]>(one(workspaceId, file.id), { method: "PATCH", body: { expectedVersion: file.version, name } }).then((r) => r.data),
  remove: (workspaceId: string, file: StoredFile) => request<void>(`${one(workspaceId, file.id)}?expectedVersion=${file.version}`, { method: "DELETE" }),
  checkAgain: (workspaceId: string, file: StoredFile) => request<Schema["FileResponse"]>(`${one(workspaceId, file.id)}/rescan`, { method: "POST" }).then((r) => r.data),
  /** Where the browser fetches the file from; the server always sends it as a download. */
  href: (workspaceId: string, file: StoredFile) => `${one(workspaceId, file.id)}/content`,
  usage: (workspaceId: string, signal?: AbortSignal) => request<Schema["StorageUsageResponse"]>(`${root(workspaceId)}/files/usage`, { signal }).then((r) => r.data),
};
