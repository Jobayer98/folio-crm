"use client";
import { ChartColumn, Info } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { cn } from "../../lib/cn";
import { formatDay } from "../engagement/public";
import { formatMoney } from "../sales/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { closedFilter, type ClosedDeals, type DashboardData } from "./api";
import { ChartSkeleton, ClosedSkeleton, DashboardContentSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { useClosedDeals, useDashboard, useFunnel } from "./queries";
import { ReportToolbar, useReportFilters, type ReportFilters } from "./report-toolbar";
import { FunnelPanel, dealCount } from "./stage-chart";

/**
 * Dashboard: the seven defined figures for a period, pipeline and owner kept in the address, the open pipeline by
 * stage, and the latest closed deals. A figure that would divide by zero shows a dash and says why. Without any deal it
 * invites to create one instead of drawing empty charts.
 */
export function Dashboard() {
  const workspaceId = useWorkspaceId();
  const filters = useReportFilters(workspaceId);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader title="Dashboard" description="How your pipeline is doing." />
      {filters.state === "failed" ? (
        <ErrorState message={failureMessage(filters.error)} requestId={failureReference(filters.error)} onRetry={filters.retry} />
      ) : filters.state === "loading" ? (
        <div className="grid gap-6" aria-busy="true">
          <LoadingStatus label="Loading the dashboard" />
          <ToolbarSkeleton />
          <DashboardContentSkeleton />
        </div>
      ) : (
        <>
          <ReportToolbar workspaceId={workspaceId} filters={filters} />
          <Content workspaceId={workspaceId} filters={filters} />
        </>
      )}
    </div>
  );
}

function Content({ workspaceId, filters }: { workspaceId: string; filters: ReportFilters }) {
  const { query } = filters;
  const dashboard = useDashboard(workspaceId, query);
  const scope = failureScope(dashboard);
  const failure = <ErrorState message={failureMessage(dashboard.error)} requestId={failureReference(dashboard.error)} onRetry={() => void dashboard.refetch()} />;
  if (scope === "load") {
    // A link may name a member this viewer may not report on. Trying again cannot help; choosing everyone does.
    if (!query.owner || !(dashboard.error instanceof ApiFailure) || dashboard.error.status !== 403) return failure;
    return (
      <div role="alert" className="grid justify-items-start gap-2 rounded-control bg-warning-tint px-4 py-3">
        <p className="m-0 text-sm text-ink">You can only see figures of members whose records you can see.</p>
        <Button size="sm" onClick={() => filters.set({ owner: "" })}>
          Show everyone you can see
        </Button>
      </div>
    );
  }
  if (!dashboard.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the dashboard" />
        <DashboardContentSkeleton />
      </div>
    );
  }
  const data = dashboard.data;
  return (
    <div className="grid min-w-0 gap-4">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(dashboard.error)} onRetry={() => void dashboard.refetch()} />}
      {data.hasDeals ? (
        <>
          <Figures data={data} filtered={Boolean(query.pipelineId)} busy={dashboard.isPlaceholderData} />
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Funnel workspaceId={workspaceId} filters={filters} />
            <Closed workspaceId={workspaceId} filters={filters} />
          </div>
        </>
      ) : (
        <NoDeals workspaceId={workspaceId} canCreate={filters.me.permissions.includes("deals.create")} data={data} />
      )}
    </div>
  );
}

const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 1 });
const days = (value: number) => `${value >= 10 ? Math.round(value) : value} ${value === 1 ? "day" : "days"}`;

/** What each figure means, as the written report definitions say it. */
const definitions = {
  openPipelineValue: "The amounts of all open deals added up, as they are now. The period does not change it.",
  weightedForecast: "Each open deal's amount times the probability of its stage, added up, as things are now. The period does not change it.",
  wonValue: "The closing amounts of deals won in the period, added up. Booked value, not cash received. A deal that is reopened no longer counts.",
  winRate: "Won deals divided by won plus lost deals, for deals closed in the period.",
  averageDealSize: "Won value divided by the number of won deals.",
  salesCycle: "The average time from creating a deal to winning it, for deals won in the period.",
  leadConversion: "Of the leads created in the period, the share that has been converted by now.",
};

