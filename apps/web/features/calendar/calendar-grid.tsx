"use client";
import { Check, Lock, UserX, X } from "lucide-react";
import type { CSSProperties } from "react";
import { clock12 } from "../../lib/clock";
import { cn } from "../../lib/cn";
import type { BusyTime, Meeting } from "./api";
import { statusLabel } from "./labels";
import { daysOf, hoursShown, lanes, longDay, minBlockMinutes, shortDay, stretchOn, type CalendarView, type Stretch } from "./range";

const card = "rounded-surface border border-border-subtle bg-surface";
/** One hour of the grid, in rem. */
const HOUR = 3.5;

/** A meeting, or a time at which someone is busy with one the reader may not see, on one day of the calendar. */
interface Entry extends Stretch {
  key: string;
  /** It began on an earlier day, so that day shows when it ends. */
  continued: boolean;
  /** When it starts on the clock shown, `YYYY-MM-DDTHH:mm`. */
  startWall: string;
  endWall: string;
  meeting: Meeting | null;
  busyName: string;
}

export interface CalendarData {
  meetings: readonly Meeting[];
  busy: readonly BusyTime[];
  toWall: (iso: string) => string;
  nameOf: (membershipId: string) => string | undefined;
}

function entriesOn(day: string, { meetings, busy, toWall, nameOf }: CalendarData): Entry[] {
  const entries: Entry[] = [];
  const add = (key: string, startsAt: string, endsAt: string, meeting: Meeting | null, busyName: string) => {
    const [startWall, endWall] = [toWall(startsAt), toWall(endsAt)];
    const stretch = stretchOn(day, startWall, endWall);
    if (stretch) entries.push({ key, continued: startWall.slice(0, 10) < day, startWall, endWall, meeting, busyName, ...stretch });
  };
  for (const meeting of meetings) add(meeting.id, meeting.startsAt, meeting.endsAt, meeting, "");
  // Two hidden meetings of one member can take the same time.
  for (const [place, time] of busy.entries()) add(`${time.membershipId}-${time.startsAt}-${time.endsAt}-${place}`, time.startsAt, time.endsAt, null, nameOf(time.membershipId) ?? "");
  return entries.sort((a, b) => a.start - b.start || a.startWall.localeCompare(b.startWall) || a.key.localeCompare(b.key));
}

const clockOf = (wall: string) => clock12(wall.slice(11));
/** When it is on the day shown, in a few words. */
const startOf = (entry: Entry) => (entry.continued ? `Until ${clockOf(entry.endWall)}` : clockOf(entry.startWall));
const span = (entry: Entry) => `${clockOf(entry.startWall)} to ${clockOf(entry.endWall)}`;
/** Who or what a meeting is with, in a few words. */
const withWhom = (meeting: Meeting) => meeting.targetName ?? meeting.customer?.name ?? meeting.customer?.email ?? (meeting.attendees.length > 1 ? meeting.attendees.map((one) => one.name).join(", ") : "");

const tone: Record<Meeting["status"], string> = {
  SCHEDULED: "border-action/30 bg-action-tint text-ink hover:border-action",
  COMPLETED: "border-success/30 bg-success-tint text-ink hover:border-success",
  NO_SHOW: "border-warning/40 bg-warning-tint text-ink hover:border-warning",
  CANCELED: "border-dashed border-border bg-surface text-ink-muted hover:border-ink-muted",
};
const statusIcon = { SCHEDULED: null, COMPLETED: Check, NO_SHOW: UserX, CANCELED: X } as const;
/** A line of text in a block, in rem, and what its border and padding take. */
const LINE = 1.125;
const BLOCK_EDGE = 0.5;
const hatched = { background: "repeating-linear-gradient(45deg, var(--surface-muted) 0 6px, var(--surface) 6px 12px)" };

function Title({ meeting }: { meeting: Meeting }) {
  const Icon = statusIcon[meeting.status];
  return (
    <>
      {Icon && <Icon className="mr-1 inline size-3 align-[-0.0625em]" aria-hidden="true" />}
      <span className={cn("font-medium", meeting.status === "CANCELED" && "line-through")}>{meeting.title}</span>
      {meeting.status !== "SCHEDULED" && <span className="sr-only">, {statusLabel[meeting.status].toLowerCase()}</span>}
    </>
  );
}

interface ViewProps {
  view: CalendarView;
  day: string;
  today: string;
  /** The time now on the clock shown. */
  nowWall: string;
  data: CalendarData;
  onOpen: (meetingId: string) => void;
  onDay: (day: string) => void;
}

/** The view that is chosen from 768 px, and one list of the same days below it. */
export function CalendarGrid(props: ViewProps) {
  return (
    <>
      <div className="hidden min-w-0 md:block">{props.view === "month" ? <Month {...props} /> : <TimeGrid {...props} />}</div>
      <div className="md:hidden">
        <Agenda {...props} />
      </div>
    </>
  );
}

