"use client";
import type { ReactNode } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { isRecordId } from "../../lib/record-id";
import { TeamReportExportButton } from "../data-transfer/public";
import { zoneAbbreviation, zonedDay } from "../engagement/public";
import { formatMoney } from "../sales/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useTeams, useWorkspaceSettings } from "../tenancy/public";
import type { TeamQuery, TeamReportData } from "./api";
import { TeamSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { formatMinutes, formatPeriod, percent, readPeriod } from "./period";
import { useTeamReport } from "./queries";
import { PeriodControls, useReportAddress } from "./report-toolbar";
import { tableStyle } from "./stage-chart";
import { hasWork, shownParts, type TeamPart } from "./team-figures";

type Row = TeamReportData["members"][number];
const number = new Intl.NumberFormat("en-GB");
const share = (value: number | null) => (value === null ? "—" : percent.format(value));

/** Each member's leads, deals, activities and tasks in a period, side by side; the period and team are in the address. */
export function TeamReport({ workspaceId }: { workspaceId: string }) {
  const settings = useWorkspaceSettings(workspaceId);
  const membership = useMembership(workspaceId);
  const { params, set } = useReportAddress();
  const failed = [settings, membership].find((query) => query.isError && query.data === undefined);
  if (failed) return <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />;
  if (!settings.data || !membership.data) {
    return (
      <div className="grid gap-6" aria-busy="true">
        <LoadingStatus label="Loading reports" />
        <ToolbarSkeleton />
        <TeamSkeleton />
      </div>
    );
  }
  const zone = settings.data.timezone;
  const { role, permissions } = membership.data;
  const period = readPeriod(new URLSearchParams(params.toString()), zonedDay(new Date(), zone));
  const team = params.get("team") ?? "";
  // A Rep has only their own row, so a colleague's link is read without its team.
  const query: TeamQuery = { from: period.from, to: period.to, teamId: role !== "REP" && isRecordId(team) ? team.toLowerCase() : "" };
  return (
    <>
      <div className="grid gap-3">
        <search className="flex flex-wrap items-start gap-3" aria-label="Report settings">
          <PeriodControls period={period} set={set} />
          {role !== "REP" && <TeamFilter workspaceId={workspaceId} teamId={query.teamId} onChange={(next) => set({ team: next })} />}
          <TeamReportExportButton
            key={`${query.from} ${query.to} ${query.teamId}`}
            workspaceId={workspaceId}
            permissions={permissions}
            report={{ from: query.from, to: query.to, ...(query.teamId ? { teamId: query.teamId } : {}) }}
          />
        </search>
        <p className="m-0 text-meta text-ink-muted">
          <span className="font-medium text-ink">{formatPeriod(period)}</span>. Amounts in {settings.data.currency}. Dates in {zoneAbbreviation(zone)}.
        </p>
      </div>
      <p className="m-0 max-w-content text-sm text-ink-muted">
        {role === "REP" ? "Your own work in this period." : "What each member did in this period."}{" "}
        {role === "OWNER" || role === "ADMIN" ? "Archived records are not counted." : "Only records you can see now are counted, without archived ones."}
      </p>
      <Figures workspaceId={workspaceId} query={query} onEveryone={() => set({ team: "" })} />
    </>
  );
}

function TeamFilter({ workspaceId, teamId, onChange }: { workspaceId: string; teamId: string; onChange: (teamId: string) => void }) {
  const teams = useTeams(workspaceId);
  const options = (teams.data ?? []).map(({ teamId: value, name }) => ({ value, label: name }));
  if (options.length === 0 && !teamId) return null;
  if (teamId && !options.some(({ value }) => value === teamId)) options.push({ value: teamId, label: "Another team" });
  return (
    <div className="w-full md:w-60">
      <SelectField id="report-team" label="Team" hideLabel emptyLabel="Everyone you can see" value={teamId} options={options} onValueChange={onChange} />
    </div>
  );
}

function Figures({ workspaceId, query, onEveryone }: { workspaceId: string; query: TeamQuery; onEveryone: () => void }) {
  const report = useTeamReport(workspaceId, query);
  const scope = failureScope(report);
  if (scope === "load") {
    // A link may name a team that is gone; asking again cannot help there.
    if (query.teamId && report.error instanceof ApiFailure && report.error.status === 404) {
      return (
        <div role="alert" className="grid justify-items-start gap-2 rounded-control bg-warning-tint px-4 py-3">
          <p className="m-0 text-sm text-ink">This team no longer exists.</p>
          <Button size="sm" onClick={onEveryone}>
            Show everyone you can see
          </Button>
        </div>
      );
    }
    return <ErrorState message={failureMessage(report.error)} requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />;
  }
  if (!report.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the report" />
        <TeamSkeleton />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />}
      <TeamPanel report={report.data} busy={report.isPlaceholderData} filtered={query.teamId !== ""} />
    </div>
  );
}

