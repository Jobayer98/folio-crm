import { pageSizes, type CompanyFilters, type ContactFilters, type PageSize } from "./api";

const statuses = ["active", "archived", "all"] as const;
const sorts = ["name", "createdAt", "updatedAt"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const defaultFilters: CompanyFilters = { q: "", owner: "", status: "active", sort: "name", direction: "asc", limit: 20, page: 1 };
export const defaultContactFilters: ContactFilters = { ...defaultFilters, companyId: "" };

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): CompanyFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const owner = params.get("owner") ?? "";
  const q = (params.get("q") ?? "").slice(0, 100);
  return {
    q: q.trim() ? q : "",
    owner: owner === "unassigned" || UUID.test(owner) ? owner.toLowerCase() : "",
    status: pick(params.get("status"), statuses, "active"),
    sort: pick(params.get("sort"), sorts, "name"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "asc"),
    // Strictly 20, 30 or 50: any other value in a pasted URL falls back to 20.
    limit: (pageSizes as readonly number[]).includes(Number(params.get("limit"))) ? (Number(params.get("limit")) as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
  };
}

export function readContactFilters(params: URLSearchParams): ContactFilters {
  const companyId = params.get("companyId") ?? "";
  return { ...readFilters(params), companyId: UUID.test(companyId) ? companyId.toLowerCase() : "" };
}

/** Writes only non-default filters, so the plain list has a plain URL. */
export function writeFilters<F extends CompanyFilters>(filters: F, defaults: F = defaultFilters as F): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(defaults) as Array<keyof F>) {
    if (filters[key] && filters[key] !== defaults[key]) params.set(String(key), String(filters[key]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const isFiltered = (filters: CompanyFilters | ContactFilters) =>
  Boolean(filters.q || filters.owner || ("companyId" in filters && filters.companyId));
