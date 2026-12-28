"use client";
import type { DayRange } from "./range";
import { datePresets } from "./table/view";

/** The days that a page is about: a preset up to today, or two dates. */
export function RangeControl({ range, onChange }: { range: DayRange; onChange: (range: Pick<DayRange, "date" | "from" | "to">) => void }) {
  return (
    <span className="daterange">
      <select className="select" aria-label="Days shown" value={range.date} onChange={(event) => onChange({ ...range, date: event.target.value })}>
        {datePresets.map(({ value, label }) => (
          <option key={value} value={value}>
            {label.charAt(0).toUpperCase() + label.slice(1)}
          </option>
        ))}
        <option value="custom">Own dates</option>
      </select>
      {range.date === "custom" && (
        <>
          <input className="input" type="date" aria-label="From" value={range.from} max={range.to} onChange={(event) => event.target.value && onChange({ ...range, from: event.target.value })} />
          <span className="muted">to</span>
          <input className="input" type="date" aria-label="To" value={range.to} min={range.from} onChange={(event) => event.target.value && onChange({ ...range, to: event.target.value })} />
        </>
      )}
    </span>
  );
}
