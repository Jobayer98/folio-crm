import { CalendarPageSkeleton } from "../../../../features/calendar/public";

// Route loading boundary: the shell stays; the page area shows the calendar's shape at once.
export default function Loading() {
  return <CalendarPageSkeleton />;
}
