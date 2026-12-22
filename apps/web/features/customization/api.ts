import { request, type Schema } from "../tenancy/public";

export type OptionSet = Schema["OptionSetView"];
export type Option = Schema["OptionView"];
export type OptionSetPurpose = "LEAD_SOURCE" | "LIFECYCLE_STAGE";

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/option-sets`;
const option = (workspaceId: string, setId: string, key: string) => `${base(workspaceId)}/${setId}/options/${encodeURIComponent(key)}`;

export const customizationApi = {
  optionSets: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["OptionSetListResponse"]>(`${base(workspaceId)}?includeArchived=true`, { signal }).then((r) => r.data),
  addOption: (workspaceId: string, setId: string, body: Schema["AddOptionInput"]) =>
    request<Schema["OptionSetResponse"]>(`${base(workspaceId)}/${setId}/options`, { method: "POST", body }).then((r) => r.data),
  updateOption: (workspaceId: string, setId: string, key: string, body: Schema["UpdateOptionInput"]) =>
    request<Schema["OptionSetResponse"]>(option(workspaceId, setId, key), { method: "PATCH", body }).then((r) => r.data),
  reorderOptions: (workspaceId: string, setId: string, keys: string[]) =>
    request<Schema["OptionSetResponse"]>(`${base(workspaceId)}/${setId}/options/order`, { method: "PUT", body: { keys } }).then((r) => r.data),
  moveOption: (workspaceId: string, setId: string, key: string, action: "archive" | "restore", expectedVersion: number) =>
    request<Schema["OptionSetResponse"]>(`${option(workspaceId, setId, key)}/${action}`, { method: "POST", body: { expectedVersion } }).then(
      (r) => r.data,
    ),
};
