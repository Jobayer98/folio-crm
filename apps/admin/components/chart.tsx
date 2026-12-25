"use client";
import { type PointerEvent, useEffect, useRef, useState } from "react";

export interface Series {
  label: string;
  /** Null where nothing was measured: the line has a gap there, never a zero. */
  values: ReadonlyArray<number | null>;
}
interface ChartProps {
  /** What the chart shows, for those who cannot see it; the page offers the same numbers as a table. */
  label: string;
  series: readonly Series[];
  /** One per value: short for the axis, long for the tooltip. */
  times: ReadonlyArray<{ short: string; long: string }>;
  format: (value: number) => string;
  /** The axis reaches at least this far, so that noise near zero looks small. */
  atLeast: number;
  /** Shorter words for the axis, where a full value does not fit. */
  axis?: ((value: number) => string) | undefined;
  /** Bars stand for what happened within a time, a line for how something stood at one. */
  kind?: "line" | "bar" | undefined;
}
const HEIGHT = 240;
const MARGIN = { top: 12, right: 12, bottom: 24, left: 48 };
const TICKS = 4;
const BAR = { width: 14, gap: 2, corner: 4 };

/** A round step so that the ticks read well. Bars count things, and there is no half of one. */
function stepFor(max: number, whole: boolean): number {
  const rough = max / TICKS;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= rough && (!whole || Number.isInteger(factor * power))) ?? 10) * power;
}

/** Values over time on one axis from zero. The pointer brings up every value of a time, by name. */
export function Chart({ label, series, times, format, atLeast, axis = format, kind = "line" }: ChartProps) {
  const bars = kind === "bar";
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number>();
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const step = stepFor(Math.max(atLeast, ...series.flatMap(({ values }) => values.map((value) => value ?? 0))), bars);
  const top = step * TICKS;
  const inner = { width: Math.max(0, width - MARGIN.left - MARGIN.right), height: HEIGHT - MARGIN.top - MARGIN.bottom };
  const band = inner.width / Math.max(1, times.length);
  const x = (index: number) => MARGIN.left + (bars ? (index + 0.5) * band : times.length > 1 ? (index / (times.length - 1)) * inner.width : inner.width / 2);
  const y = (value: number) => MARGIN.top + inner.height * (1 - value / top);
  const every = Math.max(1, Math.ceil(times.length / Math.max(2, Math.floor(inner.width / 72))));

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const left = event.clientX - event.currentTarget.getBoundingClientRect().left - MARGIN.left;
    const index = bars ? Math.floor(left / Math.max(1, band)) : Math.round((left / Math.max(1, inner.width)) * (times.length - 1));
    setAt(Math.min(times.length - 1, Math.max(0, index)));
  };
  const shown = at === undefined ? undefined : times[at];
  const barWidth = Math.max(2, Math.min(BAR.width, (band * 0.7) / series.length - BAR.gap));
  const barLeft = (index: number, place: number) => x(index) - (series.length * (barWidth + BAR.gap) - BAR.gap) / 2 + place * (barWidth + BAR.gap);
  return (
    <div className="chart" ref={frame} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(undefined)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={label}>
          {Array.from({ length: TICKS + 1 }, (_, index) => index * step).map((value) => (
            <g key={value}>
              <line className="chart-grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(value)} y2={y(value)} />
              <text className="chart-tick" x={MARGIN.left - 8} y={y(value)} dy="0.32em" textAnchor="end">
                {axis(Number(value.toPrecision(6)))}
              </text>
            </g>
          ))}
          {times.map(({ short, long }, index) =>
            index % every === 0 && x(index) <= width - MARGIN.right - 12 ? (
              <text key={long} className="chart-tick" x={x(index)} y={HEIGHT - 6} textAnchor={index === 0 && !bars ? "start" : "middle"}>
                {short}
              </text>
            ) : null,
          )}
          {at !== undefined && bars && <rect className="chart-band" x={x(at) - band / 2} y={MARGIN.top} width={band} height={inner.height} />}
          {at !== undefined && !bars && <line className="chart-cursor" x1={x(at)} x2={x(at)} y1={MARGIN.top} y2={MARGIN.top + inner.height} />}
          {bars &&
            series.map(({ label: name, values }, place) => (
              <g key={name} data-c={place + 1}>
                {values.map((value, index) => (value ? <path key={times[index]?.long} className="chart-bar" d={barOf(barLeft(index, place), y(value), barWidth, y(0))} /> : null))}
              </g>
            ))}
          {!bars && series.map(({ label: name, values }, index) => (
            <g key={name} data-c={index + 1}>
              <path className="chart-line" d={pathOf(values, x, y)} />
              {values.map((value, position) => {
                const alone = (values[position - 1] ?? null) === null && (values[position + 1] ?? null) === null;
                return value !== null && (alone || position === at) ? <circle key={times[position]?.long} className="chart-dot" cx={x(position)} cy={y(value)} r={position === at ? 4 : 2.5} /> : null;
              })}
            </g>
          ))}
        </svg>
      )}
      {at !== undefined && shown && (
        <div className="chart-tip" style={{ left: x(at), top: MARGIN.top }} data-side={x(at) > width / 2 ? "left" : "right"}>
          <span className="muted">{shown.long}</span>
          {series.map(({ label: name, values }, index) => {
            const value = values[at] ?? null;
            return (
              <span key={name} className="legend">
                <span>
                  <i data-line={bars ? undefined : ""} data-c={index + 1} />
                  {name}
                </span>
                <strong>{value === null ? "Not measured" : format(value)}</strong>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Rounded at the value, square on the axis. */
function barOf(left: number, top: number, width: number, bottom: number): string {
  const corner = Math.min(BAR.corner, width / 2, bottom - top);
  const right = left + width;
  return `M${left} ${bottom}V${top + corner}Q${left} ${top} ${left + corner} ${top}H${right - corner}Q${right} ${top} ${right} ${top + corner}V${bottom}Z`;
}

function pathOf(values: ReadonlyArray<number | null>, x: (index: number) => number, y: (value: number) => number): string {
  let open = false;
  return values
    .map((value, index) => {
      if (value === null) {
        open = false;
        return "";
      }
      const part = `${open ? "L" : "M"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
      open = true;
      return part;
    })
    .join("");
}
