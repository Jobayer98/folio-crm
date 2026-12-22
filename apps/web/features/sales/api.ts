import { queryRecords } from "../analytics/public";
import { isCustomSort, type CustomSort } from "../customization/public";
import { request, type Schema } from "../tenancy/public";

export type Pipeline = Schema["Pipeline"];
export type Stage = Schema["Stage"];
export type StageCategory = Stage["category"];
export type CreatePipelineBody = Schema["CreatePipelineInput"];
export type CreateStageBody = Omit<Schema["CreateStageInput"], "expectedVersion">;
export type UpdateStageBody = Omit<Schema["UpdateStageInput"], "expectedVersion">;

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/pipelines`;
const one = (workspaceId: string, pipelineId: string) => `${base(workspaceId)}/${pipelineId}`;
const stage = (workspaceId: string, pipelineId: string, stageId: string) => `${one(workspaceId, pipelineId)}/stages/${stageId}`;

/**
 * Pipelines and stages through the shared workspace transport: CSRF, session restore, standard errors.
 * Every stage command sends the pipeline's version, which guards the pipeline and all its stages.
 */
export const pipelinesApi = {
  list: (workspaceId: string, includeArchived: boolean, signal?: AbortSignal) =>
    request<Schema["PipelineListResponse"]>(`${base(workspaceId)}${includeArchived ? "?includeArchived=true" : ""}`, { signal }).then(
      (r) => r.data,
    ),
  create: (workspaceId: string, body: CreatePipelineBody) =>
    request<Schema["PipelineResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  rename: (workspaceId: string, pipeline: Pipeline, name: string) =>
    request<Schema["PipelineResponse"]>(one(workspaceId, pipeline.id), {
      method: "PATCH",
      body: { expectedVersion: pipeline.version, name },
    }).then((r) => r.data),
  archive: (workspaceId: string, pipeline: Pipeline) =>
    request<void>(`${one(workspaceId, pipeline.id)}?expectedVersion=${pipeline.version}`, { method: "DELETE" }),
  restore: (workspaceId: string, pipeline: Pipeline) =>
    request<Schema["PipelineResponse"]>(`${one(workspaceId, pipeline.id)}/restore`, {
      method: "POST",
      body: { expectedVersion: pipeline.version },
    }).then((r) => r.data),
  createStage: (workspaceId: string, pipeline: Pipeline, body: CreateStageBody) =>
    request<Schema["PipelineResponse"]>(`${one(workspaceId, pipeline.id)}/stages`, {
      method: "POST",
      body: { expectedVersion: pipeline.version, ...body },
    }).then((r) => r.data),
  updateStage: (workspaceId: string, pipeline: Pipeline, stageId: string, body: UpdateStageBody) =>
    request<Schema["PipelineResponse"]>(stage(workspaceId, pipeline.id, stageId), {
      method: "PATCH",
      body: { expectedVersion: pipeline.version, ...body },
    }).then((r) => r.data),
  archiveStage: (workspaceId: string, pipeline: Pipeline, stageId: string) =>
    request<void>(`${stage(workspaceId, pipeline.id, stageId)}?expectedVersion=${pipeline.version}`, { method: "DELETE" }),
  restoreStage: (workspaceId: string, pipeline: Pipeline, stageId: string) =>
    request<Schema["PipelineResponse"]>(`${stage(workspaceId, pipeline.id, stageId)}/restore`, {
      method: "POST",
      body: { expectedVersion: pipeline.version },
    }).then((r) => r.data),
};

export type Deal = Schema["Deal"];
export type DealPage = Schema["DealListResponse"];
export type DealContact = Schema["DealContact"];
export type DealHistoryEntry = Schema["DealHistoryEntry"];
export type DealHistoryPage = Schema["DealHistoryResponse"];
export type CreateDealBody = Schema["CreateDealInput"];
export type UpdateDealBody = Schema["UpdateDealInput"];
export type MoveDealBody = Omit<Schema["MoveDealInput"], "expectedVersion">;
export type Board = Schema["Board"];
export type BoardColumn = Schema["BoardColumn"];
export type BoardDeal = Schema["BoardDeal"];
/** The cards above (afterDealId) and below (beforeDealId) a new place in a column. */
export type Neighbours = { afterDealId?: string; beforeDealId?: string };
/** What a command on a deal needs: its ID and the version the client last saw. */
export type DealRef = Pick<Deal, "id" | "version">;

export const pageSizes = [20, 30, 50] as const;
export type PageSize = (typeof pageSizes)[number];

/** Deal list filters as they appear in the URL (pipeline, stage, state, owner, text, archived). */
export interface DealFilters {
  q: string;
  pipelineId: string;
  stageId: string;
  state: "" | "open" | "won" | "lost";
  owner: string;
  /** Nested conditions from the filter builder, as the address holds them; they replace the quick filters. */
  filter: string;
  archived: "false" | "true" | "all";
  /** A built-in sort, or `custom.<key>` for one of the workspace's own fields. */
  sort: "createdAt" | "updatedAt" | "title" | "amount" | CustomSort;
  direction: "asc" | "desc";
  limit: PageSize;
  /** 1-based page number. */
  page: number;
  /** Keys of the workspace's own fields shown as columns, in order. */
  columns: string[];
  /** The open saved view's ID, `all` for the built-in list chosen on purpose, or empty. */
  savedView: string;
}

const deals = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/deals`;
const deal = (workspaceId: string, dealId: string) => `${deals(workspaceId)}/${dealId}`;

