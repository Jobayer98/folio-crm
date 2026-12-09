"use client";
import { leadName } from "@folio/contracts/leads";
import { ArrowDown, ArrowUp, Ellipsis, Inbox, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { Pagination } from "../../components/shared/pagination";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useOwnerOptions } from "../customers/public";
import { ApiFailure, failureMessage, useMembership, useWorkspaceId, failureReference, failureScope } from "../tenancy/public";
import { pageSizes, type Lead, type LeadFilters, type PageSize } from "./api";
import { defaultFilters, isFiltered, readFilters, writeFilters } from "./filters";
import { sourceLabel, sourceOptions, statusLabel, statusTone, statuses } from "./labels";
import { LeadActionDialogs, leadActions, type LeadAction } from "./lead-actions";
import { LeadFormDialog } from "./lead-form";
import { useLeadPage } from "./queries";

const actionLabel: Record<LeadAction, string> = {
  edit: "Edit",
  assign: "Assign…",
  disqualify: "Disqualify…",
  convert: "Convert…",
  archive: "Archive…",
  restore: "Restore…",
};
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What a row shows under the name: the company when the name is a person's, else what identifies it (BR-LEA-020). */
const secondLine = (lead: Lead) => {
  const person = Boolean(lead.firstName || lead.lastName);
  return person ? lead.companyName : null;
};

/**
 * Leads: status chips, search, owner, source and archive filters in the URL; table with status badges (colour and
 * text), stacked rows below 768 px; numbered pages with the visible total; every state.
 */
