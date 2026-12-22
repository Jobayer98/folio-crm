"use client";
import { ControlSkeleton, TableSkeleton } from "../../components/shared/skeletons";
import { companyList } from "./company-columns";
import { PageSizeSelect } from "../../components/shared/page-size-select";
import { SearchInput } from "../../components/shared/search-input";
import { ArrowDown, ArrowUp, Building2, Ellipsis, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Pagination } from "../../components/shared/pagination";
import { ExportButton, ImportButton } from "../data-transfer/public";
import { PageHeader } from "../../components/shared/page-header";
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
import { ApiFailure, failureMessage, useMembership, useWorkspaceId, failureReference, failureScope } from "../tenancy/public";
import { pageSizes, type Company, type CompanyFilters } from "./api";
import { CompanyActionDialogs, companyActions, type CompanyAction } from "./company-actions";
import { CompanyFormDialog } from "./company-form";
import { defaultFilters, filtersOf, isFiltered, listState, quickConditions, readFilters, writeFilters } from "./filters";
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
import { LifecycleFilter } from "./lifecycle";
import { useOwnerOptions } from "./owners";
import { useCompanyPage } from "./queries";

const actionLabel: Record<CompanyAction, string> = {
  edit: "Edit",
  reassign: "Reassign…",
  archive: "Archive…",
  restore: "Restore…",
};
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Companies: toolbar, table (stacked rows below 768 px), numbered pages, all states. */
export function CompaniesList() {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const membership = useMembership(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const custom = useCustomColumns(workspaceId, "COMPANY", filters.columns);
  const me = membership.data;
  const state = useMemo(() => listState(filters, "name"), [filters]);
  const views = useListViews(workspaceId, "COMPANY", filters.savedView, state);
  const page = useCompanyPage(workspaceId, filters, views.cleanId);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [target, setTarget] = useState<{ company: Company; action: CompanyAction } | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);

  // Filter, status and sort changes are history entries (Back restores them); typing a search only replaces the
  // current entry, so Back does not step through every search term.
  // Changing a filter, the sort or the page size starts again at page 1; only the pagination sets `page`.
  const setFilters = (next: Partial<CompanyFilters>, mode: "push" | "replace" = "push") =>
    setUrl(`${pathname}${writeFilters({ ...filters, page: 1, ...next })}`, mode);
  // A view replaces the filter, columns and sort; the built-in list is marked when a default view would open instead.
  const openView = (view: SavedView | null, mode: "push" | "replace" = "push") =>
    setUrl(
      `${pathname}${writeFilters(
        view
          ? filtersOf(stateOf(view), view.id, filters.limit, defaultFilters, ["name"])
          : { ...defaultFilters, limit: filters.limit, savedView: views.defaultView ? builtInView : "" },
      )}`,
      mode,
    );
  useViewAddress(views, params.toString(), openView);

  // Search is debounced 300 ms; the query aborts when the key changes.
  const [search, setSearch] = useState(filters.q);
  useEffect(() => setSearch(filters.q), [filters.q]);
  const applySearch = useRef<(q: string) => void>(() => {});
  applySearch.current = (q) => setFilters({ q }, "replace");
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return;
    const timer = window.setTimeout(() => applySearch.current(search.trim() ? search : ""), 300);
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const companies = page.data?.data ?? [];
  const canCreate = Boolean(me?.permissions.includes("companies.create"));
  const showOwnerFilter = Boolean(me && me.role !== "REP");
  const sortBy = (sort: CompanyFilters["sort"]) =>
    setFilters({ sort, direction: filters.sort === sort && filters.direction === "asc" ? "desc" : "asc" });

  const ownerOptions = [
    { value: "", label: "Any owner" },
    ...(me ? [{ value: me.membershipId, label: "Me" }] : []),
    ...owners.options.filter((o) => o.value !== me?.membershipId),
    ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
  ];

  const sortHeader = (sort: CompanyFilters["sort"], label: string) => {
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

  const rowMenu = (company: Company) => {
    const actions = companyActions(me?.permissions, company);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Actions for ${company.name}`}
            data-company-menu={company.id}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/w/${workspaceId}/companies/${company.id}`}>Open</Link>
          </DropdownMenuItem>
          {actions.map((action) => (
            <span key={action} className="contents">
              {(action === "archive" || action === "restore") && actions.length > 1 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className={cn(action === "archive" && "text-danger")}
                onSelect={() => {
                  // Focus returns to this row's visible menu button when the dialog closes.
                  menuButton.current =
                    [...document.querySelectorAll<HTMLButtonElement>(`[data-company-menu="${company.id}"]`)].find(
                      (button) => button.offsetParent !== null,
                    ) ?? null;
                  setTarget({ company, action });
                }}
              >
                {actionLabel[action]}
              </DropdownMenuItem>
            </span>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const archivedFilter = filters.status === "archived";
  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / filters.limit));
  const firstRow = (filters.page - 1) * filters.limit + 1;
  // A page past the end (an old link, or the last row of the last page was archived) moves to the last page.
  const pastEnd = Boolean(page.data && page.data.data.length === 0 && total > 0 && filters.page > pageCount);
  useEffect(() => {
    if (pastEnd) setUrl(`${pathname}${writeFilters({ ...filters, page: pageCount })}`, "replace");
  }, [pastEnd, pageCount, filters, pathname]);
  return (
    // The whole page scrolls; the table's column headers stay pinned just below the app header.
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Companies"
        actions={
          <>
            <ImportButton workspaceId={workspaceId} entity="COMPANY" permissions={me?.permissions} />
            <ExportButton
              workspaceId={workspaceId}
              entity="COMPANY"
              permissions={me?.permissions}
              list={{ filter: state.filter, q: filters.q, archived: ({ active: "false", archived: "true", all: "all" } as const)[filters.status], sort: state.sort }}
              total={page.data?.total}
              shown={[...["name", "domain", "industry", "lifecycleStage", "owner", "createdAt"], ...filters.columns.map((key) => `custom.${key}`)]}
              viewName={views.active?.name}
              onDone={setToast}
            />
            {canCreate && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                New company
              </Button>
            )}
          </>
        }
      />

      <ViewsBar
        views={views}
        allLabel="All companies"
        noun="companies"
        onOpen={(view) => openView(view)}
        onDone={setToast}
        needsAttention={page.data?.view?.needsAttention ? page.data.view : undefined}
      />

      <search className="flex flex-wrap items-end gap-3" aria-label="Filter companies">
        <SearchInput
          id="companies-search"
          label="Search companies"
          placeholder="Search name or domain"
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
            id="companies-owner"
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
          <LifecycleFilter
            id="companies-lifecycle-stage"
            workspaceId={workspaceId}
            value={filters.lifecycleStage}
            onChange={(lifecycleStage) => setFilters({ lifecycleStage })}
          />
        )}
        <FilterButton
          workspaceId={workspaceId}
          entity="companies"
          value={filters.filter}
          quick={quickConditions(filters)}
          members={owners.options}
          membersLoading={!owners.ready}
          onApply={(filter) => setFilters({ owner: "", lifecycleStage: "", filter })}
        />
        <ColumnsMenu workspaceId={workspaceId} entity="COMPANY" chosen={filters.columns} onChange={(columns) => setFilters({ columns })} />
        <fieldset className="segmented">
          <legend className="sr-only">Status</legend>
          {(["active", "archived", "all"] as const).map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={filters.status === status}
              onClick={() => setFilters({ status })}
              className="segmented-item"
            >
              {status === "active" ? "Active" : status === "archived" ? "Archived" : "All"}
            </button>
          ))}
        </fieldset>
        {(isFiltered(filters) || filters.status !== "active") && (
          <Button variant="ghost" onClick={() => setUrl(`${pathname}${writeFilters({ ...defaultFilters, limit: filters.limit, columns: filters.columns, savedView: filters.savedView })}`)}>
            Clear filters
          </Button>
        )}
      </search>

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
          <LoadingStatus label="Loading companies" />
          <TableSkeleton {...companyList.table} />
        </div>
      ) : companies.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : archivedFilter ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={() => setCreating(true)}
          onReset={() => setUrl(isFiltered(filters) ? `${pathname}${writeFilters({ ...defaultFilters, status: filters.status, columns: filters.columns, savedView: filters.savedView })}` : pathname)}
        />
      ) : (
        <>
          <section
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Companies"
            // No own scroll box: the page scrolls, and the header cells stick below the app header. The table fits
            // from 768 px because Domain shows from 1024 px only (it stays on the detail page).
            className={cn(
              "relative hidden min-w-0 rounded-surface border border-border-subtle bg-surface md:block",
              page.isPlaceholderData && "opacity-60",
            )}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
                <tr>
                  {sortHeader("name", "Name")}
                  <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
                    Domain
                  </th>
                  <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
                    Stage
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Owner
                  </th>
                  {sortHeader("updatedAt", "Updated")}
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
                {companies.map((company) => (
                  <tr key={company.id} className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={`/w/${workspaceId}/companies/${company.id}`} className="record-link">
                        {company.name}
                      </Link>
                      {company.archivedAt && (
                        <Badge tone="warning" className="ml-2 align-middle">
                          Archived
                        </Badge>
                      )}
                    </td>
                    <td className="hidden max-w-64 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] lg:table-cell">
                      {company.domain ?? "—"}
                    </td>
                    <td className="hidden max-w-48 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] lg:table-cell">
                      {stages.label(company.lifecycleStage) ?? "—"}
                    </td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]">
                      <OwnerName
                        name={company.ownerName && `${company.ownerName}${company.ownerMembershipId === me?.membershipId ? " (you)" : ""}`}
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-ink-muted">{dateFormat.format(new Date(company.updatedAt))}</td>
                    <CustomTableCells columns={custom.columns} values={company.customFields} currency={custom.currency} />
                    <td className="px-2 py-2">{rowMenu(company)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul aria-busy={page.isPlaceholderData || undefined} aria-label="Companies" className={cn("m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden", page.isPlaceholderData && "opacity-60")}>
            {companies.map((company) => (
              <li key={company.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <Link href={`/w/${workspaceId}/companies/${company.id}`} className="record-link">
                    {company.name}
                  </Link>
                  <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                    {[company.domain, stages.label(company.lifecycleStage), company.ownerName ?? "Unassigned"].filter(Boolean).join(" · ")}
                  </span>
                  <CustomRowFacts columns={custom.columns} values={company.customFields} currency={custom.currency} />
                  {company.archivedAt && (
                    <span>
                      <Badge tone="warning">Archived</Badge>
                    </span>
                  )}
                </div>
                {rowMenu(company)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + companies.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <PageSizeSelect id="companies-page-size" sizes={pageSizes} value={filters.limit} onChange={(limit) => setFilters({ limit })} />
              <Pagination
                label="Company pages"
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

      <CompanyFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(company) => router.push(`/w/${workspaceId}/companies/${company.id}?created=1`)}
      />
      <CompanyActionDialogs
        workspaceId={workspaceId}
        company={target?.company ?? null}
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
    empty: {
      title: "No companies yet",
      text: "Add the businesses you sell to so your team can see who you work with.",
    },
    archived: { title: "No archived companies", text: "Companies you archive appear here and can be restored." },
    filtered: {
      title: query ? `No companies match “${query}”` : "No companies match these filters",
      text: "Check the spelling or clear the filters.",
    },
  }[kind];
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <Building2 className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{content.title}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">{content.text}</p>
      <div className="mt-2">
        {kind === "empty" ? (
          canCreate && (
            <Button variant="primary" onClick={onCreate}>
              New company
            </Button>
          )
        ) : (
          <Button onClick={onReset}>{kind === "archived" ? "Show active companies" : "Clear filters"}</Button>
        )}
      </div>
    </div>
  );
}
