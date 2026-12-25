const inUtc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const day = inUtc({ day: "numeric", month: "short", year: "numeric" });
const time = inUtc({ hour: "2-digit", minute: "2-digit", hour12: false });

/** Staff work in several countries, so every time is shown in UTC and says so. */
export const dateTime = (iso: string) => `${day.format(new Date(iso))}, ${time.format(new Date(iso))} UTC`;
export const date = (iso: string) => day.format(new Date(iso));
export const clock = (iso: string) => time.format(new Date(iso));
const dayMonth = inUtc({ day: "numeric", month: "short" });
export const shortDay = (iso: string) => dayMonth.format(new Date(iso));

/** How long something took or has lasted, in its two largest units. */
export function duration(from: string, to: string | number = Date.now()): string {
  const minutes = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`;
}
/** Rounded down, so that 100% means all of them. */
export const percent = (value: number) => `${Math.floor(value * 100 + 1e-6) / 100}%`;
export const milliseconds = (value: number) => (value < 10_000 ? `${number(value)} ms` : value < 600_000 ? `${number(Math.round(value / 1000))} s` : `${number(Math.round(value / 60_000))} min`);
export function bytes(value: number): string {
  if (value < 1024) return `${value} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  const step = Math.min(units.length, Math.floor(Math.log(value) / Math.log(1024)));
  return `${number(Math.round((value / 1024 ** step) * 10) / 10)} ${units[step - 1]}`;
}
/** An amount in the currency's smallest unit: 2900 of USD reads "$29.00", 2900 of JPY "¥2,900". */
export function money(minor: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
/** The same for an axis: "$2.5K". */
export function moneyShort(minor: number, currency: string): string {
  const digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(minor / 10 ** digits);
}
const monthOfYear = inUtc({ month: "long", year: "numeric" });
const monthOnly = inUtc({ month: "short" });
/** Of a month written "2026-12": "December 2026", and "Dec" for an axis. */
export const monthName = (month: string) => ({ long: monthOfYear.format(new Date(`${month}-01`)), short: monthOnly.format(new Date(`${month}-01`)) });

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
