import { optionKey } from "@folio/contracts/customization";
import { ownerConditions, quickFilter, type FilterLeaf } from "../analytics/public";
import { isCustomSort, readColumns } from "../customization/public";
import { pageSizes, type CompanyFilters, type ContactFilters, type PageSize } from "./api";

const statuses = ["active", "archived", "all"] as const;
const sorts = ["name", "createdAt", "updatedAt"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const defaultFilters: CompanyFilters = { q: "", owner: "", lifecycleStage: "", filter: "", status: "active", sort: "name", direction: "asc", limit: 20, page: 1, columns: [] };
export const defaultContactFilters: ContactFilters = { ...defaultFilters, companyId: "" };

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): CompanyFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const owner = params.get("owner") ?? "";
  const stage = params.get("lifecycleStage") ?? "";
  const q = (params.get("q") ?? "").slice(0, 100);
  const filter = params.get("filter") ?? "";
  return {
    filter,
    q: q.trim() ? q : "",
    // The builder's filter replaces the quick filters.
    owner: !filter && (owner === "unassigned" || UUID.test(owner)) ? owner.toLowerCase() : "",
    lifecycleStage: !filter && (stage === "none" || optionKey.safeParse(stage).success) ? stage : "",
    status: pick(params.get("status"), statuses, "active"),
    sort: isCustomSort(params.get("sort") ?? "") ? (params.get("sort") as CompanyFilters["sort"]) : pick(params.get("sort"), sorts, "name"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "asc"),
    // Strictly 20, 30 or 50: any other value in a pasted URL falls back to 20.
    limit: (pageSizes as readonly number[]).includes(Number(params.get("limit"))) ? (Number(params.get("limit")) as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
    columns: readColumns(params),
  };
}

export function readContactFilters(params: URLSearchParams): ContactFilters {
  const companyId = params.get("companyId") ?? "";
  const filters = readFilters(params);
  return { ...filters, companyId: !filters.filter && UUID.test(companyId) ? companyId.toLowerCase() : "" };
}

/** Writes only non-default filters, so the plain list has a plain URL. */
export function writeFilters<F extends CompanyFilters>(filters: F, defaults: F = defaultFilters as F): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(defaults) as Array<keyof F>) {
    const value = filters[key];
    // Columns are a list, written as `columns=badge,interest` and left out when none are chosen.
    if (Array.isArray(value) ? value.length > 0 : value && value !== defaults[key]) params.set(String(key), String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const isFiltered = (filters: CompanyFilters | ContactFilters) =>
  Boolean(filters.q || filters.filter || filters.owner || filters.lifecycleStage || ("companyId" in filters && filters.companyId));

/** The quick filters in use, as the filter builder's conditions. */
export const quickConditions = (filters: CompanyFilters | ContactFilters): FilterLeaf[] => [
  ...ownerConditions(filters.owner),
  ...(filters.lifecycleStage === "none"
    ? [{ field: "lifecycleStage", operator: "isNull", value: true } as const]
    : filters.lifecycleStage
      ? [{ field: "lifecycleStage", operator: "eq", value: filters.lifecycleStage } as const]
      : []),
  ...("companyId" in filters && filters.companyId ? [{ field: "company", operator: "eq", value: filters.companyId } as const] : []),
];

/** What a list asks for: a list sorted by a custom field goes through the query operation, its quick filters as one filter. */
export const fetchFilters = <F extends CompanyFilters | ContactFilters>(filters: F): F =>
  isCustomSort(filters.sort) && !filters.filter ? { ...filters, filter: quickFilter(quickConditions(filters)) } : filters;
