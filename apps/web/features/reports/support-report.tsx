"use client";
import type { ReactNode } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { cn } from "../../lib/cn";
import { zoneAbbreviation, zonedDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceSettings } from "../tenancy/public";
import { TicketPriorityBadge } from "../tickets/public";
import type { SupportQuery, SupportReportData } from "./api";
import { SupportReportSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { Figure, FigureRow } from "./figure";
import { formatMinutes, formatPeriod, percent, readPeriod } from "./period";
import { useSupportReport } from "./queries";
import { PeriodControls, useReportAddress } from "./report-toolbar";
import { tableStyle } from "./stage-chart";
import { assigneeName, bothTargets, decided, metText } from "./support-figures";

const number = new Intl.NumberFormat("en-GB");
const counted = (count: number, one: string) => `${number.format(count)} ${count === 1 ? one : `${one}s`}`;
const time = (minutes: number | null) => (minutes === null ? null : formatMinutes(minutes));
const definitions = {
  tickets: "The tickets created in this period.",
  firstResponse: "The median time from creating a ticket to the first reply to the customer. Nights and weekends count.",
  resolution: "The median time from creating a ticket to resolving it, for tickets that are resolved now. Nights, weekends and waiting for the customer count.",
  targets: "Of the first reply and solution targets that are decided, the share that was met. Targets count in business hours; one that is still running is left out.",
};

/** How many tickets came in during a period, how fast they were answered and solved, and how many targets were met. */
export function SupportReport({ workspaceId }: { workspaceId: string }) {
  const settings = useWorkspaceSettings(workspaceId);
  const { params, set } = useReportAddress();
  if (settings.isError && !settings.data) {
    return <ErrorState message={failureMessage(settings.error)} requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />;
  }
  if (!settings.data) {
    return (
      <div className="grid gap-6" aria-busy="true">
        <LoadingStatus label="Loading reports" />
        <ToolbarSkeleton />
        <SupportReportSkeleton />
      </div>
    );
  }
  const zone = settings.data.timezone;
  const period = readPeriod(new URLSearchParams(params.toString()), zonedDay(new Date(), zone));
  return (
    <>
      <div className="grid gap-3">
        <search className="flex flex-wrap items-start gap-3" aria-label="Report settings">
          <PeriodControls period={period} set={set} />
        </search>
        <p className="m-0 text-meta text-ink-muted">
          <span className="font-medium text-ink">{formatPeriod(period)}</span>. Dates in {zoneAbbreviation(zone)}.
        </p>
      </div>
      <p className="m-0 max-w-content text-sm text-ink-muted">Tickets you can see that were created in this period, and how they stand by now.</p>
      <Figures workspaceId={workspaceId} query={{ from: period.from, to: period.to }} />
    </>
  );
}

function Figures({ workspaceId, query }: { workspaceId: string; query: SupportQuery }) {
  const report = useSupportReport(workspaceId, query);
  const scope = failureScope(report);
  if (scope === "load") return <ErrorState message={failureMessage(report.error)} requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />;
  if (!report.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the report" />
        <SupportReportSkeleton />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />}
      <SupportPanels report={report.data} busy={report.isPlaceholderData} />
    </div>
  );
}

function SupportPanels({ report: { totals, byPriority, byAssignee }, busy }: { report: SupportReportData; busy: boolean }) {
  if (totals.tickets === 0) {
    return (
      <section aria-label="Support" aria-busy={busy || undefined} className={cn("rounded-surface border border-border-subtle bg-surface p-5", busy && "opacity-60")}>
        <p className="m-0 text-sm font-medium text-ink">No tickets in this period</p>
        <p className="mt-1 mb-0 text-sm text-ink-muted">Choose a longer period.</p>
      </section>
    );
  }
  const { firstResponse, resolution, slaMetRate } = totals;
  const both = bothTargets(totals);
  return (
    <section aria-label="Support" aria-busy={busy || undefined} className={cn("grid min-w-0 gap-4", busy && "opacity-60")}>
      <FigureRow>
        <Figure label="Tickets" definition={definitions.tickets} value={number.format(totals.tickets)} note={`${number.format(resolution.count)} resolved by now`} />
        <Figure
          label="First reply"
          definition={definitions.firstResponse}
          value={time(firstResponse.medianMinutes)}
          note={firstResponse.count ? `Median of ${counted(firstResponse.count, "ticket")}` : "No ticket has a reply yet"}
        />
        <Figure
          label="Time to solve"
          definition={definitions.resolution}
          value={time(resolution.medianMinutes)}
          note={resolution.count ? `Median of ${counted(resolution.count, "ticket")}` : "No ticket is resolved yet"}
        />
        <Figure
          label="Targets met"
          definition={definitions.targets}
          value={slaMetRate === null ? null : percent.format(slaMetRate)}
          note={decided(both) ? `${number.format(both.met)} met, ${number.format(both.missed)} missed` : "No target is decided yet"}
        />
      </FigureRow>
      <FiguresTable
        title="By priority"
        column="Priority"
        rows={byPriority.map((row) => ({ ...row, id: row.priority, label: <TicketPriorityBadge priority={row.priority} /> }))}
      />
      <FiguresTable title="By assignee" column="Assignee" rows={byAssignee.map((row) => ({ ...row, id: row.membershipId ?? "", label: assigneeName(row) }))} />
      <p className="m-0 max-w-content text-meta text-ink-muted">
        Tickets are listed under the member who has them now. Times are medians from when the ticket was created. Targets met counts only targets that are decided.
      </p>
    </section>
  );
}

type Row = SupportReportData["totals"] & { id: string; label: ReactNode };

function FiguresTable({ title, column, rows }: { title: string; column: string; rows: readonly Row[] }) {
  const met = (target: Row["resolution"]) => metText(target, (share) => percent.format(share));
  return (
    <section aria-label={title} className="grid min-w-0 content-start gap-3 rounded-surface border border-border-subtle bg-surface p-5">
      <h2 className="m-0 text-sm font-semibold text-ink">{title}</h2>
      <section
        aria-label={`${title}, table`}
        className="relative min-w-0 overflow-x-auto"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
        tabIndex={0}
      >
        <table className={tableStyle}>
          <thead>
            <tr>
              <th scope="col">{column}</th>
              {["Tickets", "First reply", "Reply targets met", "Time to solve", "Solution targets met"].map((name) => (
                <th key={name} scope="col" className="num">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className="min-w-36 border-t border-border-subtle !text-sm !text-ink [overflow-wrap:anywhere]">
                  {row.label}
                </th>
                <td className="num">{number.format(row.tickets)}</td>
                <td className="num">{time(row.firstResponse.medianMinutes) ?? "—"}</td>
                <td className="num">{met(row.firstResponse)}</td>
                <td className="num">{time(row.resolution.medianMinutes) ?? "—"}</td>
                <td className="num">{met(row.resolution)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </section>
  );
}