function Figures({ data, filtered, busy }: { data: DashboardData; filtered: boolean; busy: boolean }) {
  const money = (amount: string) => formatMoney(amount, data.currency);
  const { openPipelineValue: open, weightedForecast, wonValue: won, winRate, averageDealSize: size, salesCycle: cycle } = data;
  const noneWon = "No deals won in this period";
  return (
    <section aria-label="Figures" aria-busy={busy || undefined} className={cn("grid min-w-0 gap-4", busy && "opacity-60")}>
      <Row>
        <Figure label="Open pipeline value" definition={definitions.openPipelineValue} value={money(open.value)} note={`${open.count} open ${open.count === 1 ? "deal" : "deals"}, now`} />
        <Figure label="Weighted forecast" definition={definitions.weightedForecast} value={money(weightedForecast.value)} note="Amounts times probability, now" />
        <Figure label="Won value" definition={definitions.wonValue} value={money(won.value)} note={won.count ? `${dealCount(won.count)} won` : noneWon} />
        <Figure
          label="Win rate"
          definition={definitions.winRate}
          value={winRate.value === null ? null : percent.format(winRate.value)}
          note={winRate.value === null ? "No deals closed in this period" : `${winRate.won} won, ${winRate.lost} lost`}
        />
      </Row>
      <Row>
        <Figure
          label="Average deal size"
          definition={definitions.averageDealSize}
          value={size.value === null ? null : money(size.value)}
          note={size.value === null ? noneWon : "Won value per won deal"}
        />
        <Figure
          label="Sales cycle"
          definition={definitions.salesCycle}
          value={cycle.days === null ? null : days(cycle.days)}
          note={cycle.days === null ? noneWon : "From creation to win, on average"}
        />
        <LeadConversion data={data.leadConversion} note={filtered ? ", all pipelines" : ""} />
      </Row>
    </section>
  );
}

function LeadConversion({ data, note }: { data: DashboardData["leadConversion"]; note: string }) {
  return (
    <Figure
      label="Lead conversion"
      definition={definitions.leadConversion}
      value={data.value === null ? null : percent.format(data.value)}
      note={data.value === null ? "No leads created in this period" : `${data.converted} of ${data.created} ${data.created === 1 ? "lead" : "leads"} created${note}`}
    />
  );
}

/** Figures side by side, divided by hairlines also where they wrap. */
function Row({ children }: { children: ReactNode }) {
  return (
    <dl className="m-0 grid grid-cols-2 overflow-hidden rounded-surface border border-border-subtle bg-surface lg:grid-cols-4 [&>div]:-mt-px [&>div]:-ml-px [&>div]:border-t [&>div]:border-l [&>div]:border-border-subtle">
      {children}
    </dl>
  );
}

function Figure({ label, definition, value, note }: { label: string; definition: string; value: string | null; note: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1 p-4 md:p-5">
      <dt className="flex min-w-0 items-center gap-1 text-meta text-ink-muted">
        <span className="min-w-0">{label}</span>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`What ${label.toLowerCase()} means`}
              className="inline-grid size-6 shrink-0 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-subtle hover:bg-surface-muted hover:text-ink"
            >
              <Info className="size-3.5" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 text-ink-muted" aria-label={label}>
            {definition}
          </PopoverContent>
        </Popover>
      </dt>
      <dd className="m-0 text-lg font-semibold tracking-tight text-ink tabular-nums [overflow-wrap:anywhere] md:text-xl">
        {value ?? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">No figure.</span>
          </>
        )}
      </dd>
      <dd className="m-0 text-xs text-ink-subtle">{note}</dd>
    </div>
  );
}

