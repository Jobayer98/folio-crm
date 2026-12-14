/**
 * Formatting. The demo runs on a fixed clock so dates, ages and renewals stay stable
 * however long after it was written the prototype is opened.
 */
export const DEMO_NOW = new Date("2026-12-14T09:40:00Z");
const BOOT = Date.now();

/** Current demo time: the fixed start plus how long this tab has been open. */
export const now = () => new Date(DEMO_NOW.getTime() + (Date.now() - BOOT));
export const nowIso = () => now().toISOString();

const DAY = 86_400_000;
export const addDays = (iso, days) => new Date(new Date(iso).getTime() + days * DAY).toISOString();
export const addMonths = (iso, months) => {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString();
};
export const daysBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / DAY);

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
const monthFmt = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

export const date = (iso) => (iso ? dateFmt.format(new Date(iso)) : "—");
export const shortDate = (iso) => (iso ? shortFmt.format(new Date(iso)) : "—");
export const monthLabel = (iso) => monthFmt.format(new Date(iso)).replace(" ", " ’");
export const time = (iso) => (iso ? timeFmt.format(new Date(iso)) : "—");
export const dateTime = (iso) => (iso ? `${dateFmt.format(new Date(iso))}, ${timeFmt.format(new Date(iso))} UTC` : "—");

export function relative(iso) {
  if (!iso) return "Never";
  const diff = now() - new Date(iso);
  const future = diff < 0;
  const s = Math.abs(diff) / 1000;
  let text;
  if (s < 60) return future ? "in a moment" : "just now";
  if (s < 3600) text = `${Math.round(s / 60)} min`;
  else if (s < 86_400) text = `${Math.round(s / 3600)} h`;
  else if (s < 86_400 * 45) text = `${Math.round(s / 86_400)} d`;
  else return date(iso);
  return future ? `in ${text}` : `${text} ago`;
}

export const money = (amount, { cents = false } = {}) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  }).format(amount);

export const number = (n) => new Intl.NumberFormat("en-US").format(n);
export const compact = (n) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const percent = (n, digits = 0) => `${n.toFixed(digits)}%`;
export const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

export const limitText = (value) => (value === "unlimited" ? "Unlimited" : number(value));

export const initials = (name) =>
  String(name)
    .split(/[\s&]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

export const sentence = (value) => {
  const text = String(value ?? "").replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const maskSecret = (last4) => `••••••••••••${last4}`;
