const inUtc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const day = inUtc({ day: "numeric", month: "short", year: "numeric" });
const time = inUtc({ hour: "2-digit", minute: "2-digit", hour12: false });

/** Staff work in several countries, so every time is shown in UTC and says so. */
export const dateTime = (iso: string) => `${day.format(new Date(iso))}, ${time.format(new Date(iso))} UTC`;
export const date = (iso: string) => day.format(new Date(iso));

export function relative(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  if (seconds < 86_400 * 45) return `${Math.round(seconds / 86_400)} d ago`;
  return date(iso);
}

/** "1 session", "2 sessions". */
export const plural = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;
export const number = (value: number) => new Intl.NumberFormat("en-US").format(value);

export const initials = (name: string) =>
  name
    .split(/[\s&]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

/** "session.end-all" reads "Session: end all". */
export function actionLabel(action: string): string {
  const [resource = "", done = ""] = action.split(".");
  return `${sentence(resource)}: ${done.replaceAll("-", " ")}`;
}
export function sentence(value: string): string {
  const text = value.replace(/[_-]+/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A browser and system out of a User-Agent header, as far as it tells. */
export function deviceName(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser = /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox" : /Chrome\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : undefined;
  const system = /Windows/.test(userAgent) ? "Windows" : /Android/.test(userAgent) ? "Android" : /iPhone|iPad/.test(userAgent) ? "iOS" : /Mac OS X/.test(userAgent) ? "macOS" : /Linux/.test(userAgent) ? "Linux" : undefined;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown device";
}
