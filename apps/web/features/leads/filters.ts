import { optionKey } from "@folio/contracts/customization";
import { leadStatuses } from "@folio/contracts/leads";
import { ownerConditions, quickFilter, type FilterLeaf } from "../analytics/public";
import { builtInView, isCustomSort, readColumns, writeColumns, type ListState } from "../customization/public";
import { pageSizes, sortedByQuery, type LeadFilters, type LeadSource, type LeadStatus, type PageSize } from "./api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Newest enquiries first. */
export const defaultFilters: LeadFilters = {
  q: "",
  status: [],
  owner: "",
  source: "",
  filter: "",
  archived: "false",
  sort: "createdAt",
  direction: "desc",
  limit: 20,
  page: 1,
  columns: [],
  savedView: "",
};

/** The quick filters cleared: the builder's filter replaces them. */
export const noQuickFilters = { status: [], owner: "", source: "" } satisfies Partial<LeadFilters>;

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): LeadFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const owner = params.get("owner") ?? "";
  const q = (params.get("q") ?? "").slice(0, 100);
  const status = [...new Set(params.getAll("status"))].filter((value): value is LeadStatus =>
    (leadStatuses as readonly string[]).includes(value),
  );
  const filter = params.get("filter") ?? "";
  return {
    filter,
    q: q.trim() ? q : "",
    status: leadStatuses.filter((value) => status.includes(value)),
    owner: owner === "unassigned" || UUID.test(owner) ? owner.toLowerCase() : "",
    source: optionKey.safeParse(params.get("source")).success ? (params.get("source") as LeadSource) : "",
    archived: pick(params.get("archived"), ["false", "true", "all"] as const, "false"),
    sort: isCustomSort(params.get("sort") ?? "") ? (params.get("sort") as LeadFilters["sort"]) : pick(params.get("sort"), ["createdAt", "updatedAt", "name", "score"] as const, "createdAt"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "desc"),
    limit: (pageSizes as readonly number[]).includes(Number(params.get("limit"))) ? (Number(params.get("limit")) as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
    columns: readColumns(params),
    savedView: params.get("savedView") === builtInView || UUID.test(params.get("savedView") ?? "") ? (params.get("savedView") as string).toLowerCase() : "",
    ...(filter ? noQuickFilters : {}),
  };
}

/** Writes only non-default filters, so the plain list has a plain URL; statuses repeat (`status=NEW&status=CONTACTED`). */
export function writeFilters(filters: LeadFilters): string {
  const params = new URLSearchParams();
  for (const status of filters.status) params.append("status", status);
  for (const key of ["savedView", "q", "owner", "source", "filter", "archived", "sort", "direction", "limit", "page"] as const) {
    if (filters[key] && filters[key] !== defaultFilters[key]) params.set(key, String(filters[key]));
  }
  if (filters.columns.length) params.set("columns", writeColumns(filters.columns));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const isFiltered = (filters: LeadFilters) =>
  Boolean(filters.q || filters.filter || filters.owner || filters.source || filters.status.length);

/** The quick filters in use, as the filter builder's conditions. */
export function quickConditions({ status, owner, source }: LeadFilters): FilterLeaf[] {
  const conditions = ownerConditions(owner);
  if (source) conditions.unshift({ field: "source", operator: "eq", value: source });
  if (status.length === 1) conditions.unshift({ field: "status", operator: "eq", value: status[0] as string });
  if (status.length > 1) conditions.unshift({ field: "status", operator: "in", value: [...status] });
  return conditions;
}

/** What the list asks for: a list sorted by a custom field or by score goes through the query operation, its quick filters as one filter. */
export const fetchFilters = (filters: LeadFilters): LeadFilters =>
  sortedByQuery(filters.sort) && !filters.filter ? { ...filters, filter: quickFilter(quickConditions(filters)) } : filters;


/** The list as a saved view keeps it, quick filters as conditions: the default order (newest first) is no sort, and "name" sorts by last name. */
export function listState(filters: LeadFilters): ListState {
  const sorted = filters.sort !== defaultFilters.sort || filters.direction !== defaultFilters.direction;
  const field = filters.sort === "name" ? "lastName" : filters.sort;
  return { filter: filters.filter || quickFilter(quickConditions(filters)), sort: sorted ? { field, direction: filters.direction } : null, columns: filters.columns };
}

/** A saved view's state as the list's filters; a sort the list cannot show falls back to the default order. */
export function filtersOf(state: ListState, viewId: string, limit: LeadFilters["limit"]): LeadFilters {
  const field = state.sort?.field;
  const sort: LeadFilters["sort"] | null =
    field === "lastName" || field === "firstName" ? "name" : field === "createdAt" || field === "updatedAt" || field === "score" ? field : field && isCustomSort(field) ? field : null;
  return {
    ...defaultFilters,
    limit,
    savedView: viewId,
    filter: state.filter,
    columns: state.columns,
    ...(sort && state.sort ? { sort, direction: state.sort.direction } : {}),
  };
}
