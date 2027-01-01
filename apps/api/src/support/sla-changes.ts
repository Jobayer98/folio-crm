import type { SaveBusinessHoursInput, SaveSlaPolicyInput } from "@folio/contracts/tickets";

// What a save of the support settings changed, as the audit log shows it; null when it changed nothing.

type Targets = SaveSlaPolicyInput["targets"];
type Hours = Pick<SaveBusinessHoursInput, "days" | "holidays">;
type Changes = Record<string, { old: unknown; new: unknown }>;

const some = (changes: Changes) => (Object.keys(changes).length ? changes : null);

/** One entry per target, such as `urgentFirstResponseMinutes`. */
export function targetChanges(before: Targets, after: Targets): Changes | null {
  const changes: Changes = {};
  for (const next of after) {
    const old = before.find((one) => one.priority === next.priority);
    const name = next.priority.toLowerCase();
    const [first, resolution] = [old?.firstResponseMinutes ?? null, old?.resolutionMinutes ?? null];
    if (first !== next.firstResponseMinutes) changes[`${name}FirstResponseMinutes`] = { old: first, new: next.firstResponseMinutes };
    if (resolution !== next.resolutionMinutes) changes[`${name}ResolutionMinutes`] = { old: resolution, new: next.resolutionMinutes };
  }
  return some(changes);
}

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const week = (days: Hours["days"]) => days.map(({ weekday, startMinute, endMinute }) => `${names[weekday - 1]} ${clock(startMinute)}-${clock(endMinute)}`).join(", ");

/** The week as one line; of the closed days, those added and removed. */
export function hoursChanges(before: Hours, after: Hours): Changes | null {
  const changes: Changes = {};
  const [oldWeek, newWeek] = [week(before.days), week(after.days)];
  if (oldWeek !== newWeek) changes.businessHours = { old: oldWeek || null, new: newWeek };
  const removed = before.holidays.filter((day) => !after.holidays.includes(day));
  const added = after.holidays.filter((day) => !before.holidays.includes(day));
  if (removed.length || added.length) changes.holidays = { old: removed.join(", ") || null, new: added.join(", ") || null };
  return some(changes);
}
