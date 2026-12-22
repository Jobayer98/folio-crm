import type { FieldDescriptor, FilterableEntity, SortKey } from "@folio/contracts/analytics";
import { request, type Schema } from "../tenancy/public";
import { parseFilter } from "./draft";

export const fieldsApi = (workspaceId: string, entity: FilterableEntity, signal?: AbortSignal) =>
  request<Schema["FieldDescriptorsResponse"]>(`/api/v1/workspaces/${workspaceId}/metadata/${entity}/fields`, { signal }).then(
    (r) => r.data as FieldDescriptor[],
  );

/** Up to 10 visible active records of each kind that match the text. */
export const searchApi = (workspaceId: string, q: string, signal?: AbortSignal) =>
  request<Schema["SearchResponse"]>(`/api/v1/workspaces/${workspaceId}/search`, { method: "POST", body: { q }, ...(signal ? { signal } : {}) }).then(
    (r) => r.data,
  );

interface RecordPage {
  /** The filter as it stands in the address. */
  filter: string;
  q: string;
  archived: "false" | "true" | "all";
  sort: SortKey[];
  limit: number;
  page: number;
  /** A saved view the server applies; the list then sends neither its filter nor its sort. */
  viewId?: string | undefined;
}

/**
 * One numbered page of the records a filter matches, in the shape of the entity's list. The filter may come from any
 * link, so the server judges it: one it cannot use fails with `INVALID_FILTER`.
 */
export function queryRecords<T>(workspaceId: string, entity: FilterableEntity, { filter, q, viewId, sort, ...rest }: RecordPage, signal?: AbortSignal) {
  return request<T>(`/api/v1/workspaces/${workspaceId}/${entity}/query`, {
    method: "POST",
    // No filter is sent when a list is only sorted by one of the workspace's own fields, nor when a view brings its own.
    body: viewId
      ? { viewId, ...(q.trim() ? { q: q.trim() } : {}), ...rest }
      : { ...(filter ? { filter: parseFilter(filter) } : {}), ...(q.trim() ? { q: q.trim() } : {}), sort, ...rest },
    ...(signal ? { signal } : {}),
  });
}
