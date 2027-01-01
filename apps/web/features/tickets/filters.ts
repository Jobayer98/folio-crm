import { type TicketPriority, type TicketSort, type TicketStatusFilter, ticketPriorities, ticketSorts, ticketStatusFilters } from "@folio/contracts/tickets";
import { isRecordId } from "../../lib/record-id";

export const ticketViews = ["mine", "team", "open", "resolved", "closed"] as const;
export type TicketView = (typeof ticketViews)[number];

/** The empty string is any. */
export interface TicketFilters {
  status: TicketStatusFilter;
  priority: TicketPriority | "";
  /** `me`, `unassigned`, `mine-or-unassigned` or a member. */
  assignee: string;
  /** `mine` or a team. */
  team: string;
  sort: TicketSort;
}
type ViewFilters = Pick<TicketFilters, "status" | "assignee" | "team">;

/** What each view chooses; the filters beside it then show the same. */
export const viewFilters: Record<TicketView, ViewFilters> = {
  mine: { status: "ACTIVE", assignee: "mine-or-unassigned", team: "" },
  team: { status: "ACTIVE", assignee: "", team: "mine" },
  open: { status: "ACTIVE", assignee: "", team: "" },
  resolved: { status: "RESOLVED", assignee: "", team: "" },
  closed: { status: "CLOSED", assignee: "", team: "" },
};
export const defaultFilters: TicketFilters = { ...viewFilters.mine, priority: "", sort: "timeLeft" };

/** The view these filters are, or null for a choice of the member's own. */
export const viewOf = ({ status, assignee, team }: ViewFilters): TicketView | null =>
  ticketViews.find((view) => viewFilters[view].status === status && viewFilters[view].assignee === assignee && viewFilters[view].team === team) ?? null;

export const listQuery = ({ status, priority, assignee, team, sort }: TicketFilters): Record<string, string> => ({
  status,
  ...(priority ? { priority } : {}),
  ...(assignee ? { assignee } : {}),
  ...(team ? { teamId: team } : {}),
  sort,
});

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T => allowed.find((one) => one === value) ?? fallback;
const pickRecord = (value: string | null, words: readonly string[]) => (value && (words.includes(value) || isRecordId(value)) ? value.toLowerCase() : "");

/**
 * Reads the filters from the URL: a view, or a status, assignee and team of the member's own. Anything unknown falls
 * back to the default, so a pasted address never breaks the page. `home` is the view of an address that names none.
 */
export function readFilters(params: URLSearchParams, home: TicketView = "mine"): TicketFilters {
  const own = ["status", "assignee", "team"].some((name) => params.has(name));
  return {
    ...(own
      ? {
          status: pick<TicketStatusFilter>(params.get("status"), ticketStatusFilters, "ACTIVE"),
          assignee: pickRecord(params.get("assignee"), ["me", "unassigned", "mine-or-unassigned"]),
          team: pickRecord(params.get("team"), ["mine"]),
        }
      : viewFilters[pick(params.get("view"), ticketViews, home)]),
    priority: pick<TicketPriority | "">(params.get("priority"), ticketPriorities, ""),
    sort: pick(params.get("sort"), ticketSorts, defaultFilters.sort),
  };
}

/** Only what differs from the default, so the plain list has a plain address. `home` as in `readFilters`. */
export function writeFilters(filters: TicketFilters, home: TicketView = "mine"): string {
  const params = new URLSearchParams();
  const view = viewOf(filters);
  if (view) {
    if (view !== home) params.set("view", view);
  } else {
    if (filters.status !== "ACTIVE") params.set("status", filters.status);
    if (filters.assignee) params.set("assignee", filters.assignee);
    if (filters.team) params.set("team", filters.team);
  }
  if (filters.priority) params.set("priority", filters.priority);
  if (filters.sort !== defaultFilters.sort) params.set("sort", filters.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}