/** Day and week: a column per day, blocks as long as the meetings. In the document each day is a heading and a list. */
function TimeGrid({ view, day, today, nowWall, data, onOpen, onDay }: ViewProps) {
  const days = daysOf(view, day).map((one) => ({ day: one, entries: entriesOn(one, data) }));
  const { from, to } = hoursShown(days.flatMap((one) => one.entries));
  const hours = Array.from({ length: to - from }, (_, place) => from + place);
  const top = (minute: number) => `${((minute - from * 60) / 60) * HOUR}rem`;
  const nowMinute = Number(nowWall.slice(11, 13)) * 60 + Number(nowWall.slice(14, 16));
  return (
    <div className={cn(card, "grid min-w-0 overflow-hidden")} style={{ gridTemplateColumns: "4rem minmax(0, 1fr)" }}>
      <div aria-hidden="true" className="pt-11">
        <div className="relative" style={{ height: `${hours.length * HOUR}rem` }}>
          {hours.slice(1).map((hour) => (
            <span key={hour} className="absolute right-2 -translate-y-1/2 text-xs whitespace-nowrap text-ink-subtle tabular-nums" style={{ top: top(hour * 60) }}>
              {clock12(`${String(hour).padStart(2, "0")}:00`).replace(":00", "")}
            </span>
          ))}
        </div>
      </div>
      <div className="grid min-w-0" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map(({ day: one, entries }) => (
          <section key={one} aria-label={longDay(one)} className="min-w-0 border-l border-border-subtle">
            <h2 className="m-0 h-11 border-b border-border-subtle p-1.5 text-sm font-medium">
              {view === "day" ? (
                <span className="flex h-full items-center px-1.5 text-ink">{longDay(one)}</span>
              ) : (
                <button
                  type="button"
                  aria-label={`${longDay(one)}${one === today ? ", today" : ""}: show this day`}
                  onClick={() => onDay(one)}
                  className={cn(
                    "h-full max-w-full cursor-pointer truncate rounded-inline border-0 bg-transparent px-1.5 font-sans text-sm font-medium text-ink hover:bg-surface-muted",
                    one === today && "bg-action-tint text-action-ink",
                  )}
                >
                  {shortDay(one)}
                </button>
              )}
            </h2>
            <div className="relative" style={{ height: `${hours.length * HOUR}rem` }}>
              {hours.slice(1).map((hour) => (
                <span key={hour} aria-hidden="true" className="absolute inset-x-0 border-t border-border-subtle" style={{ top: top(hour * 60) }} />
              ))}
              <ul className="m-0 list-none p-0">
                {lanes(entries).map((entry) => {
                  const height = (Math.max(entry.end - entry.start, minBlockMinutes) / 60) * HOUR;
                  // Only whole lines are shown, and the time keeps its own as long as there are two.
                  const room = Math.max(1, Math.floor((height - BLOCK_EDGE) / LINE));
                  const place = {
                    top: top(entry.start),
                    height: `calc(${height}rem - 2px)`,
                    left: `calc(${(entry.lane / entry.lanes) * 100}% + 2px)`,
                    width: `calc(${100 / entry.lanes}% - 4px)`,
                  };
                  const { meeting } = entry;
                  if (!meeting) {
                    return (
                      <li key={entry.key} className="absolute overflow-hidden rounded-inline border border-dashed border-border px-1.5 py-0.5 text-xs text-ink-muted" style={{ ...place, ...hatched }}>
                        <Lock className="mr-1 inline size-3 align-[-0.0625em]" aria-hidden="true" />
                        Busy{entry.busyName && `, ${entry.busyName}`}
                        <span className="sr-only">, {span(entry)}</span>
                      </li>
                    );
                  }
                  return (
                    <li key={entry.key} className="absolute" style={place}>
                      <button
                        type="button"
                        onClick={() => onOpen(meeting.id)}
                        className={cn(
                          "flex size-full cursor-pointer flex-col justify-start overflow-hidden rounded-inline border px-1.5 py-0.5 text-left font-sans text-xs leading-4.5 transition-colors duration-(--motion-fast) ease-standard motion-reduce:transition-none",
                          tone[meeting.status],
                        )}
                      >
                        <span className="line-clamp-(--lines) [overflow-wrap:anywhere]" style={{ "--lines": Math.max(1, room - 1) } as CSSProperties}>
                          <Title meeting={meeting} />
                        </span>
                        <span className={cn("block truncate text-ink-muted", room < 2 && "sr-only")}>
                          {view === "day" && !entry.continued ? span(entry) : startOf(entry)}
                        </span>
                        {withWhom(meeting) && <span className={cn("block truncate text-ink-muted", room < 4 && "sr-only")}>{withWhom(meeting)}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {one === today && nowMinute >= from * 60 && nowMinute < to * 60 && (
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t-2 border-danger" style={{ top: top(nowMinute) }} />
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** How many meetings a day of the month names before it counts the rest. */
const NAMED = 3;

function Month({ day, today, data, onOpen, onDay }: ViewProps) {
  const days = daysOf("month", day);
  return (
    <div className={cn(card, "overflow-hidden")}>
      <div aria-hidden="true" className="grid grid-cols-7 border-b border-border-subtle text-xs font-medium text-ink-subtle">
        {days.slice(0, 7).map((one) => (
          <span key={one} className="px-2 py-2">
            {shortDay(one).split(" ")[0]}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((one, place) => {
          const entries = entriesOn(one, data);
          const outside = one.slice(0, 7) !== day.slice(0, 7);
          return (
            <section
              key={one}
              aria-label={longDay(one)}
              className={cn("grid min-h-28 min-w-0 content-start gap-1 border-border-subtle p-1.5", place >= 7 && "border-t", place % 7 > 0 && "border-l", outside && "bg-surface-subtle")}
            >
              <h2 className="m-0 text-xs font-medium">
                <button
                  type="button"
                  aria-label={`${longDay(one)}${one === today ? ", today" : ""}: show this day`}
                  onClick={() => onDay(one)}
                  className={cn(
                    "grid size-6 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 font-sans text-xs font-medium tabular-nums hover:bg-surface-muted",
                    outside ? "text-ink-subtle" : "text-ink",
                    one === today && "bg-action text-on-brand hover:bg-action-hover",
                  )}
                >
                  {Number(one.slice(8))}
                </button>
              </h2>
              <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
                {entries.slice(0, NAMED).map((entry) => (
                  <li key={entry.key} className="min-w-0">
                    {entry.meeting ? (
                      <button
                        type="button"
                        onClick={() => onOpen(entry.meeting?.id ?? "")}
                        className={cn("block w-full cursor-pointer truncate rounded-inline border px-1.5 py-0.5 text-left font-sans text-xs", tone[entry.meeting.status])}
                      >
                        <span className="text-ink-muted tabular-nums">{startOf(entry)} </span>
                        <Title meeting={entry.meeting} />
                      </button>
                    ) : (
                      <span className="block truncate rounded-inline border border-dashed border-border px-1.5 py-0.5 text-xs text-ink-muted" style={hatched}>
                        {startOf(entry)} Busy{entry.busyName && `, ${entry.busyName}`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {entries.length > NAMED && (
                <button type="button" onClick={() => onDay(one)} className="cursor-pointer justify-self-start rounded-inline border-0 bg-transparent px-1.5 py-0.5 font-sans text-xs font-medium text-action hover:underline">
                  {entries.length - NAMED} more<span className="sr-only"> on {longDay(one)}</span>
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Agenda({ view, day, today, data, onOpen }: ViewProps) {
  const days = daysOf(view, day)
    .filter((one) => view !== "month" || one.slice(0, 7) === day.slice(0, 7))
    .map((one) => ({ day: one, entries: entriesOn(one, data) }))
    .filter((one) => one.entries.length > 0);
  if (days.length === 0) return <p className={cn(card, "m-0 px-4 py-6 text-center text-sm text-ink-muted")}>No meetings in this month.</p>;
  return (
    <div className="grid gap-4">
      {days.map(({ day: one, entries }) => (
        <section key={one} aria-label={longDay(one)} className={cn(card, "overflow-hidden")}>
          <h2 className="m-0 border-b border-border-subtle bg-surface-subtle px-4 py-2 text-sm font-medium text-ink">
            {longDay(one)}
            {one === today && <span className="text-ink-muted"> (today)</span>}
          </h2>
          <ul className="m-0 grid list-none p-0">
            {entries.map((entry) => {
              const row = "grid w-full grid-cols-[5rem_minmax(0,1fr)] gap-3 px-4 py-3 text-left font-sans text-sm";
              const time = (
                <span className="text-ink-muted tabular-nums">
                  {entry.continued ? "Until" : clockOf(entry.startWall)}
                  <span className={cn("block", !entry.continued && "text-xs")}>
                    {!entry.continued && "to "}
                    {clockOf(entry.endWall)}
                  </span>
                </span>
              );
              return (
                <li key={entry.key} className="border-t border-border-subtle first:border-t-0">
                  {entry.meeting ? (
                    <button type="button" onClick={() => onOpen(entry.meeting?.id ?? "")} className={cn(row, "cursor-pointer border-0 bg-transparent text-ink hover:bg-surface-subtle")}>
                      {time}
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <Title meeting={entry.meeting} />
                        {withWhom(entry.meeting) && <span className="block text-xs text-ink-muted">{withWhom(entry.meeting)}</span>}
                      </span>
                    </button>
                  ) : (
                    <span className={cn(row, "text-ink-muted")}>
                      {time}
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <Lock className="mr-1 inline size-3 align-[-0.0625em]" aria-hidden="true" />
                        Busy{entry.busyName && `, ${entry.busyName}`}
                      </span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
