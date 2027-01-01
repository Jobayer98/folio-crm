import type { MeetingStatus, MeetingTargetType } from "@folio/contracts/calendar";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { CalendarView } from "./range";

export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export const calendarPage = {
  title: "Calendar",
  description: "Meetings with customers, and how they went.",
  tabs: [
    { id: "calendar", label: "Calendar" },
    { id: "hours", label: "Working hours" },
    { id: "connected", label: "Connected calendars" },
    { id: "booking", label: "Booking pages" },
  ],
  views: [
    { value: "day", label: "Day" },
    { value: "week", label: "Week" },
    { value: "month", label: "Month" },
  ] satisfies Array<{ value: CalendarView; label: string }>,
} as const;

export const statusLabel: Record<MeetingStatus, string> = { SCHEDULED: "Scheduled", COMPLETED: "Completed", NO_SHOW: "No-show", CANCELED: "Canceled" };
export const statusTone = { SCHEDULED: "info", COMPLETED: "success", NO_SHOW: "warning", CANCELED: "neutral" } as const satisfies Record<MeetingStatus, string>;

export const targetNoun: Record<MeetingTargetType, string> = { lead: "Lead", contact: "Contact", deal: "Deal" };
export const targetPath: Record<MeetingTargetType, string> = { lead: "leads", contact: "contacts", deal: "deals" };

export const reminderLabel = (minutes: number) => (minutes === 0 ? "When it starts" : minutes === 60 ? "1 hour before" : `${minutes} minutes before`);

const failures: Record<string, string> = {
  VERSION_CONFLICT: "Someone changed this meeting in the meantime. The latest version is shown.",
  INVALID_TRANSITION: "This meeting was already completed, missed or canceled. The latest version is shown.",
  MEETING_NOT_OVER: "You can say how a meeting went once it is over.",
  NOT_FOUND: "This meeting, or the record it is about, is no longer available to you.",
  FORBIDDEN: "You don't have permission to do this.",
};

/** What to tell about a refused command. `stale`: the screen now shows what others saved. */
export function meetingFailure(error: unknown) {
  const code = error instanceof ApiFailure ? error.code : "";
  return {
    message: failures[code] ?? failureMessage(error),
    stale: code === "VERSION_CONFLICT" || code === "INVALID_TRANSITION",
    requestId: failureReference(error),
  };
}