function Funnel({ workspaceId, filters }: { workspaceId: string; filters: ReportFilters }) {
  const { query, pipelines } = filters;
  const pipelineId = query.pipelineId || (pipelines[0]?.id ?? "");
  const funnel = useFunnel(workspaceId, pipelineId, query.owner, Boolean(pipelineId));
  // Deals may all belong to archived pipelines; then there is no active one to chart.
  if (!pipelineId) return null;
  const scope = failureScope(funnel);
  if (scope === "load") return <ErrorState message={failureMessage(funnel.error)} requestId={failureReference(funnel.error)} onRetry={() => void funnel.refetch()} />;
  if (!funnel.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the pipeline" />
        <ChartSkeleton title="Open pipeline by stage" />
      </div>
    );
  }
  const stageHref = (stageId: string) =>
    `/w/${workspaceId}/deals?${new URLSearchParams({ pipelineId, stageId, state: "open", ...(query.owner ? { owner: query.owner } : {}) })}`;
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(funnel.error)} onRetry={() => void funnel.refetch()} />}
      <FunnelPanel funnel={funnel.data} busy={funnel.isPlaceholderData} stageHref={stageHref} />
    </div>
  );
}

function Closed({ workspaceId, filters }: { workspaceId: string; filters: ReportFilters }) {
  const closed = useClosedDeals(workspaceId, filters.query);
  const scope = failureScope(closed);
  if (scope === "load") return <ErrorState message={failureMessage(closed.error)} requestId={failureReference(closed.error)} onRetry={() => void closed.refetch()} />;
  if (!closed.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading closed deals" />
        <ClosedSkeleton />
      </div>
    );
  }
  const { data: rows, total } = closed.data;
  return (
    <section
      aria-labelledby="closed-deals"
      aria-busy={closed.isPlaceholderData || undefined}
      className={cn("grid min-w-0 content-start gap-3 rounded-surface border border-border-subtle bg-surface p-5", closed.isPlaceholderData && "opacity-60")}
    >
      {scope === "refresh" && <RefreshFailure requestId={failureReference(closed.error)} onRetry={() => void closed.refetch()} />}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 id="closed-deals" className="m-0 text-sm font-semibold text-ink">
          Closed in this period
        </h2>
        {total > rows.length && (
          <Button asChild size="sm">
            <Link href={`/w/${workspaceId}/deals?${new URLSearchParams({ filter: closedFilter(filters.query) })}`}>View all {total}</Link>
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No deals closed in this period.</p>
      ) : (
        <ul className="m-0 grid list-none p-0">
          {rows.map((deal) => (
            <ClosedDeal key={deal.id} deal={deal} workspaceId={workspaceId} filters={filters} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ClosedDeal({ deal, workspaceId, filters }: { deal: ClosedDeals["data"][number]; workspaceId: string; filters: ReportFilters }) {
  const won = deal.stage.category === "WON";
  const details = [deal.ownerName, deal.closedAt && formatDay(deal.closedAt, filters.zone)].filter(Boolean).join(", ");
  return (
    <li className="flex min-w-0 items-start gap-3 border-t border-border-subtle py-2.5 first:border-t-0">
      <Badge tone={won ? "success" : "danger"}>{won ? "Won" : "Lost"}</Badge>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <Link href={`/w/${workspaceId}/deals/${deal.id}`} className="record-link [overflow-wrap:anywhere]">
          {deal.title}
        </Link>
        <span className="text-meta text-ink-subtle [overflow-wrap:anywhere]">{details}</span>
      </span>
      <span className="min-w-0 text-right text-sm text-ink tabular-nums [overflow-wrap:anywhere]">{formatMoney(deal.closingAmount ?? deal.amount, filters.currency)}</span>
    </li>
  );
}

function NoDeals({ workspaceId, canCreate, data }: { workspaceId: string; canCreate: boolean; data: DashboardData }) {
  return (
    <>
      <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
        <ChartColumn className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
        <h2 className="m-0 text-base font-semibold text-ink">No deals yet</h2>
        <p className="m-0 max-w-md text-sm text-ink-muted">Your pipeline value, win rate and forecast appear here once there are deals.</p>
        {canCreate && (
          <Button asChild variant="primary" className="mt-2">
            <Link href={`/w/${workspaceId}/deals?new=1`}>Create a deal</Link>
          </Button>
        )}
      </div>
      {data.leadConversion.created > 0 && (
        <Row>
          <LeadConversion data={data.leadConversion} note="" />
        </Row>
      )}
    </>
  );
}