export function LeadsList() {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const membership = useMembership(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const me = membership.data;
  const page = useLeadPage(workspaceId, filters);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [target, setTarget] = useState<{ lead: Lead; action: LeadAction } | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);

  // Filter and sort changes are history entries; typing a search only replaces the current entry. Any change but
  // the page number starts again at page 1.
  const setFilters = (next: Partial<LeadFilters>, mode: "push" | "replace" = "push") =>
    router[mode](`${pathname}${writeFilters({ ...filters, page: 1, ...next })}`);

  const [search, setSearch] = useState(filters.q);
  useEffect(() => setSearch(filters.q), [filters.q]);
  const applySearch = useRef<(q: string) => void>(() => {});
  applySearch.current = (q) => setFilters({ q }, "replace");
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return;
    const timer = window.setTimeout(() => applySearch.current(search.trim() ? search : ""), 300);
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const leads = page.data?.data ?? [];
  const canCreate = Boolean(me?.permissions.includes("leads.create"));
  const showOwnerFilter = Boolean(me && me.role !== "REP");
  const sortBy = (sort: LeadFilters["sort"]) =>
    setFilters({ sort, direction: filters.sort === sort && filters.direction === "desc" ? "asc" : "desc" });
  const toggleStatus = (status: Lead["status"]) =>
    setFilters({
      status: filters.status.includes(status) ? filters.status.filter((value) => value !== status) : [...filters.status, status],
    });

  const ownerOptions = [
    { value: "", label: "Any owner" },
    ...(me ? [{ value: me.membershipId, label: "Me" }] : []),
    ...owners.options.filter((o) => o.value !== me?.membershipId),
    ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
  ];
  const ownerLabel = (lead: Lead) =>
    lead.ownerName ? `${lead.ownerName}${lead.ownerMembershipId === me?.membershipId ? " (you)" : ""}` : null;

  const sortHeader = (sort: LeadFilters["sort"], label: string) => {
    const active = filters.sort === sort;
    return (
      <th
        scope="col"
        className="px-4 py-2.5 font-medium"
        aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : undefined}
      >
        <button
          type="button"
          onClick={() => sortBy(sort)}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-xs font-medium text-ink-muted hover:text-ink"
        >
          {label}
          {active &&
            (filters.direction === "asc" ? (
              <ArrowUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ArrowDown className="size-3.5" aria-hidden="true" />
            ))}
        </button>
      </th>
    );
  };

  const rowMenu = (lead: Lead) => {
    // Converting happens on the lead's page, where the whole lead is in view.
    const actions = leadActions(me?.permissions, lead).filter((action) => action !== "convert");
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${leadName(lead)}`} data-lead-menu={lead.id}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/w/${workspaceId}/leads/${lead.id}`}>Open</Link>
          </DropdownMenuItem>
          {actions.map((action) => (
            <span key={action} className="contents">
              {(action === "archive" || action === "restore") && actions.length > 1 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className={cn((action === "archive" || action === "disqualify") && "text-danger")}
                onSelect={() => {
                  menuButton.current =
                    [...document.querySelectorAll<HTMLButtonElement>(`[data-lead-menu="${lead.id}"]`)].find(
                      (button) => button.offsetParent !== null,
                    ) ?? null;
                  setTarget({ lead, action });
                }}
              >
                {action === "assign" && lead.ownerMembershipId ? "Reassign…" : actionLabel[action]}
              </DropdownMenuItem>
            </span>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / filters.limit));
  const firstRow = (filters.page - 1) * filters.limit + 1;
  const pastEnd = Boolean(page.data && page.data.data.length === 0 && total > 0 && filters.page > pageCount);
  useEffect(() => {
    if (pastEnd) router.replace(`${pathname}${writeFilters({ ...filters, page: pageCount })}`);
  }, [pastEnd, pageCount, filters, pathname, router]);

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Leads"
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              New lead
            </Button>
          )
        }
      />

      <div className="grid gap-3">
        <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0">
          <legend className="sr-only">Filter by status</legend>
          {statuses.map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={filters.status.includes(status)}
              onClick={() => toggleStatus(status)}
              className={cn(
                "h-9 cursor-pointer rounded-full border border-border bg-surface px-3.5 font-sans text-sm font-medium text-ink hover:border-ink-muted",
                filters.status.includes(status) && "border-action bg-action-tint text-action",
              )}
            >
              {statusLabel[status]}
            </button>
          ))}
        </fieldset>
        <search className="flex flex-wrap items-end gap-3" aria-label="Filter leads">
          <div className="relative min-w-0 flex-[1_1_16rem] md:max-w-sm">
            <label htmlFor="leads-search" className="sr-only">
              Search leads
            </label>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
            <input
              id="leads-search"
              type="search"
              maxLength={100}
              placeholder="Search name, company or email"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-(--control-height) w-full min-w-0 rounded-control border border-border bg-surface pr-3 pl-9 font-sans text-[length:inherit] text-ink hover:border-ink-muted"
            />
          </div>
          {showOwnerFilter && (
            <ComboboxField
              id="leads-owner"
              label="Owner"
              hideLabel
              className="w-full md:w-56"
              value={filters.owner}
              onChange={(owner) => setFilters({ owner })}
              options={ownerOptions}
              searchPlaceholder="Search members"
              emptyText="No member matches."
            />
          )}
          <div className="w-full md:w-48">
            <label htmlFor="leads-source" className="sr-only">
              Source
            </label>
            <select
              id="leads-source"
              value={filters.source}
              onChange={(event) => setFilters({ source: event.target.value as LeadFilters["source"] })}
              className="h-(--control-height) w-full cursor-pointer rounded-control border border-border bg-surface px-3 font-sans text-[length:inherit] text-ink hover:border-ink-muted"
            >
              <option value="">Any source</option>
              {sourceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="m-0 inline-flex min-w-0 overflow-hidden rounded-control border border-border p-0">
            <legend className="sr-only">Archived</legend>
            {(["false", "true", "all"] as const).map((archived, index) => (
              <button
                key={archived}
                type="button"
                aria-pressed={filters.archived === archived}
                onClick={() => setFilters({ archived })}
                className={cn(
                  "h-(--control-height) cursor-pointer border-0 bg-surface px-3.5 font-sans text-sm font-medium text-ink-muted hover:text-ink",
                  index > 0 && "border-l border-border-subtle",
                  filters.archived === archived && "bg-action-tint text-action hover:text-action",
                )}
              >
                {archived === "false" ? "Active" : archived === "true" ? "Archived" : "All"}
              </button>
            ))}
          </fieldset>
          {(isFiltered(filters) || filters.archived !== "false") && (
            <Button variant="ghost" onClick={() => router.push(`${pathname}${writeFilters({ ...defaultFilters, limit: filters.limit })}`)}>
              Clear filters
            </Button>
          )}
        </search>
      </div>

      {failureScope(page) === "refresh" && (
        <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />
      )}
      {failureScope(page) === "load" ? (
        <ErrorState
          message={failureMessage(page.error)}
          requestId={page.error instanceof ApiFailure ? page.error.requestId : undefined}
          onRetry={() => void page.refetch()}
        />
      ) : page.isPending ? (
        <div className="overflow-hidden rounded-control border border-border-subtle" aria-busy="true">
          <LoadingStatus label="Loading leads" />
          <div className="h-10 border-b border-border-subtle bg-surface-subtle" />
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="grid grid-cols-[3fr_1fr_2fr_1fr] gap-4 border-b border-border-subtle px-4 py-3.5 last:border-b-0">
              <Skeleton className="h-4" />
              <Skeleton className="h-4" />
              <Skeleton className="h-4" />
              <Skeleton className="h-4" />
            </div>
          ))}
        </div>
      ) : leads.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : filters.archived === "true" ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={() => setCreating(true)}
          onReset={() =>
            router.push(
              isFiltered(filters) ? `${pathname}${writeFilters({ ...defaultFilters, archived: filters.archived })}` : pathname,
            )
          }
        />
      ) : (
        <>
          <section
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Leads"
            className={cn("relative hidden min-w-0 rounded-control border border-border-subtle md:block", page.isPlaceholderData && "opacity-60")}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-muted [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface-subtle [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-control [&_th:last-child]:rounded-tr-control">
                <tr>
                  {sortHeader("name", "Lead")}
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Status
                  </th>
                  <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
                    Source
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Owner
                  </th>
                  {sortHeader("createdAt", "Created")}
                  <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead.id} className="align-top [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={`/w/${workspaceId}/leads/${lead.id}`} className="font-medium">
                        {leadName(lead)}
                      </Link>
                      {lead.archivedAt && (
                        <Badge tone="warning" className="ml-2 align-middle">
                          Archived
                        </Badge>
                      )}
                      {secondLine(lead) && <div className="text-ink-muted">{secondLine(lead)}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={statusTone[lead.status]}>{statusLabel[lead.status]}</Badge>
                    </td>
                    <td className="hidden px-4 py-3 text-ink-muted lg:table-cell">{lead.source ? sourceLabel[lead.source] : "—"}</td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]">{ownerLabel(lead) ?? <Badge>Unassigned</Badge>}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-ink-muted">{dateFormat.format(new Date(lead.createdAt))}</td>
                    <td className="px-2 py-2">{rowMenu(lead)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Leads"
            className={cn("m-0 grid list-none overflow-hidden rounded-control border border-border-subtle p-0 md:hidden", page.isPlaceholderData && "opacity-60")}
          >
            {leads.map((lead) => (
              <li key={lead.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 gap-1">
                  <Link href={`/w/${workspaceId}/leads/${lead.id}`} className="font-medium [overflow-wrap:anywhere]">
                    {leadName(lead)}
                  </Link>
                  {secondLine(lead) && <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{secondLine(lead)}</span>}
                  <span className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <Badge tone={statusTone[lead.status]}>{statusLabel[lead.status]}</Badge>
                    {lead.archivedAt && <Badge tone="warning">Archived</Badge>}
                    <span className="[overflow-wrap:anywhere]">{ownerLabel(lead) ?? "Unassigned"}</span>
                  </span>
                </div>
                {rowMenu(lead)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + leads.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="leads-page-size" className="text-sm text-ink-muted">
                  Rows per page
                </label>
                <select
                  id="leads-page-size"
                  value={filters.limit}
                  onChange={(event) => setFilters({ limit: Number(event.target.value) as PageSize })}
                  className="h-10 cursor-pointer rounded-control border border-border bg-surface px-2 font-sans text-sm text-ink"
                >
                  {pageSizes.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>
              <Pagination
                label="Lead pages"
                page={filters.page}
                count={pageCount}
                disabled={page.isFetching}
                onPage={(next) => {
                  setFilters({ page: next });
                  window.scrollTo({ top: 0 });
                }}
              />
            </div>
          </div>
        </>
      )}

      <LeadFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(lead) => router.push(`/w/${workspaceId}/leads/${lead.id}?created=1`)}
      />
      <LeadActionDialogs
        workspaceId={workspaceId}
        lead={target?.lead ?? null}
        action={target?.action ?? null}
        onClose={() => setTarget(null)}
        returnFocusTo={menuButton}
        onDone={(message) => {
          setTarget(null);
          setToast(message);
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function EmptyState({
  kind,
  query,
  canCreate,
  onCreate,
  onReset,
}: {
  kind: "empty" | "archived" | "filtered";
  query: string;
  canCreate: boolean;
  onCreate: () => void;
  onReset: () => void;
}) {
  const content = {
    empty: { title: "No leads yet", text: "Capture enquiries as they come in, so none is lost." },
    archived: { title: "No archived leads", text: "Leads you archive appear here and can be restored." },
    filtered: {
      title: query ? `No leads match “${query}”` : "No leads match these filters",
      text: "Check the spelling or clear the filters.",
    },
  }[kind];
  return (
    <div className="grid justify-items-center gap-2 rounded-control border border-dashed border-border-subtle px-6 py-10 text-center">
      <Inbox className="size-7 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{content.title}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">{content.text}</p>
      <div className="mt-2">
        {kind === "empty" ? (
          canCreate && (
            <Button variant="primary" onClick={onCreate}>
              New lead
            </Button>
          )
        ) : (
          <Button onClick={onReset}>{kind === "archived" ? "Show active leads" : "Clear filters"}</Button>
        )}
      </div>
    </div>
  );
}
