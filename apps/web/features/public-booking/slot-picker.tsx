"use client";
import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Button } from "../../components/ui/button";
import { Calendar } from "../../components/ui/calendar";
import { Skeleton } from "../../components/ui/skeleton";
import { bookingFailureText, type SlotList } from "./api";
import { byDay, clockOf, dateOf, dateOfDay, dayOf, dayOfDate, monthStart } from "./times";

const DAY = 24 * 60 * 60 * 1000;
const monthName = (month: string) => new Intl.DateTimeFormat("en-US", { month: "long" }).format(dateOfDay(month));

/** Free times by day, in the visitor's zone, which they can change: they may book for where they will be. */
export function SlotPicker({ load, horizonDays, zone, onZoneChange, onPick, near = null, disabled = false }: {
  /** The free times from an instant on. A new function asks again. */
  load: (from: string, signal: AbortSignal) => Promise<SlotList>;
  horizonDays: number;
  zone: string;
  onZoneChange: (zone: string) => void;
  onPick: (startsAt: string) => void;
  /** A time chosen before: the picker opens on its day, so that a second choice starts where the first one was. */
  near?: string | null;
  disabled?: boolean;
}) {
  const [now] = useState(() => Date.now());
  const today = dayOf(new Date(now).toISOString(), zone);
  const lastMonth = dayOf(new Date(now + horizonDays * DAY).toISOString(), zone).slice(0, 7);
  const [month, setMonth] = useState((near ? dayOf(near, zone) : today).slice(0, 7));
  const [chosen, setChosen] = useState<string | null>(near && dayOf(near, zone));
  const [answer, setAnswer] = useState<{ asked: string; slots: string[] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const region = useRef<HTMLElement>(null);
  const asked = `${month}|${zone}|${attempt}`;

  useEffect(() => {
    const stop = new AbortController();
    setFailure(null);
    setAnswer(null);
    load(monthStart(month, zone), stop.signal)
      .then(({ slots }) => setAnswer({ asked, slots }))
      .catch((error: unknown) => !stop.signal.aborted && setFailure(bookingFailureText(error)));
    return () => stop.abort();
  }, [load, month, zone, asked]);

  // An answer for another month or zone may still be here for one frame.
  const slots = answer?.asked === asked ? answer.slots : null;
  const days = useMemo(() => byDay(slots ?? [], zone, month), [slots, zone, month]);
  const day = chosen && days.has(chosen) ? chosen : ([...days.keys()][0] ?? null);
  const times = day ? (days.get(day) ?? []) : [];

  return (
    <div className="grid min-w-0 gap-6 md:grid-cols-[auto_minmax(0,1fr)] md:gap-8">
      <Calendar
        mode="single"
        captionLayout="label"
        showOutsideDays={false}
        className="max-md:mx-auto"
        month={dateOfDay(month)}
        onMonthChange={(next) => {
          setMonth(dayOfDate(next).slice(0, 7));
          setChosen(null);
        }}
        startMonth={dateOfDay(today)}
        endMonth={dateOfDay(lastMonth)}
        selected={day ? dateOfDay(day) : undefined}
        onSelect={(next) => next && setChosen(dayOfDate(next))}
        disabled={(date) => disabled || !days.has(dayOfDate(date))}
      />
      <section ref={region} tabIndex={-1} aria-label="Free times" aria-busy={!slots && !failure} className="grid min-w-0 content-start gap-4 outline-none">
        <ZoneSelect zone={zone} onChange={onZoneChange} disabled={disabled} />
        {failure ? (
          <ErrorState message={failure} onRetry={() => {
              // The button goes with the message; the times come in its place.
              region.current?.focus();
              setAttempt((count) => count + 1);
            }} />
        ) : !slots ? (
          <>
            <LoadingStatus label="Loading free times" />
            <Skeleton className="h-5 w-32" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((place) => (
                <Skeleton key={place} className="h-(--control-height) rounded-control" />
              ))}
            </div>
          </>
        ) : !day ? (
          <div className="grid justify-items-start gap-3">
            <p role="status" className="m-0 text-sm text-ink-muted">
              No free times in {monthName(month)}.
            </p>
            {month < lastMonth && (
              <Button
                size="sm"
                onClick={() => {
                  region.current?.focus();
                  const next = dateOfDay(month);
                  setMonth(dayOfDate(new Date(next.getFullYear(), next.getMonth() + 1, 1)).slice(0, 7));
                }}
              >
                Show the next month
              </Button>
            )}
          </div>
        ) : (
          <>
            <h2 aria-live="polite" className="m-0 text-sm font-semibold text-ink">
              {dateOf(times[0] as string, zone)}
            </h2>
            <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3">
              {times.map((start) => (
                <li key={start} className="grid">
                  <Button className="h-(--control-height)" disabled={disabled} onClick={() => onPick(start)}>
                    {clockOf(start, zone)}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

/** A native select: phones bring their own list for it, which a visitor's many zones need. */
function ZoneSelect({ zone, onChange, disabled }: { zone: string; onChange: (zone: string) => void; disabled: boolean }) {
  // Browsers do not all know the same zones, so the list is made in the browser; until then the zone is its only entry.
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => setZones(Intl.supportedValuesOf("timeZone")), []);
  // The browser's own zone may be missing in its list, as UTC is, and must still be there to come back to.
  const [own] = useState(zone);
  const others = [...new Set([own, zone])].filter((name) => !zones.includes(name));
  return (
    <div className="grid gap-1.5">
      <label htmlFor="booking-zone" className="text-meta font-medium text-ink">
        Time zone
      </label>
      <span className="relative grid min-w-0">
        <select
          id="booking-zone"
          value={zone}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="h-(--control-height) w-full min-w-0 cursor-pointer appearance-none truncate rounded-control border border-border bg-surface pr-9 pl-3 font-sans text-[length:inherit] text-ink hover:enabled:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted"
        >
          {[...others, ...zones].map((name) => (
            <option key={name} value={name}>
              {name.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
      </span>
    </div>
  );
}

/** The visitor's own zone, known only in the browser; null while the page is drawn on the server. */
export function useOwnZone(): [string | null, (zone: string) => void] {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"), []);
  return [zone, setZone];
}

/** In place of the picker until the visitor's zone is known. */
export function SlotPickerSkeleton() {
  return (
    <div aria-busy="true" className="grid gap-6 md:grid-cols-[auto_minmax(0,1fr)] md:gap-8">
      <LoadingStatus label="Loading free times" />
      <Skeleton className="h-72 w-63 rounded-surface max-md:mx-auto" />
      <Skeleton className="h-40 w-full rounded-surface" />
    </div>
  );
}
