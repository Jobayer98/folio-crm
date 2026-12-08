import { pageSizes, type DealFilters, type PageSize } from "./api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Newest deals first. */
export const defaultFilters: DealFilters = {
  q: "",
  pipelineId: "",
  stageId: "",
  state: "",
  owner: "",
  archived: "false",
  sort: "createdAt",
  direction: "desc",
  limit: 20,
  page: 1,
};

/** Reads filters from the URL; anything unknown falls back to the default, so a pasted URL never breaks the page. */
export function readFilters(params: URLSearchParams): DealFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  const id = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : "");
  const owner = params.get("owner") ?? "";
  const q = (params.get("q") ?? "").slice(0, 100);
  const pipelineId = id(params.get("pipelineId"));
  return {
    q: q.trim() ? q : "",
    pipelineId,
    // A stage only narrows a chosen pipeline.
    stageId: pipelineId ? id(params.get("stageId")) : "",
    state: pick(params.get("state"), ["", "open", "won", "lost"] as const, ""),
    owner: owner === "unassigned" || UUID.test(owner) ? owner.toLowerCase() : "",
    archived: pick(params.get("archived"), ["false", "true", "all"] as const, "false"),
    sort: pick(params.get("sort"), ["createdAt", "updatedAt", "title", "amount"] as const, "createdAt"),
    direction: pick(params.get("direction"), ["asc", "desc"] as const, "desc"),
    limit: (pageSizes as readonly number[]).includes(Number(params.get("limit"))) ? (Number(params.get("limit")) as PageSize) : 20,
    page: /^[1-9][0-9]{0,4}$/.test(params.get("page") ?? "") ? Math.min(Number(params.get("page")), 10000) : 1,
  };
}

/** Writes only non-default filters, so the plain list has a plain URL. */
export function writeFilters(filters: DealFilters): string {
  const params = new URLSearchParams();
  for (const key of ["q", "pipelineId", "stageId", "state", "owner", "archived", "sort", "direction", "limit", "page"] as const) {
    if (filters[key] && filters[key] !== defaultFilters[key]) params.set(key, String(filters[key]));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const isFiltered = (filters: DealFilters) =>
  Boolean(filters.q || filters.pipelineId || filters.stageId || filters.state || filters.owner);
