import { type TicketPriority, type TicketSort, ticketPriorities, ticketSorts } from "@folio/contracts/tickets";

export const ticketViews = ["mine", "team", "open", "resolved", "closed"] as const;
export type TicketView = (typeof ticketViews)[number];

export interface TicketFilters {
  view: TicketView;
  /** The empty string is any priority. */
  priority: TicketPriority | "";
  sort: TicketSort;
}

export const defaultFilters: TicketFilters = { view: "mine", priority: "", sort: "newest" };

/** What each view asks the server for. */
const viewQuery: Record<TicketView, Record<string, string>> = {
  mine: { assignee: "mine-or-unassigned" },
  team: { teamId: "mine" },
  open: {},
  resolved: { status: "RESOLVED" },
  closed: { status: "CLOSED" },
};

export const listQuery = ({ view, priority, sort }: TicketFilters): Record<string, string> => ({ ...viewQuery[view], ...(priority ? { priority } : {}), sort });

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T => allowed.find((one) => one === value) ?? fallback;

/** Reads the filters from the URL; anything unknown falls back to the default, so a pasted address never breaks the page. */
export const readFilters = (params: URLSearchParams): TicketFilters => ({
  view: pick(params.get("view"), ticketViews, defaultFilters.view),
  priority: pick<TicketPriority | "">(params.get("priority"), ticketPriorities, ""),
  sort: pick(params.get("sort"), ticketSorts, defaultFilters.sort),
});

/** Only what differs from the default, so the plain list has a plain address. */
export function writeFilters(filters: TicketFilters): string {
  const params = new URLSearchParams();
  for (const key of ["view", "priority", "sort"] as const) if (filters[key] !== defaultFilters[key]) params.set(key, filters[key]);
  const text = params.toString();
  return text ? `?${text}` : "";
}