/** Deals through the shared workspace transport. Every command sends the deal's version. */
export const dealsApi = {
  /** With `viewId`, an unchanged saved view: the server applies its filter and sort. */
  list: (workspaceId: string, filters: DealFilters, signal?: AbortSignal, viewId?: string) => {
    // Only the query operation sorts by custom fields; the quick filters arrive as `filter` (see `fetchFilters`).
    if (viewId || filters.filter || isCustomSort(filters.sort)) {
      const { filter, q, archived, limit, page, sort, direction } = filters;
      // Filtered deals cannot be sorted by their last change, which no column offers either.
      const field = sort === "updatedAt" ? "createdAt" : sort;
      return queryRecords<DealPage>(workspaceId, "deals", { filter, q, archived, limit, page, sort: [{ field, direction }], viewId }, signal);
    }
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort as string,
      direction: filters.direction,
      archived: filters.archived,
    });
    for (const key of ["q", "pipelineId", "stageId", "state", "owner"] as const) {
      if (filters[key]) params.set(key, filters[key]);
    }
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<DealPage>(`${deals(workspaceId)}?${params}`, { signal });
  },
  get: (workspaceId: string, dealId: string, signal?: AbortSignal) =>
    request<Schema["DealResponse"]>(deal(workspaceId, dealId), { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateDealBody) =>
    request<Schema["DealResponse"]>(deals(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, dealId: string, body: UpdateDealBody) =>
    request<Schema["DealResponse"]>(deal(workspaceId, dealId), { method: "PATCH", body }).then((r) => r.data),
  archive: (workspaceId: string, target: Deal) =>
    request<void>(`${deal(workspaceId, target.id)}?expectedVersion=${target.version}`, { method: "DELETE" }),
  restore: (workspaceId: string, target: Deal) =>
    request<Schema["DealResponse"]>(`${deal(workspaceId, target.id)}/restore`, {
      method: "POST",
      body: { expectedVersion: target.version },
    }).then((r) => r.data),
  putContact: (workspaceId: string, target: Deal, contactId: string, isPrimary: boolean, relationshipLabel: string | null) =>
    request<Schema["DealResponse"]>(`${deal(workspaceId, target.id)}/contacts/${contactId}`, {
      method: "PUT",
      body: { expectedVersion: target.version, isPrimary, relationshipLabel },
    }).then((r) => r.data),
  /** `moveDeal`: an Open target moves the deal; a Won or Lost target closes it. */
  move: (workspaceId: string, target: DealRef, body: MoveDealBody) =>
    request<Schema["DealResponse"]>(`${deal(workspaceId, target.id)}/move`, {
      method: "POST",
      body: { expectedVersion: target.version, ...body },
    }).then((r) => r.data),
  /** `reorderDeal`: a new place within the deal's own stage. */
  reorder: (workspaceId: string, target: DealRef, neighbours: Neighbours) =>
    request<Schema["DealResponse"]>(`${deal(workspaceId, target.id)}/reorder`, {
      method: "POST",
      body: { expectedVersion: target.version, ...neighbours },
    }).then((r) => r.data),
  reopen: (workspaceId: string, target: DealRef, targetStageId: string) =>
    request<Schema["DealResponse"]>(`${deal(workspaceId, target.id)}/reopen`, {
      method: "POST",
      body: { expectedVersion: target.version, targetStageId },
    }).then((r) => r.data),
  removeContact: (workspaceId: string, target: Deal, contactId: string) =>
    request<void>(`${deal(workspaceId, target.id)}/contacts/${contactId}?expectedVersion=${target.version}`, { method: "DELETE" }),
  history: (workspaceId: string, dealId: string, cursor: string | null, signal?: AbortSignal) =>
    request<DealHistoryPage>(`${deal(workspaceId, dealId)}/history?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {
      signal,
    }),
};

/** The board (`getBoard`): every column, or one column's next page. */
export const boardApi = {
  get: (
    workspaceId: string,
    pipelineId: string,
    options: { owner?: string; stageId?: string; state?: "won" | "lost"; cursor?: string },
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams();
    for (const key of ["owner", "stageId", "state", "cursor"] as const) {
      const value = options[key];
      if (value) params.set(key, value);
    }
    const query = params.size ? `?${params}` : "";
    return request<Schema["BoardResponse"]>(`${base(workspaceId)}/${pipelineId}/board${query}`, { signal }).then((r) => r.data);
  },
};
