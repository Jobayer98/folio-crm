"use client";
import { TableSkeleton } from "../../components/shared/skeletons";
import { dealList } from "./columns";
import { PageSizeSelect } from "../../components/shared/page-size-select";
import { SearchInput } from "../../components/shared/search-input";
import { ArrowDown, ArrowUp, Handshake } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Pagination } from "../../components/shared/pagination";
import { SelectField } from "../../components/shared/select-field";
import { OwnerName } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { setUrl } from "../../lib/url";
import { cn } from "../../lib/cn";
import { FilterButton, UnusableFilter, isUnusableFilter } from "../analytics/public";
import { companyChoice, useOwnerOptions } from "../customers/public";
import { ExportButton } from "../data-transfer/public";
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
  type SavedView,
} from "../customization/public";
import { failureReference, failureScope, type Schema } from "../tenancy/public";
import { pageSizes, type Deal, type DealFilters, type Pipeline } from "./api";
import { defaultFilters, filtersOf, isFiltered, listState, noQuickFilters, quickConditions, readFilters, writeFilters } from "./filters";
import { categoryTone, dealFailure, dealStateLabel, formatMoney, stageLabel } from "./labels";
import { useDealPage } from "./queries";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const formatDay = (day: string) => dateFormat.format(new Date(`${day}T12:00:00Z`));

/**
 * The deal list: visible deals with search, pipeline, stage, state, owner and archive filters in the URL; sortable by
 * title, amount and date; numbered pages with the visible total; a table from 768 px and stacked rows below it. Titles
 * and names are plain text.
 */
