import { queryRecords } from "../analytics/public";
import { isCustomSort, type CustomSort } from "../customization/public";
import { personHintParams, type PersonHintInput } from "../customers/public";
import { request, type Schema } from "../tenancy/public";

export type Lead = Schema["Lead"];
export type LeadPage = Schema["LeadListResponse"];
export type LeadStatus = Lead["status"];
export type LeadSource = NonNullable<Lead["source"]>;
export type CreateLeadBody = Schema["CreateLeadInput"];
export type UpdateLeadBody = Schema["UpdateLeadInput"];
export type ConvertLeadBody = Schema["ConvertLeadInput"];
export type LeadConversion = Schema["LeadConversion"];

export const pageSizes = [20, 30, 50] as const;
export type PageSize = (typeof pageSizes)[number];

/** Lead list filters as they appear in the URL (status, owner, source, text, archived). */
export interface LeadFilters {
  q: string;
  /** Selected statuses; empty means every status. */
  status: LeadStatus[];
  owner: string;
  source: LeadSource | "";
  /** Nested conditions from the filter builder, as the address holds them; they replace the quick filters. */
  filter: string;
  archived: "false" | "true" | "all";
  /** A built-in sort, or `custom.<key>` for one of the workspace's own fields. */
  sort: "createdAt" | "updatedAt" | "name" | "score" | CustomSort;
  direction: "asc" | "desc";
  limit: PageSize;
  /** 1-based page number. */
  page: number;
  /** Keys of the workspace's own fields shown as columns, in order. */
  columns: string[];
  /** The open saved view's ID, `all` for the built-in list chosen on purpose, or empty. */
  savedView: string;
}

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/leads`;
const one = (workspaceId: string, leadId: string) => `${base(workspaceId)}/${leadId}`;

/** Only the query operation sorts by custom fields and by score. */
export const sortedByQuery = (sort: LeadFilters["sort"]) => sort === "score" || isCustomSort(sort);

/** Leads through the shared workspace transport: CSRF, session restore, standard errors. */
export const leadsApi = {
  /** With `viewId`, an unchanged saved view: the server applies its filter and sort. */
  list: (workspaceId: string, filters: LeadFilters, signal?: AbortSignal, viewId?: string) => {
    // The quick filters arrive as `filter` (see `fetchFilters`).
    if (viewId || filters.filter || sortedByQuery(filters.sort)) {
      const { filter, q, archived, limit, page, sort, direction } = filters;
      const keys = sort === "name" ? ["firstName", "lastName"] : [sort];
      return queryRecords<LeadPage>(workspaceId, "leads", { filter, q, archived, limit, page, sort: keys.map((field) => ({ field, direction })), viewId }, signal);
    }
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort as string,
      direction: filters.direction,
      archived: filters.archived,
    });
    for (const status of filters.status) params.append("status", status);
    if (filters.q) params.set("q", filters.q);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.source) params.set("source", filters.source);
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<LeadPage>(`${base(workspaceId)}?${params}`, { signal });
  },
  get: (workspaceId: string, leadId: string, signal?: AbortSignal) =>
    request<Schema["LeadResponse"]>(one(workspaceId, leadId), { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateLeadBody) =>
    request<Schema["LeadResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, leadId: string, body: UpdateLeadBody) =>
    request<Schema["LeadResponse"]>(one(workspaceId, leadId), { method: "PATCH", body }).then((r) => r.data),
  assign: (workspaceId: string, lead: Lead, ownerMembershipId: string | null) =>
    request<Schema["LeadResponse"]>(`${one(workspaceId, lead.id)}/assign`, {
      method: "POST",
      body: { expectedVersion: lead.version, ownerMembershipId },
    }).then((r) => r.data),
  transition: (workspaceId: string, lead: Lead, toStatus: LeadStatus, reason?: string) =>
    request<Schema["LeadResponse"]>(`${one(workspaceId, lead.id)}/transition`, {
      method: "POST",
      body: { expectedVersion: lead.version, toStatus, ...(reason === undefined ? {} : { reason }) },
    }).then((r) => r.data),
  archive: (workspaceId: string, lead: Lead) =>
    request<void>(`${one(workspaceId, lead.id)}?expectedVersion=${lead.version}`, { method: "DELETE" }),
  /** One key per conversion attempt, so a repeat after a lost response returns the stored result. */
  convert: (workspaceId: string, leadId: string, body: ConvertLeadBody, idempotencyKey: string) =>
    request<Schema["LeadConversionResponse"]>(`${one(workspaceId, leadId)}/convert`, { method: "POST", body, idempotencyKey }).then(
      (r) => r.data,
    ),
  restore: (workspaceId: string, lead: Lead) =>
    request<Schema["LeadResponse"]>(`${one(workspaceId, lead.id)}/restore`, {
      method: "POST",
      body: { expectedVersion: lead.version },
    }).then((r) => r.data),
};

export type LeadDuplicate = Schema["LeadDuplicate"];

/** Duplicate hints for leads (`findDuplicateLeads`): at most five visible, active look-alike leads. */
export const leadHints = (workspaceId: string, input: PersonHintInput, signal?: AbortSignal) =>
  request<Schema["LeadDuplicatesResponse"]>(`${base(workspaceId)}/duplicates?${personHintParams(input)}`, { signal }).then(
    (r) => r.data,
  );

export type ScoringModel = Schema["ScoringModel"];
export type ScoringModelState = Schema["ScoringModelState"];
export type ScoringModelInput = Pick<Schema["SaveScoringModelInput"], "rules" | "bands">;
export type LeadScore = Schema["LeadScore"];

const scoring = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/scoring-model`;

export const scoringApi = {
  get: (workspaceId: string, signal?: AbortSignal) => request<Schema["ScoringModelStateResponse"]>(scoring(workspaceId), { signal }).then((r) => r.data),
  versions: (workspaceId: string, before: number | undefined, signal?: AbortSignal) =>
    request<Schema["ScoringModelVersionListResponse"]>(`${scoring(workspaceId)}/versions?limit=10${before ? `&before=${before}` : ""}`, { signal }),
  save: (workspaceId: string, expectedVersion: number, model: ScoringModelInput) =>
    request<Schema["ScoringModelResponse"]>(`${scoring(workspaceId)}/versions`, { method: "POST", body: { expectedVersion, ...model } }).then((r) => r.data),
  activate: (workspaceId: string, version: number) =>
    request<Schema["ScoringModelResponse"]>(`${scoring(workspaceId)}/versions/${version}/activate`, { method: "POST" }).then((r) => r.data),
  test: (workspaceId: string, leadId: string, model: ScoringModelInput) =>
    request<Schema["LeadScoreResponse"]>(`${scoring(workspaceId)}/test`, { method: "POST", body: { ...model, leadId } }).then((r) => r.data),
};
