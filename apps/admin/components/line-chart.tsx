"use client";
import { type PointerEvent, useEffect, useRef, useState } from "react";

export interface Series {
  label: string;
  /** Null where nothing was measured: the line has a gap there, never a zero. */
  values: ReadonlyArray<number | null>;
}
interface LineChartProps {
  /** What the chart shows, for those who cannot see it; the page offers the same numbers as a table. */
  label: string;
  series: readonly Series[];
  /** One per value: short for the axis, long for the tooltip. */
  times: ReadonlyArray<{ short: string; long: string }>;
  format: (value: number) => string;
  /** The axis reaches at least this far, so that noise near zero looks small. */
  atLeast: number;
}
const HEIGHT = 240;
const MARGIN = { top: 12, right: 12, bottom: 24, left: 48 };
const TICKS = 4;

/** A round step so that the ticks read well. */
function stepFor(max: number): number {
  const rough = max / TICKS;
  const power = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= rough) ?? 10) * power;
}

/** Lines over time on one axis from zero, with a crosshair that names every value at the pointer. */
export function LineChart({ label, series, times, format, atLeast }: LineChartProps) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number>();
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  const step = stepFor(Math.max(atLeast, ...series.flatMap(({ values }) => values.map((value) => value ?? 0))));
  const top = step * TICKS;
  const inner = { width: Math.max(0, width - MARGIN.left - MARGIN.right), height: HEIGHT - MARGIN.top - MARGIN.bottom };
  const x = (index: number) => MARGIN.left + (times.length > 1 ? (index / (times.length - 1)) * inner.width : inner.width / 2);
  const y = (value: number) => MARGIN.top + inner.height * (1 - value / top);
  const every = Math.max(1, Math.ceil(times.length / Math.max(2, Math.floor(inner.width / 72))));

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const left = event.clientX - event.currentTarget.getBoundingClientRect().left - MARGIN.left;
    setAt(Math.min(times.length - 1, Math.max(0, Math.round((left / Math.max(1, inner.width)) * (times.length - 1)))));
  };
  const shown = at === undefined ? undefined : times[at];
  return (
    <div className="chart" ref={frame} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(undefined)}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={label}>
          {Array.from({ length: TICKS + 1 }, (_, index) => index * step).map((value) => (
            <g key={value}>
              <line className="chart-grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(value)} y2={y(value)} />
              <text className="chart-tick" x={MARGIN.left - 8} y={y(value)} dy="0.32em" textAnchor="end">
                {format(Number(value.toPrecision(6)))}
              </text>
            </g>
          ))}
          {times.map(({ short, long }, index) =>
            index % every === 0 && x(index) <= width - MARGIN.right - 12 ? (
              <text key={long} className="chart-tick" x={x(index)} y={HEIGHT - 6} textAnchor={index === 0 ? "start" : "middle"}>
                {short}
              </text>
            ) : null,
          )}
          {at !== undefined && <line className="chart-cursor" x1={x(at)} x2={x(at)} y1={MARGIN.top} y2={MARGIN.top + inner.height} />}
          {series.map(({ label: name, values }, index) => (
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
                  <i data-line="" data-c={index + 1} />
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
