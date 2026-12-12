"use client";
import { CalendarDays } from "lucide-react";
import { useEffect, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { cn } from "../../lib/cn";
import { Calendar } from "../ui/calendar";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

type Props = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "min" | "ref"> & {
  id: string;
  label: string;
  /** `YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm` with `withTime`; whatever was typed while it is incomplete. */
  value: string;
  onValueChange: (value: string) => void;
  /** The first day that can be picked, `YYYY-MM-DD`. Typed values are the caller's to check. */
  min: string;
  withTime?: boolean;
  /** Keeps the label for assistive technology only, where a group heading already names the fields. */
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: string | undefined;
  ref?: Ref<HTMLInputElement>;
};

/** The day as a local date for the calendar, or nothing while the text is not a real day. */
function toDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}
const toDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/**
 * A typed time of day as `HH:mm` (24-hour): "4:05 PM", "4:05pm" and "16:05" all read; null when it is not a time.
 * The 12-hour form takes hours 1–12; the 24-hour form 0–23.
 */
export function parseClock(text: string): string | null {
  const match = /^(\d{1,2}):(\d{2})\s*(?:([AaPp])\.?\s*[Mm]?\.?)?$/.exec(text.trim());
  if (!match) return null;
  const [, h, m, period] = match as unknown as [string, string, string, string | undefined];
  let hour = Number(h);
  const minute = Number(m);
  if (minute > 59) return null;
  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (period.toLowerCase() === "p" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** `HH:mm` on the 12-hour clock, as the mockups show times: "4:05 PM". */
export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** The field's text for a value: a complete date and time reads on the 12-hour clock; anything else as it is. */
function display(value: string, withTime: boolean | undefined) {
  const complete = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
  if (withTime && complete) return `${complete[1]} ${clock12(complete[2] as string)}`;
  return value.replace("T", " ");
}

/** The value for typed text: `YYYY-MM-DDTHH:mm` when it reads as a date and a time, otherwise the text itself. */
function read(text: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](.+)$/.exec(text.trim());
  const time = match ? parseClock(match[2] as string) : null;
  return match && time ? `${match[1]}T${time}` : text.trim().replace(" ", "T");
}

/**
 * A date, or a date and time, that can be typed or picked from a calendar. The text box is the field, so keyboard and
 * screen-reader users never need the calendar.
 */
export function DateField({ id, label, value, onValueChange, min, withTime, hideLabel, hint, error, required, disabled, className, ref, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const selected = toDate(value);
  const earliest = toDate(min);
  const time = /^\d{2}:\d{2}$/.test(value.slice(11, 16)) ? value.slice(11, 16) : "";
  const [month, setMonth] = useState<Date>();
  // The typed text is kept as typed ("4:0" on the way to "4:05 PM"); a value set from outside (a calendar pick, a reset)
  // replaces it.
  const [text, setText] = useState(() => display(value, withTime));
  useEffect(() => {
    setText((current) => (withTime ? read(current) : current) === value ? current : display(value, withTime));
  }, [value, withTime]);
  const [timeText, setTimeText] = useState(() => (time ? clock12(time) : ""));
  useEffect(() => {
    setTimeText((current) => (parseClock(current) === (time || null) ? current : time ? clock12(time) : ""));
  }, [time]);
  const describedBy = [hint && !error && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className={cn("text-meta font-medium text-ink", required && "label-required", hideLabel && "sr-only")}>
        {label}
      </label>
      <div className="relative">
        <Input
          {...props}
          ref={ref}
          id={id}
          required={required}
          disabled={disabled}
          autoComplete="off"
          placeholder={withTime ? "YYYY-MM-DD h:mm AM" : "YYYY-MM-DD"}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className="pr-11"
          value={text}
          // A complete 24-hour entry ("16:05") reads back on the 12-hour clock once the field is left.
          onBlur={(event) => {
            if (withTime) setText(display(value, withTime));
            props.onBlur?.(event);
          }}
          onChange={(event) => {
            setText(event.target.value);
            onValueChange(withTime ? read(event.target.value) : event.target.value);
          }}
        />
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (next) setMonth(selected ?? new Date());
            setOpen(next);
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={hideLabel ? `Open calendar for ${label}` : "Open calendar"}
              className="absolute top-1/2 right-1 inline-grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-subtle hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed"
            >
              <CalendarDays className="size-4" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="grid gap-3">
            <Calendar
              mode="single"
              selected={selected}
              month={month}
              onMonthChange={setMonth}
              startMonth={earliest}
              endMonth={new Date(2100, 11)}
              disabled={earliest ? { before: earliest } : false}
              onSelect={(date) => {
                if (!date) return;
                onValueChange(withTime ? `${toDay(date)}T${time || "09:00"}` : toDay(date));
                if (!withTime) setOpen(false);
              }}
            />
            {withTime && (
              <div className="flex items-center gap-2 border-t border-border-subtle pt-3">
                <label htmlFor={`${id}-time`} className="text-meta font-medium text-ink">
                  Time
                </label>
                <Input
                  id={`${id}-time`}
                  maxLength={8}
                  placeholder="h:mm AM"
                  className="w-28"
                  value={timeText}
                  onChange={(event) => {
                    setTimeText(event.target.value);
                    onValueChange(`${value.slice(0, 10) || toDay(new Date())}T${parseClock(event.target.value) ?? event.target.value.trim()}`);
                  }}
                />
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
      {hint && !error && (
        <span id={`${id}-hint`} className="text-meta text-ink-subtle">
          {hint}
        </span>
      )}
      {error && (
        <span role="alert" id={`${id}-error`} className="text-meta text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
