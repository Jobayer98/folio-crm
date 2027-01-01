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
