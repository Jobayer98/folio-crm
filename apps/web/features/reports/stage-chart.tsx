"use client";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { formatMoney } from "../sales/public";
import type { FunnelData, StageDurationData } from "./api";
import { formatHours } from "./period";

export interface BarRow {
  id: string;
  label: ReactNode;
  /** The label and value in words, for the chart's description. */
  text: string;
  /** Length of the bar, relative to the longest. */
  size: number;
  value: string;
  detail: string;
}

/** Horizontal bars of one measure. A picture for assistive technology; the table beside it holds the same numbers. */
export function Bars({ label, rows }: { label: string; rows: readonly BarRow[] }) {
  const longest = Math.max(...rows.map((row) => row.size), 0);
  return (
    <div role="img" aria-label={`${label}: ${rows.map((row) => row.text).join("; ")}`} className="grid gap-3">
      {rows.map((row) => (
        <div
          key={row.id}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm md:grid-cols-[9rem_minmax(0,1fr)_minmax(7rem,auto)]"
        >
          <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{row.label}</span>
          <span className="h-7 overflow-hidden rounded-inline bg-surface-subtle max-md:order-last max-md:col-span-2 max-md:h-4">
            <span className="block h-full rounded-inline bg-action" style={{ width: longest > 0 ? `${(row.size / longest) * 100}%` : 0 }} />
          </span>
          <span className="text-right text-ink tabular-nums">
            {row.value}
            <span className="block text-xs text-ink-subtle">{row.detail}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** A chart with its numbers as a table behind a switch; each is one click or key press away. */
export function ChartPanel({ title, chart, table, busy }: { title: string; chart: ReactNode; table: ReactNode; busy?: boolean | undefined }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      aria-busy={busy || undefined}
      className={cn("grid min-w-0 content-start gap-4 rounded-surface border border-border-subtle bg-surface p-5", busy && "opacity-60")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="m-0 min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
          {title}
        </h2>
        <fieldset className="segmented">
          <legend className="sr-only">Show as</legend>
          {(["chart", "table"] as const).map((option) => (
            <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)} className="segmented-item">
              {option === "chart" ? "Chart" : "Table"}
            </button>
          ))}
        </fieldset>
      </div>
      {view === "chart" ? (
        chart
      ) : (
        <section
          aria-label="Table"
          className="relative min-w-0 overflow-x-auto"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
          tabIndex={0}
        >
          {table}
        </section>
      )}
    </section>
  );
}

export const dealCount = (count: number) => `${count} ${count === 1 ? "deal" : "deals"}`;
export const tableStyle =
  "w-full border-separate border-spacing-0 text-left text-sm [&_td]:border-t [&_td]:border-border-subtle [&_td]:px-2 [&_td]:py-2 [&_th]:px-2 [&_th]:py-2 [&_th]:text-xs [&_th]:font-medium [&_th]:text-ink-subtle [&_.num]:text-right [&_td.num]:whitespace-nowrap [&_.num]:tabular-nums";
export const stageName = (stage: { name: string; archived: boolean }) => (stage.archived ? `${stage.name} (archived)` : stage.name);

function NothingToDraw({ title, text }: { title: string; text: string }) {
  return (
    <section aria-label={title} className="grid content-start gap-2 rounded-surface border border-border-subtle bg-surface p-5">
      <h2 className="m-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{title}</h2>
      <p className="m-0 text-sm text-ink-muted">{text}</p>
    </section>
  );
}

/** Open deals by stage, as they are now. `stageHref` opens the deals behind a stage. */
export function FunnelPanel({ funnel, busy, stageHref }: { funnel: FunnelData; busy?: boolean; stageHref: (stageId: string) => string }) {
  const money = (amount: string) => formatMoney(amount, funnel.currency);
  const title = `Open pipeline by stage: ${funnel.pipeline.name}`;
  if (funnel.stages.every((stage) => stage.count === 0)) {
    return <NothingToDraw title={title} text="No open deals in this pipeline." />;
  }
  return (
    <ChartPanel
      title={title}
      busy={busy}
      chart={
        <Bars
          label="Open value by stage, now"
          rows={funnel.stages.map((stage) => ({
            id: stage.stageId,
            label: (
              <>
                {stageName(stage)} <span className="text-ink-subtle tabular-nums">{stage.probability}%</span>
              </>
            ),
            text: `${stageName(stage)} ${money(stage.value)}, ${dealCount(stage.count)}`,
            size: Number(stage.value),
            value: money(stage.value),
            detail: dealCount(stage.count),
          }))}
        />
      }
      table={
        <table className={tableStyle}>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              {["Probability", "Deals", "Value", "Weighted"].map((name) => (
                <th key={name} scope="col" className="num">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {funnel.stages.map((stage) => (
              <tr key={stage.stageId}>
                <td className="min-w-36 [overflow-wrap:anywhere]">
                  <Link href={stageHref(stage.stageId)} className="record-link">
                    {stageName(stage)}
                  </Link>
                </td>
                <td className="num">{stage.probability}%</td>
                <td className="num">{stage.count}</td>
                <td className="num">{money(stage.value)}</td>
                <td className="num">{money(stage.weightedValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}

const visitCount = (count: number) => (count === 0 ? "No visits" : `${count} ${count === 1 ? "visit" : "visits"}`);
/** A length in words, or a dash that assistive technology reads as "No figure". */
function Length({ hours }: { hours: number | null }) {
  if (hours !== null) return formatHours(hours);
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">No figure.</span>
    </>
  );
}

/** How long deals stayed in each open stage, for the visits that began in the period. */
export function StageDurationPanel({ report, busy }: { report: StageDurationData; busy?: boolean }) {
  const title = `Time in each stage: ${report.pipeline.name}`;
  if (report.stages.every((stage) => stage.visits === 0)) return <NothingToDraw title={title} text="No deals entered a stage of this pipeline in this period." />;
  return (
    <ChartPanel
      title={title}
      busy={busy}
      chart={
        <Bars
          label="Average time in stage"
          rows={report.stages.map((stage) => ({
            id: stage.stageId,
            label: stageName(stage),
            text: stage.averageHours === null ? `${stageName(stage)} no visits` : `${stageName(stage)} ${formatHours(stage.averageHours)}, ${visitCount(stage.visits)}`,
            size: stage.averageHours ?? 0,
            value: stage.averageHours === null ? "—" : formatHours(stage.averageHours),
            detail: visitCount(stage.visits),
          }))}
        />
      }
      table={
        <table className={tableStyle}>
          <thead>
            <tr>
              <th scope="col">Stage</th>
              {["Average", "Median", "Visits", "Still in stage"].map((name) => (
                <th key={name} scope="col" className="num">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.stages.map((stage) => (
              <tr key={stage.stageId}>
                <td className="min-w-36 [overflow-wrap:anywhere]">{stageName(stage)}</td>
                <td className="num">
                  <Length hours={stage.averageHours} />
                </td>
                <td className="num">
                  <Length hours={stage.medianHours} />
                </td>
                <td className="num">{stage.visits}</td>
                <td className="num">{stage.inProgress}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    />
  );
}
