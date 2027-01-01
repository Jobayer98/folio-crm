"use client";
import { maxHoursPerDay, workingHoursProblem, type WorkingHours as Stretch } from "@folio/contracts/calendar";
import { Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { clock12, parseClock } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { failureMessage, failureReference, failureScope, timeZones } from "../tenancy/public";
import type { Availability } from "./api";
import { WorkingHoursSkeleton } from "./calendar-skeleton";
import { weekdays } from "./labels";
import { useSaveWorkingHours, useWorkingHours } from "./queries";

interface Row {
  key: number;
  weekday: number;
  start: string;
  end: string;
}
let serial = 0;
const row = (weekday: number, start: string, end: string): Row => {
  serial += 1;
  return { key: serial, weekday, start, end };
};
const clock = (minutes: number) => clock12(`${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
const minutes = (text: string) => {
  const time = parseClock(text);
  return time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null;
};
const rowsOf = (hours: readonly Stretch[]) => hours.map((one) => row(one.weekday, clock(one.startMinute), clock(one.endMinute)));

/** The rows as the API takes them, or the message of the first weekday whose times do not work. */
function read(rows: readonly Row[]): { hours: Stretch[] } | { weekday: number; message: string } {
  const hours: Stretch[] = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const day: Stretch[] = [];
    for (const one of rows) {
      if (one.weekday !== weekday) continue;
      const [startMinute, endMinute] = [minutes(one.start), minutes(one.end)];
      if (startMinute === null || endMinute === null) return { weekday, message: "Enter times such as 9:00 AM." };
      // Midnight ends a day; it cannot begin and end one.
      day.push({ weekday, startMinute, endMinute: endMinute === 0 ? 24 * 60 : endMinute });
    }
    const message = workingHoursProblem(day);
    if (message) return { weekday, message };
    hours.push(...day.sort((a, b) => a.startMinute - b.startMinute));
  }
  return { hours };
}

/** The reader's own working hours: the times customers will be able to book. */
export function WorkingHours({ workspaceId, canWrite, onSaved }: { workspaceId: string; canWrite: boolean; onSaved: (message: string) => void }) {
  const query = useWorkingHours(workspaceId);
  if (failureScope(query) === "load") {
    return <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading working hours" />
        <WorkingHoursSkeleton />
      </div>
    );
  }
  return <HoursForm workspaceId={workspaceId} saved={query.data} canWrite={canWrite} onSaved={onSaved} />;
}

function HoursForm({ workspaceId, saved, canWrite, onSaved }: { workspaceId: string; saved: Availability; canWrite: boolean; onSaved: (message: string) => void }) {
  const [zone, setZone] = useState(saved.timeZone);
  const [rows, setRows] = useState(() => rowsOf(saved.hours));
  const [problem, setProblem] = useState<{ weekday: number; message: string } | null>(null);
  const save = useSaveWorkingHours(workspaceId);
  const locked = !canWrite || save.isPending;

  const change = (next: (current: Row[]) => Row[]) => {
    setRows(next);
    setProblem(null);
  };
  /** After the rows were drawn: the button that was pressed may be gone, or now belongs to another row. */
  const focusRow = (key: number | undefined) => key !== undefined && requestAnimationFrame(() => document.getElementById(`hours-${key}-start`)?.focus());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = read(rows);
    if ("message" in result) {
      setProblem(result);
      document.getElementById(`hours-${rows.find((one) => one.weekday === result.weekday)?.key}-start`)?.focus();
      return;
    }
    setProblem(null);
    save.mutate(
      { timeZone: zone, hours: result.hours },
      {
        onSuccess: (now) => {
          setRows(rowsOf(now.hours));
          setZone(now.timeZone);
          onSaved("Working hours saved.");
        },
      },
    );
  };

  return (
    <form noValidate className="grid max-w-record gap-5" onSubmit={submit}>
      <p className="m-0 text-sm text-ink-muted">
        {!canWrite ? "Your role in this workspace can't change your working hours." : saved.hours.length === 0 ? "You have not set working hours yet. Switch on the days you work." : "The times you are available for meetings, week after week."}
      </p>
      {save.error && <ErrorState message={failureMessage(save.error)} requestId={failureReference(save.error)} />}
      <div className="max-w-sm">
        <ComboboxField
          id="hours-zone"
          label="Time zone"
          required
          value={zone}
          selectedLabel={zone}
          onChange={setZone}
          options={timeZones()}
          searchPlaceholder="Search time zones"
          emptyText="No time zone matches."
          disabled={locked}
        />
      </div>
      <div className="rounded-surface border border-border-subtle bg-surface">
        {weekdays.map((name, place) => {
          const weekday = place + 1;
          const day = rows.filter((one) => one.weekday === weekday);
          const error = problem?.weekday === weekday ? problem.message : null;
          return (
            <fieldset key={name} disabled={locked} className="m-0 grid min-w-0 gap-3 border-0 border-t border-border-subtle px-5 py-3 [&:first-of-type]:border-t-0 md:grid-cols-[11rem_minmax(0,1fr)]">
              <legend className="sr-only">{name}</legend>
              <div className="flex h-(--control-height) items-center gap-3">
                <Switch
                  checked={day.length > 0}
                  disabled={locked}
                  aria-label={`Available on ${name}`}
                  onCheckedChange={(on) => change((current) => (on ? [...current, row(weekday, "9:00 AM", "5:00 PM")] : current.filter((one) => one.weekday !== weekday)))}
                />
                <span className="text-sm font-medium text-ink">{name}</span>
              </div>
              <div className={cn("grid min-w-0 gap-2", day.length === 0 && "max-md:hidden")}>
                {day.length === 0 && <span className="flex h-(--control-height) items-center text-sm text-ink-subtle">Not available</span>}
                {day.map((one, index) => (
                  <div key={one.key} className="flex min-w-0 items-center gap-2">
                    {(["start", "end"] as const).map((side) => (
                      <span key={side} className="contents">
                        {side === "end" && <span className="text-sm text-ink-muted">to</span>}
                        <Input
                          id={`hours-${one.key}-${side}`}
                          aria-label={`${name}, ${side === "start" ? "from" : "to"}${day.length > 1 ? `, time ${index + 1}` : ""}`}
                          aria-invalid={Boolean(error)}
                          aria-describedby={error ? `hours-error-${weekday}` : undefined}
                          autoComplete="off"
                          placeholder="9:00 AM"
                          className="w-28"
                          value={one[side]}
                          onChange={(event) => change((current) => current.map((other) => (other.key === one.key ? { ...other, [side]: event.target.value } : other)))}
                          onBlur={() => {
                            const time = parseClock(one[side]);
                            if (time) setRows((current) => current.map((other) => (other.key === one.key ? { ...other, [side]: clock12(time) } : other)));
                          }}
                        />
                      </span>
                    ))}
                    {day.length > 1 && (
                      <Button variant="ghost" size="icon" aria-label={`Remove time ${index + 1} of ${name}`} onClick={() => {
                        change((current) => current.filter((other) => other.key !== one.key));
                        focusRow((day[index + 1] ?? day[index - 1])?.key);
                      }}>
                        <X aria-hidden="true" />
                      </Button>
                    )}
                    {/* Takes the place of the last row's add button, so that on a phone the times stay below each other. */}
                    {index < day.length - 1 && day.length < maxHoursPerDay && <span aria-hidden="true" className="w-(--control-height) shrink-0 md:hidden" />}
                    {index === day.length - 1 && day.length < maxHoursPerDay && (
                      <Button variant="ghost" size="icon" aria-label={`Add a time on ${name}`} onClick={() => {
                        const added = row(weekday, "", "");
                        change((current) => [...current, added]);
                        focusRow(added.key);
                      }}>
                        <Plus aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                ))}
                {error && (
                  <span role="alert" id={`hours-error-${weekday}`} className="text-meta text-danger">
                    {error}
                  </span>
                )}
              </div>
            </fieldset>
          );
        })}
      </div>
      {canWrite && (
        <div>
          <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
            Save working hours
          </Button>
        </div>
      )}
    </form>
  );
}
