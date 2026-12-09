"use client";
import { ArrowDown, ArrowUp, Handshake, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Pagination } from "../../components/shared/pagination";
import { SelectField } from "../../components/shared/select-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useOwnerOptions } from "../customers/public";
import { failureReference, failureScope, type Schema } from "../tenancy/public";
import { pageSizes, type Deal, type DealFilters, type PageSize, type Pipeline } from "./api";
import { defaultFilters, isFiltered, readFilters, writeFilters } from "./filters";
import { categoryLabel, categoryTone, dealFailure, dealStateLabel, formatMoney } from "./labels";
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
}: {
  workspaceId: string;
  me: Schema["MyMembership"];
  currency: string;
  pipelines: readonly Pipeline[];
  canCreate: boolean;
  onCreate: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const owners = useOwnerOptions(workspaceId);
  const page = useDealPage(workspaceId, filters);

  // Filter and sort changes are history entries; typing a search only replaces the current entry. Any change but the
  // page number starts again at page 1.
  const setFilters = (next: Partial<DealFilters>, mode: "push" | "replace" = "push") =>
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

  const deals = page.data?.data ?? [];
  const pipeline = pipelines.find((p) => p.id === filters.pipelineId);
  const ownerOptions = [
    { value: "", label: "Any owner" },
    { value: me.membershipId, label: "Me" },
    ...owners.options.filter((o) => o.value !== me.membershipId),
    ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
  ];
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
    if (pastEnd) router.replace(`${pathname}${writeFilters({ ...filters, page: pageCount })}`);
  }, [pastEnd, pageCount, filters, pathname, router]);
  const scope = failureScope(page);
  const problem = scope === "load" ? dealFailure(page.error) : null;
  const href = (deal: Deal) => `/w/${workspaceId}/deals/${deal.id}`;

  return (
    <div className="grid min-w-0 gap-4">
      <search className="flex flex-wrap items-end gap-3" aria-label="Filter deals">
        <div className="relative min-w-0 flex-[1_1_16rem] md:max-w-sm">
          <label htmlFor="deals-search" className="sr-only">
            Search deals
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
          <input
            id="deals-search"
            type="search"
            maxLength={100}
            placeholder="Search deal titles"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="h-(--control-height) w-full min-w-0 rounded-control border border-border bg-surface pr-3 pl-9 font-sans text-[length:inherit] text-ink hover:border-ink-muted"
          />
        </div>
        {pipelines.length > 1 && (
          <div className="w-full md:w-52">
            <SelectField
              id="deals-pipeline"
              label="Pipeline"
              className="font-normal"
              emptyLabel="Any pipeline"
              value={filters.pipelineId}
              options={pipelines.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(event) => setFilters({ pipelineId: event.target.value, stageId: "" })}
            />
          </div>
        )}
        {(pipeline ?? (pipelines.length === 1 ? pipelines[0] : undefined)) && (
          <div className="w-full md:w-52">
            <SelectField
              id="deals-stage"
              label="Stage"
              emptyLabel="Any stage"
              value={filters.stageId}
              options={(pipeline ?? pipelines[0])?.stages.map((s) => ({ value: s.id, label: s.archivedAt ? `${s.name} (archived)` : s.name })) ?? []}
              onChange={(event) => setFilters({ pipelineId: (pipeline ?? pipelines[0])?.id ?? "", stageId: event.target.value })}
            />
          </div>
        )}
        <div className="w-full md:w-40">
          <SelectField
            id="deals-state"
            label="State"
            emptyLabel="Any state"
            value={filters.state}
            options={(["open", "won", "lost"] as const).map((state) => ({ value: state, label: dealStateLabel[state] }))}
            onChange={(event) => setFilters({ state: event.target.value as DealFilters["state"] })}
          />
        </div>
        {me.role !== "REP" && (
          <ComboboxField
            id="deals-owner"
            label="Owner"
            className="w-full md:w-56"
            value={filters.owner}
            onChange={(owner) => setFilters({ owner })}
            options={ownerOptions}
            searchPlaceholder="Search members"
            emptyText="No member matches."
          />
        )}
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

      {scope === "refresh" && <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />}
      {problem ? (
        <ErrorState message={problem.message} requestId={problem.requestId} onRetry={() => void page.refetch()} />
      ) : page.isPending ? (
        <div className="overflow-hidden rounded-control border border-border-subtle" aria-busy="true">
          <LoadingStatus label="Loading deals" />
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
      ) : deals.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : filters.archived === "true" ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={onCreate}
          onReset={() => router.push(`${pathname}${writeFilters(isFiltered(filters) ? { ...defaultFilters, archived: filters.archived } : defaultFilters)}`)}
        />
      ) : (
        <>
          <section aria-busy={page.isPlaceholderData || undefined} aria-label="Deals" className={cn("relative hidden min-w-0 rounded-control border border-border-subtle md:block", page.isPlaceholderData && "opacity-60")}>
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-muted [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface-subtle [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-control [&_th:last-child]:rounded-tr-control">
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
                </tr>
              </thead>
              <tbody>
                {deals.map((deal) => (
                  <tr key={deal.id} className="align-top [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={href(deal)} className="font-medium">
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
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]">{ownerLabel(deal) ?? <Badge>Unassigned</Badge>}</td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted lg:table-cell">
                      {deal.expectedCloseDate ? formatDay(deal.expectedCloseDate) : "—"}
                    </td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted lg:table-cell">{dateFormat.format(new Date(deal.createdAt))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul aria-busy={page.isPlaceholderData || undefined} aria-label="Deals" className={cn("m-0 grid list-none overflow-hidden rounded-control border border-border-subtle p-0 md:hidden", page.isPlaceholderData && "opacity-60")}>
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
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + deals.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="deals-page-size" className="text-sm text-ink-muted">
                  Rows per page
                </label>
                <select
                  id="deals-page-size"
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
    <div className="text-sm text-ink-muted [overflow-wrap:anywhere]">
      {deal.company.restricted ? "Restricted company" : deal.company.name}
    </div>
  );
}

/** Stage name with its category in words for closed deals, and the archived marker. */
function StageCell({ deal }: { deal: Deal }) {
  return (
    <Badge tone={categoryTone[deal.stage.category]} className="max-w-full truncate">
      {deal.stage.category === "OPEN" ? deal.stage.name : `${categoryLabel[deal.stage.category]} · ${deal.stage.name}`}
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
    <div className="grid justify-items-center gap-2 rounded-control border border-dashed border-border-subtle px-6 py-10 text-center">
      <Handshake className="size-7 text-ink-subtle" aria-hidden="true" />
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
