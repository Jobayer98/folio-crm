import type { FieldDescriptor, FilterableEntity, SortKey } from "@folio/contracts/analytics";
import { request, type Schema } from "../tenancy/public";
import { parseFilter } from "./draft";

export const fieldsApi = (workspaceId: string, entity: FilterableEntity, signal?: AbortSignal) =>
  request<Schema["FieldDescriptorsResponse"]>(`/api/v1/workspaces/${workspaceId}/metadata/${entity}/fields`, { signal }).then(
    (r) => r.data as FieldDescriptor[],
  );

interface RecordPage {
  /** The filter as it stands in the address. */
  filter: string;
  q: string;
  archived: "false" | "true" | "all";
  sort: SortKey[];
  limit: number;
  page: number;
}

/**
 * One numbered page of the records a filter matches, in the shape of the entity's list. The filter may come from any
 * link, so the server judges it: one it cannot use fails with `INVALID_FILTER`.
 */
export function queryRecords<T>(workspaceId: string, entity: FilterableEntity, { filter, q, ...rest }: RecordPage, signal?: AbortSignal) {
  return request<T>(`/api/v1/workspaces/${workspaceId}/${entity}/query`, {
    method: "POST",
    body: { filter: parseFilter(filter), ...(q.trim() ? { q: q.trim() } : {}), ...rest },
    ...(signal ? { signal } : {}),
  });
}
