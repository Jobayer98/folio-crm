"use client";
import { ControlSkeleton, TableSkeleton } from "../../components/shared/skeletons";
import { leadList } from "./columns";
import { PageSizeSelect } from "../../components/shared/page-size-select";
import { SearchInput } from "../../components/shared/search-input";
import { leadName } from "@folio/contracts/leads";
import { ArrowDown, ArrowUp, Ellipsis, Inbox, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { ExportButton, ImportButton } from "../data-transfer/public";
import { PageHeader } from "../../components/shared/page-header";
import { Pagination } from "../../components/shared/pagination";
import { SelectField } from "../../components/shared/select-field";
import { Toast } from "../../components/shared/toast";
import { OwnerName } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { FilterButton, UnusableFilter, isUnusableFilter } from "../analytics/public";
import { useOwnerOptions } from "../customers/public";
import { ApiFailure, failureMessage, useMembership, useWorkspaceId, failureReference, failureScope } from "../tenancy/public";
import { pageSizes, type Lead, type LeadFilters } from "./api";
import { defaultFilters, filtersOf, isFiltered, listState, noQuickFilters, quickConditions, readFilters, writeFilters } from "./filters";
import {
  ColumnsMenu,
  CustomRowFacts,
  CustomTableCells,
  ViewsBar,
  builtInView,
  customSort,
  stateOf,
  useCustomColumns,
  useViewAddress,
  useListViews,
  usePickList,
  type SavedView,
} from "../customization/public";
import { statusLabel, statusTone, statuses } from "./labels";
import { LeadActionDialogs, leadActions, type LeadAction } from "./lead-actions";
import { LeadFormDialog } from "./lead-form";
import { useLeadPage, useScoring } from "./queries";
import { ScoreButton } from "./score-badge";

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
  const sources = usePickList(workspaceId, "LEAD_SOURCE");
  const custom = useCustomColumns(workspaceId, "LEAD", filters.columns);
  const me = membership.data;
  const state = useMemo(() => listState(filters), [filters]);
  const views = useListViews(workspaceId, "LEAD", filters.savedView, state);
  const page = useLeadPage(workspaceId, filters, views.cleanId);
  // The score shows once the workspace scores its leads. Without an answer the list is complete except for that column.
  const bands = useScoring(workspaceId).data?.models.find((model) => model.status === "ACTIVE")?.bands;
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [target, setTarget] = useState<{ lead: Lead; action: LeadAction } | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);

  // Filter and sort changes are history entries; typing a search only replaces the current entry. Any change but
  // the page number starts again at page 1.
  const setFilters = (next: Partial<LeadFilters>, mode: "push" | "replace" = "push") =>
    setUrl(`${pathname}${writeFilters({ ...filters, page: 1, ...next })}`, mode);
  // A view replaces the filter, columns and sort; the built-in list is marked when a default view would open instead.
  const openView = (view: SavedView | null, mode: "push" | "replace" = "push") =>
    setUrl(
      `${pathname}${writeFilters(
        view
          ? filtersOf(stateOf(view), view.id, filters.limit)
          : { ...defaultFilters, limit: filters.limit, savedView: views.defaultView ? builtInView : "" },
      )}`,
      mode,
    );
  useViewAddress(views, params.toString(), openView);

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

  // With the score shown, the table has no room for the date next to the sidebar on a tablet.
  const createdClass = bands ? "max-lg:hidden" : undefined;
  const sortHeader = (sort: LeadFilters["sort"], label: string, className?: string) => {
    const active = filters.sort === sort;
    return (
      <th
        scope="col"
        className={cn("px-4 py-2.5 font-medium", className)}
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
    if (pastEnd) setUrl(`${pathname}${writeFilters({ ...filters, page: pageCount })}`, "replace");
  }, [pastEnd, pageCount, filters, pathname]);

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Leads"
        actions={
          <>
            <ImportButton workspaceId={workspaceId} entity="LEAD" permissions={me?.permissions} />
            <ExportButton
              workspaceId={workspaceId}
              entity="LEAD"
              permissions={me?.permissions}
              list={{ filter: state.filter, q: filters.q, archived: filters.archived, sort: state.sort }}
              total={page.data?.total}
              shown={[...["firstName", "lastName", "companyName", "email", "status", "source", "owner", "createdAt"], ...filters.columns.map((key) => `custom.${key}`)]}
              viewName={views.active?.name}
              onDone={setToast}
            />
            {canCreate && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                New lead
              </Button>
            )}
          </>
        }
      />

      <ViewsBar
        views={views}
        allLabel="All leads"
        noun="leads"
        onOpen={(view) => openView(view)}
        onDone={setToast}
        needsAttention={page.data?.view?.needsAttention ? page.data.view : undefined}
      />

      <div className="grid gap-3">
        {!filters.filter && (
          <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-2 border-0 p-0">
            <legend className="sr-only">Filter by status</legend>
            {statuses.map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={filters.status.includes(status)}
                onClick={() => toggleStatus(status)}
                className={cn(
                  "h-8 cursor-pointer rounded-control border border-border-subtle bg-surface px-3 font-sans text-meta font-medium text-ink-muted transition-colors duration-(--motion-fast) ease-standard hover:border-border hover:text-ink motion-reduce:transition-none max-md:h-10",
                  filters.status.includes(status) && "border-action bg-action-tint text-action-ink hover:border-action hover:text-action-ink",
                )}
              >
                {statusLabel[status]}
              </button>
            ))}
          </fieldset>
        )}
        <search className="flex flex-wrap items-end gap-3" aria-label="Filter leads">
          <SearchInput
            id="leads-search"
            label="Search leads"
            placeholder="Search name, company or email"
            value={search}
            onValueChange={setSearch}
            className="min-w-0 flex-[1_1_14rem] md:max-w-sm"
          />
          {membership.isPending && !filters.filter && (
            <div aria-hidden="true" className="w-full md:w-48">
              <ControlSkeleton kind="select" text="Any owner" />
            </div>
          )}
          {showOwnerFilter && !filters.filter && (
            <ComboboxField
              id="leads-owner"
              label="Owner"
              hideLabel
              className="w-full md:w-48"
              value={filters.owner}
              onChange={(owner) => setFilters({ owner })}
              options={ownerOptions}
              searchPlaceholder="Search members"
              emptyText="No member matches."
            />
          )}
          {!filters.filter && (
            <div className="w-full md:w-48">
              <SelectField
                id="leads-source"
                label="Source"
                hideLabel
                emptyLabel="Any source"
                value={filters.source}
                options={sources.choicesWith(filters.source)}
                onValueChange={(value) => setFilters({ source: value as LeadFilters["source"] })}
              />
            </div>
          )}
          <FilterButton
            workspaceId={workspaceId}
            entity="leads"
            value={filters.filter}
            quick={quickConditions(filters)}
            members={owners.options}
            membersLoading={!owners.ready}
            onApply={(filter) => setFilters({ ...noQuickFilters, filter })}
          />
          <ColumnsMenu workspaceId={workspaceId} entity="LEAD" chosen={filters.columns} onChange={(columns) => setFilters({ columns })} />
          <fieldset className="segmented">
            <legend className="sr-only">Archived</legend>
            {(["false", "true", "all"] as const).map((archived) => (
              <button
                key={archived}
                type="button"
                aria-pressed={filters.archived === archived}
                onClick={() => setFilters({ archived })}
                className="segmented-item"
              >
                {archived === "false" ? "Active" : archived === "true" ? "Archived" : "All"}
              </button>
            ))}
          </fieldset>
          {(isFiltered(filters) || filters.archived !== "false") && (
            <Button variant="ghost" onClick={() => setUrl(`${pathname}${writeFilters({ ...defaultFilters, limit: filters.limit, columns: filters.columns, savedView: filters.savedView })}`)}>
              Clear filters
            </Button>
          )}
        </search>
      </div>

      {failureScope(page) === "refresh" && (
        <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />
      )}
      {filters.filter && isUnusableFilter(page.error) ? (
        <UnusableFilter onClear={() => setFilters({ filter: "" })} />
      ) : failureScope(page) === "load" ? (
        <ErrorState
          message={failureMessage(page.error)}
          requestId={page.error instanceof ApiFailure ? page.error.requestId : undefined}
          onRetry={() => void page.refetch()}
        />
      ) : page.isPending ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading leads" />
          <TableSkeleton {...leadList.table} />
        </div>
      ) : leads.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : filters.archived === "true" ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={() => setCreating(true)}
          onReset={() =>
            setUrl(
              isFiltered(filters) ? `${pathname}${writeFilters({ ...defaultFilters, archived: filters.archived, columns: filters.columns, savedView: filters.savedView })}` : pathname,
            )
          }
        />
      ) : (
        <>
          <section
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Leads"
            className={cn("relative hidden min-w-0 rounded-surface border border-border-subtle bg-surface md:block", page.isPlaceholderData && "opacity-60")}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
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
                  {bands && sortHeader("score", "Score")}
                  {sortHeader("createdAt", "Created", createdClass)}
                  {custom.columns.map((field) =>
                    custom.sortable(field) ? (
                      <Fragment key={field.id}>{sortHeader(customSort(field.key), field.label)}</Fragment>
                    ) : (
                      <th key={field.id} scope="col" className="px-4 py-2.5 font-medium">
                        {field.label}
                      </th>
                    ),
                  )}
                  <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead.id} className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={`/w/${workspaceId}/leads/${lead.id}`} className="record-link">
                        {leadName(lead)}
                      </Link>
                      {lead.archivedAt && (
                        <Badge tone="warning" className="ml-2 align-middle">
                          Archived
                        </Badge>
                      )}
                      {secondLine(lead) && <div className="text-meta text-ink-subtle">{secondLine(lead)}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={statusTone[lead.status]}>{statusLabel[lead.status]}</Badge>
                    </td>
                    <td className="hidden px-4 py-3 text-ink-muted lg:table-cell">{sources.label(lead.source) ?? "—"}</td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]"><OwnerName name={ownerLabel(lead)} /></td>
                    {bands && (
                      <td className="px-4 py-2 whitespace-nowrap">
                        <ScoreButton lead={lead} bands={bands} />
                      </td>
                    )}
                    <td className={cn("px-4 py-3 whitespace-nowrap text-ink-muted", createdClass)}>{dateFormat.format(new Date(lead.createdAt))}</td>
                    <CustomTableCells columns={custom.columns} values={lead.customFields} currency={custom.currency} />
                    <td className="px-2 py-2">{rowMenu(lead)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Leads"
            className={cn("m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden", page.isPlaceholderData && "opacity-60")}
          >
            {leads.map((lead) => (
              <li key={lead.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 gap-1">
                  <Link href={`/w/${workspaceId}/leads/${lead.id}`} className="record-link">
                    {leadName(lead)}
                  </Link>
                  {secondLine(lead) && <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{secondLine(lead)}</span>}
                  <span className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <Badge tone={statusTone[lead.status]}>{statusLabel[lead.status]}</Badge>
                    {lead.archivedAt && <Badge tone="warning">Archived</Badge>}
                    <span className="[overflow-wrap:anywhere]">{ownerLabel(lead) ?? "Unassigned"}</span>
                  </span>
                  {bands && (
                    <span className="flex items-center gap-2 text-sm text-ink-muted">
                      <span aria-hidden="true">Score</span>
                      <ScoreButton lead={lead} bands={bands} />
                    </span>
                  )}
                  <CustomRowFacts columns={custom.columns} values={lead.customFields} currency={custom.currency} />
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
              <PageSizeSelect id="leads-page-size" sizes={pageSizes} value={filters.limit} onChange={(limit) => setFilters({ limit })} />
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
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <Inbox className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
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
