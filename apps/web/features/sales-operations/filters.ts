import { pageSizes, type PageSize, type ProductFilters } from "./api";

export const defaultFilters: ProductFilters = { q: "", status: "active", sort: "name", direction: "asc", limit: 20, page: 1 };

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): ProductFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const q = (params.get("q") ?? "").slice(0, 100);
  const limit = Number(params.get("limit"));
  return {
    q: q.trim() ? q : "",
    status: pick(params.get("status"), ["active", "archived", "all"] as const, "active"),
    sort: pick(params.get("sort"), ["name", "sku", "unitPrice"] as const, "name"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "asc"),
    limit: (pageSizes as readonly number[]).includes(limit) ? (limit as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
  };
}

/** Writes only non-default filters, so the plain list has a plain URL. */
export function writeFilters(filters: ProductFilters): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(defaultFilters) as Array<keyof ProductFilters>) {
    if (filters[key] !== defaultFilters[key]) params.set(key, String(filters[key]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}