interface Column {
  part: TeamPart;
  name: string;
  value: (row: Row, currency: string) => ReactNode;
}
const count = (value: number | undefined) => (value === undefined ? "—" : number.format(value));
const columns: readonly Column[] = [
  { part: "leads", name: "Leads assigned", value: ({ leads }) => count(leads?.assigned) },
  { part: "leads", name: "Converted", value: ({ leads }) => count(leads?.converted) },
  { part: "leads", name: "Conversion rate", value: ({ leads }) => share(leads?.conversionRate ?? null) },
  { part: "deals", name: "Deals won", value: ({ deals }) => count(deals?.won) },
  { part: "deals", name: "Won value", value: ({ deals }, currency) => (deals ? formatMoney(deals.wonValue, currency) : "—") },
  { part: "deals", name: "Win rate", value: ({ deals }) => share(deals?.winRate ?? null) },
  { part: "activities", name: "Calls", value: ({ activities }) => count(activities?.calls) },
  { part: "activities", name: "Emails", value: ({ activities }) => count(activities?.emails) },
  { part: "activities", name: "Meetings", value: ({ activities }) => count(activities?.meetings) },
  { part: "activities", name: "Notes", value: ({ activities }) => count(activities?.notes) },
  { part: "tasks", name: "Tasks done", value: ({ tasks }) => count(tasks?.completed) },
  { part: "tasks", name: "Tasks overdue", value: ({ tasks }) => count(tasks?.overdue) },
  { part: "firstResponse", name: "First response", value: ({ medianFirstResponseMinutes: minutes }) => (minutes === null ? "—" : formatMinutes(minutes)) },
];
const definitions: ReadonlyArray<{ part: TeamPart; text: string }> = [
  { part: "leads", text: "Leads assigned: leads that became the member’s in this period. Converted: leads they converted in this period. Conversion rate: of the leads assigned in this period, the share they have converted by now." },
  { part: "deals", text: "Deals won and win rate: deals closed in this period, by who owns them now. Win rate is won ÷ (won + lost)." },
  { part: "activities", text: "Calls, emails, meetings and notes: activities the member logged, by the date they happened." },
  { part: "tasks", text: "Tasks done: completed in this period. Tasks overdue: still open past their due time when the period ended, or now if it has not ended." },
  { part: "firstResponse", text: "First response: the median time from a conversation’s first message to the member’s answer, for first answers sent in this period." },
];

function TeamPanel({ report, busy, filtered }: { report: TeamReportData; busy: boolean; filtered: boolean }) {
  const parts = shownParts(report.members);
  const shown = columns.filter(({ part }) => parts.has(part));
  return (
    <section
      aria-label="Team"
      aria-busy={busy || undefined}
      className={cn("grid min-w-0 content-start gap-5 rounded-surface border border-border-subtle bg-surface p-5", busy && "opacity-60")}
    >
      <h2 className="m-0 text-sm font-semibold text-ink">Team</h2>
      {!report.members.some(hasWork) ? (
        <div>
          <p className="m-0 text-sm font-medium text-ink">No activity in this period</p>
          <p className="mt-1 mb-0 text-sm text-ink-muted">{filtered ? "Choose a longer period or another team." : "Choose a longer period."}</p>
        </div>
      ) : (
        <>
          <section
            aria-label="Table"
            className="relative min-w-0 overflow-x-auto"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
            tabIndex={0}
          >
            <table className={tableStyle}>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  {shown.map(({ name }) => (
                    <th key={name} scope="col" className="num">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.members.map((row) => (
                  <tr key={row.membershipId}>
                    <th scope="row" className="min-w-36 border-t border-border-subtle !text-sm !text-ink [overflow-wrap:anywhere]">
                      {row.name} {!row.active && <Badge tone="neutral">Deactivated</Badge>}
                    </th>
                    {shown.map(({ name, value }) => (
                      <td key={name} className="num">
                        {value(row, report.currency)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul className="m-0 grid max-w-content list-none gap-1 p-0 text-meta text-ink-muted">
            {definitions
              .filter(({ part }) => parts.has(part))
              .map(({ part, text }) => (
                <li key={part}>{text}</li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}