export function DealsList({
  workspaceId,
  me,
  currency,
  pipelines,
  canCreate,
  onCreate,
  onToast,
}: {
  workspaceId: string;
  me: Schema["MyMembership"];
  currency: string;
  pipelines: readonly Pipeline[];
  canCreate: boolean;
  onCreate: () => void;
  onToast: (message: string) => void;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const owners = useOwnerOptions(workspaceId);
  const custom = useCustomColumns(workspaceId, "DEAL", filters.columns);
  const state = useMemo(() => listState(filters), [filters]);
  const views = useListViews(workspaceId, "DEAL", filters.savedView, state);
  const page = useDealPage(workspaceId, filters, views.cleanId);

  // Filter and sort changes are history entries; typing a search only replaces the current entry. Any change but the
  // page number starts again at page 1.
  const setFilters = (next: Partial<DealFilters>, mode: "push" | "replace" = "push") =>
    setUrl(`${pathname}${writeFilters({ ...filters, page: 1, ...next })}`, mode);
  // A view replaces the filter, columns and sort; the built-in list is marked when a default view would open instead.
  const openView = (view: SavedView | null, mode: "push" | "replace" = "push") =>
    setUrl(
      `${pathname}${writeFilters(
        view ? filtersOf(stateOf(view), view.id, filters.limit) : { ...defaultFilters, limit: filters.limit, savedView: views.defaultView ? builtInView : "" },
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

  const deals = page.data?.data ?? [];
  const pipeline = pipelines.find((p) => p.id === filters.pipelineId);
  const ownerOptions = [
    { value: "", label: "Any owner" },
    { value: me.membershipId, label: "Me" },
    ...owners.options.filter((o) => o.value !== me.membershipId),
    ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
  ];
  const stageOptions = pipelines.flatMap((p) =>
    p.stages.map((s) => ({
      value: s.id,
      label: s.archivedAt ? `${s.name} (archived)` : s.name,
      ...(pipelines.length > 1 ? { detail: p.name } : {}),
    })),
  );
  const ownerLabel = (deal: Deal) =>
    deal.ownerName ? `${deal.ownerName}${deal.ownerMembershipId === me.membershipId ? " (you)" : ""}` : null;
  const sortBy = (sort: DealFilters["sort"]) =>
    setFilters({ sort, direction: filters.sort === sort && filters.direction === "desc" ? "asc" : "desc" });
  const sortHeader = (sort: DealFilters["sort"], label: string, className?: string) => {
    const active = filters.sort === sort;
    return (
      <th scope="col" className={cn("px-4 py-2.5 font-medium", className)} aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : undefined}>
        <button
          type="button"
          onClick={() => sortBy(sort)}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-xs font-medium text-ink-muted hover:text-ink"
        >
          {label}
          {active && (filters.direction === "asc" ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />)}
        </button>
      </th>
    );
  };

  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / filters.limit));
  const firstRow = (filters.page - 1) * filters.limit + 1;
  const pastEnd = Boolean(page.data && page.data.data.length === 0 && total > 0 && filters.page > pageCount);
  useEffect(() => {
    if (pastEnd) setUrl(`${pathname}${writeFilters({ ...filters, page: pageCount })}`, "replace");
  }, [pastEnd, pageCount, filters, pathname]);
  const scope = failureScope(page);
  const problem = scope === "load" ? dealFailure(page.error) : null;
  const href = (deal: Deal) => `/w/${workspaceId}/deals/${deal.id}`;

  return (
    <div className="grid min-w-0 gap-4">
      <ViewsBar
        views={views}
        allLabel="All deals"
        noun="deals"
        onOpen={(view) => openView(view)}
        onDone={onToast}
        needsAttention={page.data?.view?.needsAttention ? page.data.view : undefined}
      />
      <search className="flex flex-wrap items-end gap-3" aria-label="Filter deals">
        <SearchInput
          id="deals-search"
          label="Search deals"
          placeholder="Search deal titles"
          value={search}
          onValueChange={setSearch}
          className="min-w-0 flex-[1_1_14rem] md:max-w-sm"
        />
        {!filters.filter && pipelines.length > 1 && (
          <div className="w-full md:w-48">
            <SelectField
              id="deals-pipeline"
              label="Pipeline"
              hideLabel
              className="font-normal"
              emptyLabel="Any pipeline"
              value={filters.pipelineId}
              options={pipelines.map((p) => ({ value: p.id, label: p.name }))}
              onValueChange={(value) => setFilters({ pipelineId: value, stageId: "" })}
            />
          </div>
        )}
        {!filters.filter && (pipeline ?? (pipelines.length === 1 ? pipelines[0] : undefined)) && (
          <div className="w-full md:w-48">
            <SelectField
              id="deals-stage"
              label="Stage"
              hideLabel
              emptyLabel="Any stage"
              value={filters.stageId}
              options={(pipeline ?? pipelines[0])?.stages.map((s) => ({ value: s.id, label: s.archivedAt ? `${s.name} (archived)` : s.name })) ?? []}
              onValueChange={(value) => setFilters({ pipelineId: (pipeline ?? pipelines[0])?.id ?? "", stageId: value })}
            />
          </div>
        )}
        {!filters.filter && (
          <div className="w-full md:w-40">
            <SelectField
              id="deals-state"
              label="State"
              hideLabel
              emptyLabel="Any state"
              value={filters.state}
              options={(["open", "won", "lost"] as const).map((state) => ({ value: state, label: dealStateLabel[state] }))}
              onValueChange={(value) => setFilters({ state: value as DealFilters["state"] })}
            />
          </div>
        )}
        {!filters.filter && me.role !== "REP" && (
          <ComboboxField
            id="deals-owner"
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
        <FilterButton
          workspaceId={workspaceId}
          entity="deals"
          value={filters.filter}
          quick={quickConditions(filters)}
          members={owners.options}
          membersLoading={!owners.ready}
          pipelines={pipelines.map((p) => ({ value: p.id, label: p.name }))}
          stages={stageOptions}
          company={companyChoice}
          onApply={(filter) => setFilters({ ...noQuickFilters, filter })}
        />
        <ColumnsMenu workspaceId={workspaceId} entity="DEAL" chosen={filters.columns} onChange={(columns) => setFilters({ columns })} />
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
        <div className="md:ml-auto">
          <ExportButton
            workspaceId={workspaceId}
            entity="DEAL"
            permissions={me.permissions}
            list={{ filter: state.filter, q: filters.q, archived: filters.archived, sort: state.sort }}
            total={page.data?.total}
            shown={["title", "amount", "pipeline", "stage", "state", "owner", "company", "expectedCloseDate", ...filters.columns.map((key) => `custom.${key}`)]}
            viewName={views.active?.name}
            onDone={onToast}
          />
        </div>
      </search>

      {scope === "refresh" && <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />}
      {filters.filter && isUnusableFilter(page.error) ? (
        <UnusableFilter onClear={() => setFilters({ filter: "" })} />
      ) : problem ? (
        <ErrorState message={problem.message} requestId={problem.requestId} onRetry={() => void page.refetch()} />
      ) : page.isPending ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading deals" />
          <TableSkeleton {...dealList.table} />
        </div>
      ) : deals.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : filters.archived === "true" ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={onCreate}
          onReset={() => setUrl(`${pathname}${writeFilters(isFiltered(filters) ? { ...defaultFilters, archived: filters.archived, columns: filters.columns } : { ...defaultFilters, columns: filters.columns })}`)}
        />
      ) : (
        <>
          <section aria-busy={page.isPlaceholderData || undefined} aria-label="Deals" className={cn("relative hidden min-w-0 rounded-surface border border-border-subtle bg-surface md:block", page.isPlaceholderData && "opacity-60")}>
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
                <tr>
                  {sortHeader("title", "Deal")}
                  {sortHeader("amount", "Amount", "text-right [&>button]:flex-row-reverse")}
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Stage
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Owner
                  </th>
                  <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
                    Expected close
                  </th>
                  {sortHeader("createdAt", "Created", "hidden lg:table-cell")}
                  {custom.columns.map((field) =>
                    custom.sortable(field) ? (
                      <Fragment key={field.id}>{sortHeader(customSort(field.key), field.label)}</Fragment>
                    ) : (
                      <th key={field.id} scope="col" className="px-4 py-2.5 font-medium">
                        {field.label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {deals.map((deal) => (
                  <tr key={deal.id} className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={href(deal)} className="record-link">
                        {deal.title}
                      </Link>
                      {deal.archivedAt && (
                        <Badge tone="warning" className="ml-2 align-middle">
                          Archived
                        </Badge>
                      )}
                      <CompanyLine deal={deal} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{formatMoney(deal.amount, currency)}</td>
                    <td className="px-4 py-3">
                      <StageCell deal={deal} />
                    </td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]"><OwnerName name={ownerLabel(deal)} /></td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted lg:table-cell">
                      {deal.expectedCloseDate ? formatDay(deal.expectedCloseDate) : "—"}
                    </td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted lg:table-cell">{dateFormat.format(new Date(deal.createdAt))}</td>
                    <CustomTableCells columns={custom.columns} values={deal.customFields} currency={custom.currency} />
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul aria-busy={page.isPlaceholderData || undefined} aria-label="Deals" className={cn("m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden", page.isPlaceholderData && "opacity-60")}>
            {deals.map((deal) => (
              <li key={deal.id} className="grid min-w-0 gap-1 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <Link href={href(deal)} className="min-w-0 font-medium [overflow-wrap:anywhere]">
                    {deal.title}
                  </Link>
                  <span className="shrink-0 text-sm font-medium tabular-nums">{formatMoney(deal.amount, currency)}</span>
                </div>
                <CompanyLine deal={deal} />
                <span className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  <StageCell deal={deal} />
                  {deal.archivedAt && <Badge tone="warning">Archived</Badge>}
                  <span className="[overflow-wrap:anywhere]">{ownerLabel(deal) ?? "Unassigned"}</span>
                </span>
                <CustomRowFacts columns={custom.columns} values={deal.customFields} currency={custom.currency} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + deals.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <PageSizeSelect id="deals-page-size" sizes={pageSizes} value={filters.limit} onChange={(limit) => setFilters({ limit })} />
              <Pagination
                label="Deal pages"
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
    </div>
  );
}

function CompanyLine({ deal }: { deal: Deal }) {
  if (!deal.company) return null;
  return (
    <div className="text-meta text-ink-subtle [overflow-wrap:anywhere]">
      {deal.company.restricted ? "Restricted company" : deal.company.name}
    </div>
  );
}

/** Stage name with its category in words for closed deals, and the archived marker. */
function StageCell({ deal }: { deal: Deal }) {
  return (
    <Badge tone={categoryTone[deal.stage.category]} className="max-w-full truncate">
      {stageLabel(deal.stage)}
      {deal.stage.archived && " (archived)"}
    </Badge>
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
    empty: { title: "No deals yet", text: "Track each opportunity from first contact to close." },
    archived: { title: "No archived deals", text: "Deals you archive appear here and can be restored." },
    filtered: {
      title: query ? `No deals match “${query}”` : "No deals match these filters",
      text: "Check the spelling or clear the filters.",
    },
  }[kind];
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <Handshake className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{content.title}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">{content.text}</p>
      <div className="mt-2">
        {kind === "empty" ? (
          canCreate && (
            <Button variant="primary" onClick={onCreate}>
              New deal
            </Button>
          )
        ) : (
          <Button onClick={onReset}>{kind === "archived" ? "Show active deals" : "Clear filters"}</Button>
        )}
      </div>
    </div>
  );
}
