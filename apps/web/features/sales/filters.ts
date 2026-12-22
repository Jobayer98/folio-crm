import { ownerConditions, quickFilter, type FilterLeaf } from "../analytics/public";
import { isCustomSort, readColumns, writeColumns } from "../customization/public";
import { pageSizes, type DealFilters, type PageSize } from "./api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Newest deals first. */
export const defaultFilters: DealFilters = {
  q: "",
  pipelineId: "",
  stageId: "",
  state: "",
  owner: "",
  filter: "",
  archived: "false",
  sort: "createdAt",
  direction: "desc",
  limit: 20,
  page: 1,
  columns: [],
};

/** The quick filters cleared: the builder's filter replaces them. */
export const noQuickFilters = { pipelineId: "", stageId: "", state: "", owner: "" } satisfies Partial<DealFilters>;

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): DealFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const id = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : "");
  const owner = params.get("owner") ?? "";
  const q = (params.get("q") ?? "").slice(0, 100);
  const pipelineId = id(params.get("pipelineId"));
  const filter = params.get("filter") ?? "";
  return {
    filter,
    q: q.trim() ? q : "",
    pipelineId,
    // A stage only narrows a chosen pipeline.
    stageId: pipelineId ? id(params.get("stageId")) : "",
    state: pick(params.get("state"), ["", "open", "won", "lost"] as const, ""),
    owner: owner === "unassigned" || UUID.test(owner) ? owner.toLowerCase() : "",
    archived: pick(params.get("archived"), ["false", "true", "all"] as const, "false"),
    sort: isCustomSort(params.get("sort") ?? "") ? (params.get("sort") as DealFilters["sort"]) : pick(params.get("sort"), ["createdAt", "updatedAt", "title", "amount"] as const, "createdAt"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "desc"),
    limit: (pageSizes as readonly number[]).includes(Number(params.get("limit"))) ? (Number(params.get("limit")) as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
    columns: readColumns(params),
    ...(filter ? noQuickFilters : {}),
  };
}

/** Writes only non-default filters, so the plain list has a plain URL. */
export function writeFilters(filters: DealFilters): string {
  const params = new URLSearchParams();
  for (const key of ["q", "pipelineId", "stageId", "state", "owner", "filter", "archived", "sort", "direction", "limit", "page"] as const) {
    if (filters[key] && filters[key] !== defaultFilters[key]) params.set(key, String(filters[key]));
  }
  if (filters.columns.length) params.set("columns", writeColumns(filters.columns));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const isFiltered = (filters: DealFilters) =>
  Boolean(filters.q || filters.filter || filters.pipelineId || filters.stageId || filters.state || filters.owner);

/** The quick filters in use, as the filter builder's conditions. A stage already implies its pipeline. */
export function quickConditions({ pipelineId, stageId, state, owner }: DealFilters): FilterLeaf[] {
  return [
    ...(stageId
      ? [{ field: "stage", operator: "eq", value: stageId } as const]
      : pipelineId
        ? [{ field: "pipeline", operator: "eq", value: pipelineId } as const]
        : []),
    ...(state ? [{ field: "state", operator: "eq", value: state } as const] : []),
    ...ownerConditions(owner),
  ];
}

/** What the list asks for: a list sorted by a custom field goes through the query operation, its quick filters as one filter. */
export const fetchFilters = (filters: DealFilters): DealFilters =>
  isCustomSort(filters.sort) && !filters.filter ? { ...filters, filter: quickFilter(quickConditions(filters)) } : filters;
