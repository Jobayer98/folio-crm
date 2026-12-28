"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";

export const datePresets = [
  { value: "7", label: "last 7 days" },
  { value: "30", label: "last 30 days" },
  { value: "90", label: "last 90 days" },
  { value: "365", label: "last 12 months" },
] as const;
/** The same for dates that are still to come. */
export const datesAhead = [
  { value: "7", label: "next 7 days" },
  { value: "30", label: "next 30 days" },
  { value: "90", label: "next 90 days" },
  { value: "365", label: "next 12 months" },
] as const;
export const pageSizes = [10, 25] as const;
const isDay = (value: string | null): value is string => value !== null && /^\d{4}-\d\d-\d\d$/.test(value);

export interface TableSpec {
  /** Names of the filters with several choices, as the server knows them. */
  filters: readonly string[];
  /** Columns shown unless the address says otherwise, and all that exist. */
  columns: { all: readonly string[]; shown: readonly string[] };
  defaultSort: string;
  sorts: readonly string[];
  /** The date it is filtered by lies ahead, such as a renewal. */
  dateAhead?: boolean;
  defaultSize: (typeof pageSizes)[number];
}
export interface View {
  search: string;
  filters: Readonly<Record<string, readonly string[]>>;
  /** A preset in days, "custom" or "". */
  date: string;
  ahead: boolean;
  from: string;
  to: string;
  sort: string;
  columns: readonly string[];
  page: number;
  size: number;
}

/**
 * How a table is searched, filtered, sorted and laid out, kept in the address: a view can be linked, reloaded and gone
 * back to. Anything in the address that the table does not know is ignored.
 */
export function useView(spec: TableSpec) {
  const query = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // The address follows a moment after a change. A second change in that moment has to build on the first.
  const latest = useRef(query.toString());
  useEffect(() => {
    latest.current = query.toString();
  }, [query]);
  const view = useMemo((): View => {
    const list = (name: string) => (query.get(name) ?? "").split(",").filter(Boolean);
    const date = query.get("date") ?? "";
    const [from, to] = [query.get("from"), query.get("to")];
    const columns = query.has("columns") ? spec.columns.all.filter((key) => list("columns").includes(key)) : [];
    const page = Number(query.get("page"));
    const size = Number(query.get("size"));
    const sort = query.get("sort") ?? "";
    return {
      search: (query.get("search") ?? "").slice(0, 100),
      filters: Object.fromEntries(spec.filters.map((name) => [name, list(name)])),
      date: date === "custom" || datePresets.some(({ value }) => value === date) ? date : "",
      ahead: spec.dateAhead ?? false,
      from: isDay(from) ? from : "",
      to: isDay(to) ? to : "",
      sort: spec.sorts.includes(sort) ? sort : spec.defaultSort,
      columns: columns.length ? columns : spec.columns.shown,
      page: Number.isInteger(page) && page > 0 ? page : 1,
      size: pageSizes.find((known) => known === size) ?? spec.defaultSize,
    };
  }, [query, spec]);

  /** Changes part of the view. Everything but the page itself and the columns starts again at the first page. */
  const change = useCallback(
    (patch: Record<string, string | readonly string[] | number | null>) => {
      const next = new URLSearchParams(latest.current);
      if (Object.keys(patch).some((name) => name !== "page" && name !== "columns")) next.delete("page");
      for (const [name, value] of Object.entries(patch)) {
        const text = Array.isArray(value) ? value.join(",") : String(value ?? "");
        if (text) next.set(name, text);
        else next.delete(name);
      }
      latest.current = next.toString();
      const search = latest.current.replaceAll("%2C", ",");
      router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
    },
    [router, pathname],
  );
  const clear = useCallback(() => change(Object.fromEntries(["search", "date", "from", "to", ...spec.filters].map((name) => [name, null]))), [change, spec]);
  const filtered = Boolean(view.search || view.date || Object.values(view.filters).some((chosen) => chosen.length));
  return { view, change, clear, filtered };
}

/** What the server is asked for: the view without what only the screen knows. Days are whole days in UTC. */
export function viewQuery(view: View, now = new Date()): URLSearchParams {
  const query = new URLSearchParams();
  const put = (name: string, value: string) => value && query.set(name, value);
  put("search", view.search.trim());
  for (const [name, chosen] of Object.entries(view.filters)) put(name, chosen.join(","));
  if (view.date === "custom") {
    put("from", view.from);
    put("to", view.to);
  } else if (view.date) {
    const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
    put("from", day(view.ahead ? 0 : -Number(view.date)));
    if (view.ahead) put("to", day(Number(view.date)));
  }
  put("sort", view.sort);
  return query;
}
