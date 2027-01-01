"use client";
import type { TicketPriority, TicketSort, TicketStatusFilter } from "@folio/contracts/tickets";
import { LifeBuoy, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import { SelectField } from "../../components/shared/select-field";
import { ButtonSkeleton, ControlSkeleton, SegmentsSkeleton, TableSkeleton, type TableShape } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useModule, useSession, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { Ticket } from "./api";
import { usePlaceChoices } from "./choices";
import { defaultFilters, readFilters, type TicketFilters, ticketViews, viewFilters, viewOf, writeFilters } from "./filters";
import { emptyView, priorityOptions, requesterName, statusOptions, ticketPriority, ticketsDescription, ticketStatus, viewLabel } from "./labels";
import { unlistedMember, unlistedTeam } from "./place-words";
import { useTicketList, useTicketSignal } from "./queries";
import { TargetBadge } from "./ticket-targets";
import { TicketFormDialog } from "./ticket-form";

const table: TableShape = {
  foot: "count",
  columns: [
    { label: "Ticket", cell: "titleAndDetail" },
    { label: "Status", cell: "badge" },
    { label: "Priority", cell: "badge" },
    { label: "Target", cell: "badge" },
    { label: "Assignee", className: "hidden lg:table-cell" },
    { label: "Created", className: "hidden xl:table-cell" },
  ],
};
const sortOptions: Array<{ value: TicketSort; label: string }> = [
  { value: "timeLeft", label: "Least time left first" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "priority", label: "Most urgent first" },
];
/** Two filters beside each other on a phone, all in a row from 768 px. */
const filterGrid = "grid w-full min-w-0 grid-cols-2 gap-3 md:flex md:flex-wrap";
const assigneeWords = [
  { value: "", label: "Any assignee" },
  { value: "mine-or-unassigned", label: "Me or unassigned" },
  { value: "me", label: "Me" },
  { value: "unassigned", label: "Unassigned" },
];
const CUSTOM = "custom";
const viewOptions = ticketViews.map((value) => ({ value, label: viewLabel[value] }));

/** The list's route placeholder: its real title and view names, with the table still to come. */
export function TicketsListSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title="Tickets" description={ticketsDescription} actions={<ButtonSkeleton primary className="w-32" />} />
      <div aria-hidden="true" className="flex flex-wrap items-end gap-3">
        <span className="hidden lg:block">
          <SegmentsSkeleton labels={viewOptions.map((view) => view.label)} />
        </span>
        <ControlSkeleton kind="select" text={viewLabel.mine} className="w-full lg:hidden" />
        <div className={filterGrid}>
          {["Unresolved", "Any priority", "Me or unassigned", "Any team", "Least time left first"].map((text) => (
            <ControlSkeleton key={text} kind="select" text={text} className="md:w-44" />
          ))}
        </div>
      </div>
      <TableSkeleton {...table} />
    </PageSkeleton>
  );
}

