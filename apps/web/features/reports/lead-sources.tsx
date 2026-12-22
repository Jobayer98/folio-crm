"use client";
import type { AttributionGrouping } from "@folio/contracts/reports";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { cn } from "../../lib/cn";
import { zoneAbbreviation, zonedDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceSettings } from "../tenancy/public";
import type { AttributionData } from "./api";
import { ChartSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { formatPeriod, percent, readPeriod, type Period } from "./period";
import { useLeadSources } from "./queries";
import { PeriodControls, useReportAddress } from "./report-toolbar";
import { Bars, tableStyle } from "./stage-chart";

/** Bars beyond this many stop being comparable; the table lists every group. */
const BARS = 10;
const names: Record<AttributionGrouping, { title: string; column: string; none: string; option: string }> = {
  source: { title: "Leads by source", column: "Source", none: "No source", option: "By source" },
  campaign: { title: "Leads by campaign", column: "Campaign", none: "No campaign", option: "By campaign" },
};
const number = new Intl.NumberFormat("en-GB");
const leadCount = (count: number) => `${number.format(count)} ${count === 1 ? "lead" : "leads"}`;

/** Where captured leads came from and what became of them, by source or by campaign. */
export function LeadSourcesReport({ workspaceId }: { workspaceId: string }) {
  const settings = useWorkspaceSettings(workspaceId);
  const { params, set } = useReportAddress();
  const groupBy: AttributionGrouping = params.get("group") === "campaign" ? "campaign" : "source";
  if (settings.isError && !settings.data) {
    return <ErrorState message={failureMessage(settings.error)} requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />;
  }
  if (!settings.data) {
    return (
      <div className="grid gap-6" aria-busy="true">
        <LoadingStatus label="Loading reports" />
        <ToolbarSkeleton />
        <ChartSkeleton title={names[groupBy].title} />
      </div>
    );
  }
  const zone = settings.data.timezone;
  const period = readPeriod(new URLSearchParams(params.toString()), zonedDay(new Date(), zone));
  return (
    <>
      <div className="grid gap-3">
        <search className="flex flex-wrap items-start gap-3" aria-label="Report settings">
          <fieldset className="segmented">
            <legend className="sr-only">Group by</legend>
            {(["source", "campaign"] as const).map((option) => (
              <button key={option} type="button" aria-pressed={groupBy === option} onClick={() => set({ group: option === "source" ? "" : option })} className="segmented-item">
                {names[option].option}
              </button>
            ))}
          </fieldset>
          <PeriodControls period={period} set={set} />
        </search>
        <p className="m-0 text-meta text-ink-muted">
          <span className="font-medium text-ink">{formatPeriod(period)}</span>. Dates in {zoneAbbreviation(zone)}.
        </p>
      </div>
      <p className="m-0 max-w-content text-sm text-ink-muted">
        Leads you can see that arrived through a web form or a connected lead source in this period, and what has become of them by now. Leads added by hand or by import are not counted.
      </p>
      <Figures workspaceId={workspaceId} period={period} groupBy={groupBy} />
    </>
  );
}

function Figures({ workspaceId, period: { from, to }, groupBy }: { workspaceId: string; period: Period; groupBy: AttributionGrouping }) {
  const report = useLeadSources(workspaceId, { from, to, groupBy });
  const scope = failureScope(report);
  if (scope === "load") return <ErrorState message={failureMessage(report.error)} requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />;
  if (!report.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the report" />
        <ChartSkeleton title={names[groupBy].title} />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />}
      <LeadSourcesPanel report={report.data} busy={report.isPlaceholderData} />
    </div>
  );
}

function LeadSourcesPanel({ report, busy }: { report: AttributionData; busy: boolean }) {
  // The names follow the figures on screen, which may still be those of the grouping before.
  const { title, column, none } = names[report.groupBy];
  const label = (group: { label: string | null }) => group.label ?? none;
  const rate = (value: number | null) => (value === null ? "—" : percent.format(value));
  const bars = report.groups.slice(0, BARS);
  return (
    <section
      aria-label={title}
      aria-busy={busy || undefined}
      className={cn("grid min-w-0 content-start gap-5 rounded-surface border border-border-subtle bg-surface p-5", busy && "opacity-60")}
    >
      <h2 className="m-0 text-sm font-semibold text-ink">{title}</h2>
      {report.groups.length === 0 ? (
        <div>
          <p className="m-0 text-sm font-medium text-ink">No leads in this period</p>
          <p className="mt-1 mb-0 text-sm text-ink-muted">Choose a longer period.</p>
        </div>
      ) : (
        <>
          <Bars
            label={title}
            rows={bars.map((group) => ({
              id: group.key ?? "",
              label: label(group),
              text: `${label(group)} ${leadCount(group.leads)}, ${rate(group.conversionRate)} converted`,
              size: group.leads,
              value: leadCount(group.leads),
              detail: `${rate(group.conversionRate)} converted`,
            }))}
          />
          {report.groups.length > BARS && <p className="m-0 text-meta text-ink-muted">The chart shows the {BARS} largest. The table lists the rest.</p>}
          <section
            aria-label="Table"
            className="relative min-w-0 overflow-x-auto"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
            tabIndex={0}
          >
            <table className={tableStyle}>
              <thead>
                <tr>
                  <th scope="col">{column}</th>
                  {["Leads", "Converted", "Conversion rate", "Disqualified"].map((name) => (
                    <th key={name} scope="col" className="num">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.groups.map((group) => (
                  <tr key={group.key ?? ""}>
                    <td className="min-w-36 [overflow-wrap:anywhere]">{label(group)}</td>
                    <Counts counts={group} />
                  </tr>
                ))}
              </tbody>
              {report.groupCount > 1 && (
                <tfoot>
                  <tr className="font-medium">
                    <td>Total</td>
                    <Counts counts={report.totals} />
                  </tr>
                </tfoot>
              )}
            </table>
          </section>
          {report.groupCount > report.groups.length && (
            <p className="m-0 text-meta text-ink-muted">
              The {report.groups.length} largest of {number.format(report.groupCount)} campaigns are listed. The total covers all of them.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Counts({ counts }: { counts: AttributionData["totals"] }) {
  return (
    <>
      <td className="num">{number.format(counts.leads)}</td>
      <td className="num">{number.format(counts.converted)}</td>
      <td className="num">{counts.conversionRate === null ? "—" : percent.format(counts.conversionRate)}</td>
      <td className="num">{number.format(counts.disqualified)}</td>
    </>
  );
}
