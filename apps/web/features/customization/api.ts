import { request, type Schema } from "../tenancy/public";

export type OptionSet = Schema["OptionSetView"];
export type Option = Schema["OptionView"];
export type OptionSetPurpose = "LEAD_SOURCE" | "LIFECYCLE_STAGE" | "TICKET_CATEGORY";
export type CustomField = Schema["CustomFieldView"];
export type CustomFieldEntity = CustomField["entity"];
export type CustomFieldType = CustomField["type"];
export type CreateCustomFieldBody = Schema["CreateCustomFieldInput"];
export type UpdateCustomFieldBody = Schema["UpdateCustomFieldInput"];
export type Tag = Schema["TagView"];
export type SavedView = Schema["SavedViewView"];
export type CreateSavedViewBody = Schema["CreateSavedViewInput"];
export type UpdateSavedViewBody = Schema["UpdateSavedViewInput"];
export type TagColor = Tag["color"];

const tagsBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/tags`;
const viewsBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/saved-views`;
const fieldsBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/custom-fields`;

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

  customFields: (workspaceId: string, entity: CustomFieldEntity, signal?: AbortSignal) =>
    request<Schema["CustomFieldListResponse"]>(`${fieldsBase(workspaceId)}?entity=${entity}&includeArchived=true`, { signal }).then((r) => r.data),
  createField: (workspaceId: string, body: CreateCustomFieldBody, key: string) =>
    request<Schema["CustomFieldResponse"]>(fieldsBase(workspaceId), { method: "POST", body, idempotencyKey: key }).then((r) => r.data),
  updateField: (workspaceId: string, fieldId: string, body: UpdateCustomFieldBody) =>
    request<Schema["CustomFieldResponse"]>(`${fieldsBase(workspaceId)}/${fieldId}`, { method: "PATCH", body }).then((r) => r.data),
  reorderFields: (workspaceId: string, entity: CustomFieldEntity, fieldIds: string[]) =>
    request<Schema["CustomFieldListResponse"]>(`${fieldsBase(workspaceId)}/order`, { method: "PUT", body: { entity, fieldIds } }).then((r) => r.data),
  moveField: (workspaceId: string, field: CustomField, action: "archive" | "restore") =>
    request<Schema["CustomFieldResponse"]>(`${fieldsBase(workspaceId)}/${field.id}/${action}`, { method: "POST", body: { expectedVersion: field.version } }).then(
      (r) => r.data,
    ),

  tags: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["TagListResponse"]>(`${tagsBase(workspaceId)}?includeArchived=true`, { signal }).then((r) => r.data),
  createTag: (workspaceId: string, body: Schema["CreateTagInput"]) =>
    request<Schema["TagResponse"]>(tagsBase(workspaceId), { method: "POST", body }).then((r) => r.data),
  updateTag: (workspaceId: string, tagId: string, body: Schema["UpdateTagInput"]) =>
    request<Schema["TagResponse"]>(`${tagsBase(workspaceId)}/${tagId}`, { method: "PATCH", body }).then((r) => r.data),
  savedViews: (workspaceId: string, entity: CustomFieldEntity, signal?: AbortSignal) =>
    request<Schema["SavedViewListResponse"]>(`${viewsBase(workspaceId)}?entity=${entity}`, { signal }).then((r) => r.data),
  createView: (workspaceId: string, body: CreateSavedViewBody) =>
    request<Schema["SavedViewResponse"]>(viewsBase(workspaceId), { method: "POST", body }).then((r) => r.data),
  updateView: (workspaceId: string, viewId: string, body: UpdateSavedViewBody) =>
    request<Schema["SavedViewResponse"]>(`${viewsBase(workspaceId)}/${viewId}`, { method: "PATCH", body }).then((r) => r.data),
  deleteView: (workspaceId: string, view: SavedView) =>
    request<void>(`${viewsBase(workspaceId)}/${view.id}?expectedVersion=${view.version}`, { method: "DELETE" }),
  setDefaultView: (workspaceId: string, entity: CustomFieldEntity, savedViewId: string | null) =>
    request<Schema["DefaultViewResponse"]>(`/api/v1/workspaces/${workspaceId}/me/default-views/${entity}`, { method: "PUT", body: { savedViewId } }).then(
      (r) => r.data,
    ),
  archiveTag: (workspaceId: string, tag: Tag) =>
    request<Schema["TagResponse"]>(`${tagsBase(workspaceId)}/${tag.id}/archive`, { method: "POST", body: { expectedVersion: tag.version } }).then((r) => r.data),
};
