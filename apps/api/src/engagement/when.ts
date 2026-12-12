/**
 * A due time as the web app shows it, on the workspace's clock: "Wed 9 Dec 2026, 4:00 PM EST". Zones without a US short
 * name show their offset ("GMT+6").
 */
export function formatDue(instant: Date, timeZone: string): string {
  const of = (locale: string, options: Intl.DateTimeFormatOptions) => {
    const parts = new Intl.DateTimeFormat(locale, { timeZone, ...options }).formatToParts(instant);
    return (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  };
  const day = of("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const clock = of("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short" });
  return `${day("weekday")} ${day("day")} ${day("month")} ${day("year")}, ${clock("hour")}:${clock("minute")} ${clock("dayPeriod")} ${clock("timeZoneName")}`;
}
