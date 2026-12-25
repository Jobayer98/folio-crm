"use client";
import { ChartLine, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Chart, type Series } from "./chart";
import { Button, Loading, Panel, Skeleton, State } from "./ui";

interface ChartPanelProps {
  title: string;
  description: string;
  /** Undefined until the first answer. */
  series: readonly Series[] | undefined;
  times: ReadonlyArray<{ short: string; long: string }>;
  /** What the times cover, such as "last 24 hours". */
  period: string;
  /** Heading of the times in the table. */
  timeLabel: string;
  format: (value: number) => string;
  axis?: (value: number) => string;
  atLeast: number;
  kind?: "line" | "bar";
  /** Shown while there is nothing to draw. */
  empty: { title: string; text: string };
  actions?: ReactNode;
}

/** A chart that can also be read as a table. */
export function ChartPanel({ title, description, series, times, period, timeLabel, format, axis, atLeast, kind, empty, actions }: ChartPanelProps) {
  const [table, setTable] = useState(false);
  const nothing = series?.every(({ values }) => values.every((value) => value === null));
  return (
    <Panel
      title={title}
      description={description}
      {...(series &&
        !nothing && {
          actions: (
            <>
              {actions}
              <Button small variant="ghost" icon={table ? ChartLine : Table2} onClick={() => setTable(!table)}>
                {table ? "Show chart" : "Show table"}
              </Button>
            </>
          ),
        })}
    >
      {!series ? (
        <Loading>
          <Skeleton height={240} />
        </Loading>
      ) : nothing ? (
        <State icon={ChartLine} title={empty.title}>
          {empty.text}
        </State>
      ) : (
        <div className="stack-sm">
          {series.length > 1 && !table && (
            <div className="legend">
              {series.map(({ label }, index) => (
                <span key={label}>
                  <i data-line={kind === "bar" ? undefined : ""} data-c={index + 1} />
                  {label}
                </span>
              ))}
            </div>
          )}
          {table ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the table scrolls, and the keyboard must be able to.
            <section className="chart-table" tabIndex={0} aria-label={`${title}, ${period}`}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{timeLabel}</th>
                    {series.map(({ label }) => (
                      <th key={label} scope="col" className="col-num">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {times.map(({ long }, index) => (
                    <tr key={long}>
                      <td>{long.replace(" UTC", "")}</td>
                      {series.map(({ label, values }) => {
                        const value = values[index] ?? null;
                        return (
                          <td key={label} className="col-num">
                            {value === null ? <span className="muted">Not measured</span> : format(value)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            <Chart label={`${title}, ${period}`} series={series} times={times} format={format} atLeast={atLeast} axis={axis} kind={kind} />
          )}
        </div>
      )}
    </Panel>
  );
}