/** Support tickets the member may see: a table, or stacked rows below 768 px, by view, priority and order. */
export function TicketsList() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const params = useSearchParams();
  const { identity } = useSession();
  // Nothing is assigned to the shared demo account, so its visitors start with everybody's tickets.
  const home = identity.demo ? "open" : "mine";
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString()), home), [params, home]);
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const open = useModule(workspaceId, "support");
  const permissions = membership.data?.permissions ?? [];
  const allowed = permissions.includes("tickets.read");
  const canCreate = permissions.includes("tickets.write") && permissions.includes("contacts.read");
  const list = useTicketList(workspaceId, filters, open && allowed);
  useTicketSignal(workspaceId);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<Ticket | null>(null);
  const dismiss = useCallback(() => setCreated(null), []);
  const newButton = useRef<HTMLButtonElement>(null);

  if (membership.data && !allowed) {
    return (
      <div className="grid min-w-0 gap-6">
        <PageHeader title="Tickets" description={ticketsDescription} />
        <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't see tickets. Ask an owner or admin if you need to.</p>
      </div>
    );
  }

  const setFilters = (next: Partial<TicketFilters>) => setUrl(`${pathname}${writeFilters({ ...filters, ...next }, home)}`);
  const tickets = list.data?.pages.flatMap((page) => page.data) ?? [];
  const total = list.data?.pages.at(-1)?.total ?? 0;
  const zone = settings.data?.timezone;
  const href = (ticket: Ticket) => `/w/${workspaceId}/tickets/${ticket.id}`;
  // The membership and the time zone come before any row can be shown; their failure is the list's.
  const blocking = [membership, settings, list].find((query) => failureScope(query) === "load");
  const refreshing = [settings, list].find((query) => failureScope(query) === "refresh");
  const view = viewOf(filters);
  const narrowed = view === null || filters.priority !== "";
  const empty = view && !narrowed ? emptyView[view] : { title: "No tickets match these filters", text: "Change a filter, or clear them to see your open tickets." };

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Tickets"
        description={ticketsDescription}
        actions={
          canCreate && (
            <Button ref={newButton} variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              New ticket
            </Button>
          )
        }
      />

      <search className="flex flex-wrap items-end gap-3" aria-label="Filter tickets">
        <fieldset className="segmented max-lg:hidden">
          <legend className="sr-only">View</legend>
          {viewOptions.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setFilters(viewFilters[value])} className="segmented-item">
              {label}
            </button>
          ))}
        </fieldset>
        <div className="w-full lg:hidden">
          <SelectField
            id="tickets-view"
            label="View"
            hideLabel
            value={view ?? CUSTOM}
            options={view ? viewOptions : [...viewOptions, { value: CUSTOM, label: "Your own filters" }]}
            onValueChange={(next) => {
              const chosen = ticketViews.find((one) => one === next);
              if (chosen) setFilters(viewFilters[chosen]);
            }}
          />
        </div>
        <div className={filterGrid}>
          <div className="min-w-0 md:w-48">
            <SelectField id="tickets-status" label="Status" hideLabel value={filters.status} options={statusOptions} onValueChange={(next) => setFilters({ status: next as TicketStatusFilter })} />
          </div>
          <div className="min-w-0 md:w-40">
            <SelectField
              id="tickets-priority"
              label="Priority"
              hideLabel
              emptyLabel="Any priority"
              value={filters.priority}
              options={priorityOptions}
              onValueChange={(next) => setFilters({ priority: next as TicketPriority | "" })}
            />
          </div>
          <PlaceFilters workspaceId={workspaceId} filters={filters} onChange={setFilters} />
          <div className="min-w-0 max-md:col-span-2 md:w-52">
            <SelectField id="tickets-sort" label="Order" hideLabel value={filters.sort} options={sortOptions} onValueChange={(next) => setFilters({ sort: next as TicketSort })} />
          </div>
        </div>
      </search>

      {refreshing && <RefreshFailure requestId={failureReference(refreshing.error)} onRetry={() => void refreshing.refetch()} />}
      {blocking ? (
        <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
      ) : !list.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading tickets" />
          <TableSkeleton {...table} />
        </div>
      ) : tickets.length === 0 ? (
        <div
          aria-busy={list.isPlaceholderData || undefined}
          className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center"
        >
          <LifeBuoy className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold text-ink">{empty.title}</h2>
          <p className="m-0 max-w-md text-sm text-ink-muted">{empty.text}</p>
          {narrowed ? (
            <Button className="mt-2" onClick={() => setFilters({ ...defaultFilters, ...viewFilters[home], sort: filters.sort })}>
              Clear filters
            </Button>
          ) : (
            canCreate &&
            (view === "mine" || view === "open") && (
              <Button className="mt-2" onClick={() => setCreating(true)}>
                New ticket
              </Button>
            )
          )}
        </div>
      ) : (
        <>
          <section
            aria-label="Tickets"
            aria-busy={list.isPlaceholderData || undefined}
            className={cn("hidden min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface md:block", list.isPlaceholderData && "opacity-60")}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:border-b [&_th]:border-border-subtle">
                <tr>
                  {table.columns.map((column) => (
                    <th key={column.label} scope="col" className={cn("px-4 py-2.5 font-medium", column.className)}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tickets.map((ticket) => (
                  <tr
                    key={ticket.id}
                    className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0"
                  >
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={href(ticket)} className="record-link">
                        {ticket.subject}
                      </Link>
                      <span className="block text-xs text-ink-muted">
                        <span className="tabular-nums">{ticket.number}</span> · {requesterName(ticket)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={ticketStatus[ticket.status].tone}>{ticketStatus[ticket.status].label}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={ticketPriority[ticket.priority].tone}>{ticketPriority[ticket.priority].label}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <TargetBadge ticket={ticket} />
                    </td>
                    <td className="hidden max-w-48 px-4 py-3 break-words text-ink-muted lg:table-cell">{ticket.assignee?.name ?? "Unassigned"}</td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted tabular-nums xl:table-cell">
                      <time dateTime={ticket.createdAt}>{formatInZone(ticket.createdAt, zone)}</time>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul
            aria-label="Tickets"
            aria-busy={list.isPlaceholderData || undefined}
            className={cn("m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden", list.isPlaceholderData && "opacity-60")}
          >
            {tickets.map((ticket) => (
              <li key={ticket.id} className="grid justify-items-start gap-1 border-t border-border-subtle px-4 py-3 [overflow-wrap:anywhere] first:border-t-0">
                <Link href={href(ticket)} className="record-link">
                  {ticket.subject}
                </Link>
                <span className="text-sm text-ink-muted">
                  {ticket.number} · {requesterName(ticket)}
                </span>
                <span className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  <Badge tone={ticketStatus[ticket.status].tone}>{ticketStatus[ticket.status].label}</Badge>
                  <Badge tone={ticketPriority[ticket.priority].tone}>{ticketPriority[ticket.priority].label}</Badge>
                  <TargetBadge ticket={ticket} compact />
                  {ticket.assignee?.name ?? "Unassigned"}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {tickets.length} of {total}
            </p>
            {list.hasNextPage && (
              <Button pending={list.isFetchingNextPage} pendingLabel="Loading…" disabled={list.isPlaceholderData} onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            )}
          </div>
        </>
      )}

      {creating && <TicketFormDialog workspaceId={workspaceId} onClose={() => setCreating(false)} onSaved={setCreated} returnFocusTo={newButton} />}
      <Toast message={created && `Ticket ${created.number} created.`} onDismiss={dismiss} />
    </div>
  );
}

/** Whose tickets, and of which team. A member or team the lists don't know, such as in an old link, stays chosen. */
function PlaceFilters({ workspaceId, filters, onChange }: { workspaceId: string; filters: TicketFilters; onChange: (next: Partial<TicketFilters>) => void }) {
  const places = usePlaceChoices(workspaceId);
  const loading = !places.ready && !places.failed;
  const teams = [{ value: "mine", label: "My teams" }, ...places.teams];
  if (filters.team && !teams.some(({ value }) => value === filters.team)) teams.push({ value: filters.team, label: unlistedTeam(loading) });
  return (
    <>
      <ComboboxField
        id="tickets-assignee"
        label="Assignee"
        hideLabel
        className="min-w-0 md:w-48"
        value={filters.assignee}
        selectedLabel={unlistedMember(filters.assignee, places.me, loading)}
        onChange={(assignee) => onChange({ assignee })}
        options={[...assigneeWords, ...places.assignees.filter(({ value }) => value !== places.me)]}
        searchPlaceholder="Search members"
        emptyText="No member matches."
      />
      <div className="min-w-0 md:w-40">
        <SelectField id="tickets-team" label="Team" hideLabel emptyLabel="Any team" value={filters.team} options={teams} onValueChange={(team) => onChange({ team })} />
      </div>
    </>
  );
}
