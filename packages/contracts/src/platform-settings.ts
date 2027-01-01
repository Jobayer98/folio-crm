import { z } from "zod";
import { registration, validPassword } from "./auth.js";
import { isTimeZone } from "./tenancy.js";

// What the operator console can set for the whole of Folio (BR-OPS-042). The console's form, the API and every process
// that reads a stored setting use these same rules. Browser-safe: no Node.js modules.

/** The parts of the settings, each saved by itself. */
export const settingsSections = ["general", "branding", "subscriptions", "notifications", "security", "registration", "email"] as const;
export type SettingsSection = (typeof settingsSections)[number];
/** Sections whose change needs a reason and the permission for security settings. */
export const sensitiveSections: readonly SettingsSection[] = ["security", "registration", "email"];
export const isSensitive = (section: SettingsSection): boolean => sensitiveSections.includes(section);
/** Who may change a section. */
export const settingsPermission = (section: SettingsSection) => (isSensitive(section) ? "settings.security" : "settings.manage");

export const settingsLimits = {
  platformName: 60,
  productName: 40,
  emailFooter: 200,
  senderName: 60,
  address: 300,
  trialDays: { min: 0, max: 90 },
  graceDays: { min: 0, max: 60 },
  adminSessionHours: { min: 1, max: 24 },
  adminIdleMinutes: { min: 5, max: 240 },
  /** Identity accepts no shorter password, so no setting can ask for less. */
  userPasswordLength: { min: 12, max: 128 },
  userSessionDays: { min: 1, max: 90 },
  userLockAfter: { min: 3, max: 20 },
  workspacesPerUser: { min: 1, max: 50 },
  networks: 50,
  domains: 500,
} as const;

const controls = /[\p{Cc}\p{Cs}]/u;
const line = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(1, empty)
    .max(max, `Use up to ${max} characters.`)
    .refine((value) => !controls.test(value), "Leave out control characters.");
const whole = ({ min, max }: { min: number; max: number }) => {
  const message = `Enter a whole number from ${min} to ${max}.`;
  return z.int(message).min(min, message).max(max, message);
};
/** One address, as it can stand in the head of an email and in a link. */
const email = registration.shape.email.refine((value) => !/["?&,;<>]/.test(value), "Enter a valid email address.").nullable();

// --- Networks ---------------------------------------------------------------------------------------------------------

interface Network {
  family: 4 | 6;
  value: bigint;
  prefix: number;
}

function parse4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)) return null;
  return parts.reduce((value, part) => (value << 8n) | BigInt(part), 0n);
}

function parse6(text: string): bigint | null {
  let rest = text.toLowerCase();
  if (!/^[0-9a-f:.]{2,45}$/.test(rest)) return null;
  const dotted = /(?:^|:)([0-9.]+\.[0-9.]+)$/.exec(rest)?.[1];
  if (dotted) {
    const four = parse4(dotted);
    if (four === null) return null;
    rest = `${rest.slice(0, -dotted.length)}${(four >> 16n).toString(16)}:${(four & 0xffffn).toString(16)}`;
  }
  const halves = rest.split("::");
  if (halves.length > 2) return null;
  const groups = (half: string | undefined) => (half ? half.split(":") : []);
  const [head, tail] = [groups(halves[0]), groups(halves[1])];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!all.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return all.reduce((value, group) => (value << 16n) | BigInt(`0x${group}`), 0n);
}

/** An address; an IPv4 one written as IPv6 (`::ffff:203.0.113.7`) counts as the IPv4 one. */
function parseAddress(text: string): { family: 4 | 6; value: bigint; mapped: boolean } | null {
  const four = parse4(text);
  if (four !== null) return { family: 4, value: four, mapped: false };
  const six = parse6(text);
  if (six === null) return null;
  return six >> 32n === 0xffffn ? { family: 4, value: six & 0xffffffffn, mapped: true } : { family: 6, value: six, mapped: false };
}

const widthOf = (family: 4 | 6) => (family === 4 ? 32 : 128);
/** A range that holds more than this is no restriction any more. */
const WIDEST = 8;

function parseNetwork(text: string): Network | null {
  const [address = "", length, ...more] = text.trim().split("/");
  const found = parseAddress(address);
  if (!found || more.length > 0 || (length !== undefined && !/^(0|[1-9][0-9]{0,2})$/.test(length))) return null;
  const width = widthOf(found.family);
  const prefix = length === undefined ? width : Number(length) - (found.mapped ? 96 : 0);
  if (prefix < WIDEST || prefix > width) return null;
  const host = BigInt(width - prefix);
  return { family: found.family, value: (found.value >> host) << host, prefix };
}

function networkText({ family, value, prefix }: Network): string {
  const text = family === 4 ? [24n, 16n, 8n, 0n].map((shift) => String((value >> shift) & 0xffn)).join(".") : text6(value);
  return prefix === widthOf(family) ? text : `${text}/${prefix}`;
}

/** The usual short form: the longest row of zeros, of two groups or more, becomes `::`. */
function text6(value: bigint): string {
  const groups = Array.from({ length: 8 }, (_, index) => ((value >> BigInt(112 - index * 16)) & 0xffffn).toString(16));
  let [start, length] = [0, 1];
  for (let at = 0; at < 8; at++) {
    let end = at;
    while (groups[end] === "0") end++;
    if (end - at > length) [start, length] = [at, end - at];
  }
  return length < 2 ? groups.join(":") : `${groups.slice(0, start).join(":")}::${groups.slice(start + length).join(":")}`;
}

/** The network as it is stored, one spelling for each; null when the text is no network. */
export function normalNetwork(text: string): string | null {
  const network = parseNetwork(text);
  return network && networkText(network);
}

/** Whether the address may come in. An empty list lets everybody in; an unknown address is in no list. */
export function inNetworks(networks: readonly string[], address: string | null): boolean {
  if (networks.length === 0) return true;
  const from = address === null ? null : parseAddress(address.split("%")[0] ?? "");
  if (!from) return false;
  return networks.some((text) => {
    const network = parseNetwork(text);
    if (!network || network.family !== from.family) return false;
    const host = BigInt(widthOf(network.family) - network.prefix);
    return from.value >> host === network.value >> host;
  });
}

// --- Domains ----------------------------------------------------------------------------------------------------------

/** A domain in small letters and without what people write around it; null when it is none. */
export function normalDomain(text: string): string | null {
  const plain = text.trim().replace(/^@/, "").replace(/\.$/, "").toLowerCase();
  if (!/^[^\s/:@?#\\%]+$/.test(plain)) return null;
  let host: string;
  try {
    // Email addresses carry a name with other letters in this spelling.
    host = new URL(`http://${plain}`).hostname;
  } catch {
    return null;
  }
  return host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) ? host : null;
}

/** Whether the address belongs to one of the domains or to a name below it. */
export function isBlockedDomain(address: string, domains: readonly string[]): boolean {
  const host = address.slice(address.lastIndexOf("@") + 1).trim().toLowerCase().replace(/\.$/, "");
  return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

// --- Colour -----------------------------------------------------------------------------------------------------------

/** How well white text reads on a colour, as WCAG counts it: 1 for white to 21 for black. */
export function contrastWithWhite(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05);
}
const READABLE = 4.5;

/** The color mixed with another, as six digits; `share` is how much of the other. */
function mixed(hex: string, other: number, share: number): string {
  const part = (at: number) => Math.round(Number.parseInt(hex.slice(at, at + 2), 16) * (1 - share) + other * share);
  return `#${[1, 3, 5].map((at) => part(at).toString(16).padStart(2, "0")).join("")}`;
}
/** What the pages need beside the accent color: darker under the pointer and when pressed, and text on a light ground. */
export const accentShades = (hex: string) => ({ action: hex, hover: mixed(hex, 0, 0.14), active: mixed(hex, 0, 0.28), ink: mixed(hex, 0, 0.14), tint: mixed(hex, 255, 0.92) });

// --- Passwords --------------------------------------------------------------------------------------------------------

/** Whether a new password is long enough here. What Identity itself refuses is never good enough. */
export const longEnough = (password: string, minLength: number): boolean => validPassword(password) && Array.from(password).length >= minLength;
export const passwordRule = (minLength: number): string => (minLength >= settingsLimits.userPasswordLength.max ? `Use ${settingsLimits.userPasswordLength.max} characters.` : `Use ${minLength} to ${settingsLimits.userPasswordLength.max} characters.`);

// --- Sections ---------------------------------------------------------------------------------------------------------

/** What a list holds after spaces, empty lines and repeats are gone. The first entry that is none is named. */
const list = (normal: (text: string) => string | null, max: number, refusal: (entry: string) => string) =>
  z.array(z.string().max(300)).max(2000).transform((entries, context) => {
    const found = new Set<string>();
    for (const entry of entries.map((text) => text.trim()).filter(Boolean)) {
      const value = normal(entry);
      if (value === null) {
        context.addIssue({ code: "custom", message: refusal(entry.slice(0, 80)) });
        return z.NEVER;
      }
      found.add(value);
    }
    if (found.size > max) {
      context.addIssue({ code: "custom", message: `Use up to ${max} lines.` });
      return z.NEVER;
    }
    return [...found];
  });

export const billingCurrencies = ["USD", "EUR", "GBP"] as const;
export const registrationModes = ["OPEN", "INVITATION", "CLOSED"] as const;
export type RegistrationMode = (typeof registrationModes)[number];

function isWebAddress(value: string): boolean {
  try {
    const { protocol, username, password } = new URL(value);
    return protocol === "https:" && !username && !password;
  } catch {
    return false;
  }
}

/** The rules of each section. What is null follows the server's own setting. */
export const settingsSchemas = {
  general: z.strictObject({
    platformName: line(settingsLimits.platformName, "Enter a platform name."),
    supportEmail: email,
    defaultTimezone: z.string().max(64).refine(isTimeZone, "Choose a valid time zone."),
    billingCurrency: z.enum(billingCurrencies, "Choose a currency.").nullable(),
    statusPageUrl: z
      .string()
      .trim()
      .max(settingsLimits.address, `Use up to ${settingsLimits.address} characters.`)
      .refine(isWebAddress, "Enter an address that starts with https://.")
      .nullable(),
  }),
  branding: z.strictObject({
    productName: line(settingsLimits.productName, "Enter a product name."),
    accentColor: z
      .string()
      .trim()
      .regex(/^#[0-9a-f]{6}$/i, "Use a value like #1f4fd1.")
      .transform((value) => value.toLowerCase())
      .refine((value) => contrastWithWhite(value) >= READABLE, "Choose a darker color. White text must be readable on it.")
      .nullable(),
    emailFooter: z
      .string()
      .trim()
      .max(settingsLimits.emailFooter, `Use up to ${settingsLimits.emailFooter} characters.`)
      .refine((value) => !/[^\P{Cc}\n]|\p{Cs}/u.test(value), "Leave out control characters."),
    poweredBy: z.boolean(),
  }),
  subscriptions: z.strictObject({
    defaultPlan: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose a plan.").nullable(),
    trialDays: whole(settingsLimits.trialDays),
    graceDays: whole(settingsLimits.graceDays),
  }),
  notifications: z.strictObject({
    paymentFailed: z.boolean(),
    disputes: z.boolean(),
    newBusiness: z.boolean(),
    suspensions: z.boolean(),
    incidents: z.boolean(),
    deadJobs: z.boolean(),
    accessDecisions: z.boolean(),
    unassignedTickets: z.boolean(),
    weeklySummary: z.boolean(),
  }),
  security: z.strictObject({
    /** Every administrator signs in with a code. It is shown, and nobody can turn it off. */
    administratorCode: z.literal(true, "The code for administrators cannot be turned off."),
    adminSessionHours: whole(settingsLimits.adminSessionHours),
    adminIdleMinutes: whole(settingsLimits.adminIdleMinutes),
    allowedNetworks: list(normalNetwork, settingsLimits.networks, (entry) => `“${entry}” is not an address or a network like 203.0.113.0/24, at least /${WIDEST}.`),
    userPasswordLength: whole(settingsLimits.userPasswordLength),
    userSessionDays: whole(settingsLimits.userSessionDays),
    userLockAfter: whole(settingsLimits.userLockAfter),
  }),
  registration: z.strictObject({
    mode: z.enum(registrationModes, "Choose who can register."),
    blockedDomains: list(normalDomain, settingsLimits.domains, (entry) => `“${entry}” is not a domain like example.com.`),
    workspacesPerUser: whole(settingsLimits.workspacesPerUser),
  }),
  email: z.strictObject({
    senderName: line(settingsLimits.senderName, "Enter a sender name.").nullable(),
    senderAddress: email,
    replyTo: email,
  }),
} as const;
export type SettingsValues = { [Section in SettingsSection]: z.output<(typeof settingsSchemas)[Section]> };

/** What holds while nothing is stored: how Folio worked before there were settings, and what the server says. */
export function settingsDefaults(server: { supportEmail: string | null; trialDays: number; graceDays: number }): SettingsValues {
  return {
    general: { platformName: "Folio CRM", supportEmail: server.supportEmail, defaultTimezone: "UTC", billingCurrency: null, statusPageUrl: null },
    branding: { productName: "Folio CRM", accentColor: null, emailFooter: "", poweredBy: true },
    subscriptions: { defaultPlan: null, trialDays: server.trialDays, graceDays: server.graceDays },
    notifications: { paymentFailed: true, disputes: true, newBusiness: true, suspensions: true, incidents: true, deadJobs: true, accessDecisions: true, unassignedTickets: true, weeklySummary: true },
    security: { administratorCode: true, adminSessionHours: 8, adminIdleMinutes: 30, allowedNetworks: [], userPasswordLength: 12, userSessionDays: 30, userLockAfter: 8 },
    registration: { mode: "OPEN", blockedDomains: [], workspacesPerUser: 10 },
    email: { senderName: null, senderAddress: null, replyTo: null },
  };
}

/**
 * The values that hold, from what is stored. Each field is checked by itself: one that is missing or broken falls back
 * to its default and the others stay, so that no stored value can take the whole of Folio down.
 */
export function readSettings<Section extends SettingsSection>(section: Section, stored: unknown, defaults: SettingsValues[Section]): { values: SettingsValues[Section]; broken: string[] } {
  const fields = settingsSchemas[section].shape as Record<string, z.ZodType>;
  const found = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const broken: string[] = [];
  const values: Record<string, unknown> = { ...defaults };
  for (const [name, schema] of Object.entries(fields)) {
    if (!Object.hasOwn(found, name)) continue;
    const result = schema.safeParse(found[name]);
    if (result.success) values[name] = result.data;
    else broken.push(name);
  }
  return { values: values as SettingsValues[Section], broken };
}

/** What differs between two states of a section, for the log and for the question before saving. */
export function settingsChanges(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]));
}

const version = z.int().min(0);
const reason = z
  .string()
  .trim()
  .min(10, "Write at least 10 characters.")
  .max(500, "Use up to 500 characters.")
  .refine((value) => !/[\p{Cs}\0]/u.test(value), "Leave out control characters.");
/** A change of a section. Version 0 is a section that nobody has saved yet. */
export const settingsChange = {
  ordinary: z.strictObject({ version, values: z.unknown() }),
  sensitive: z.strictObject({ version, values: z.unknown(), reason }),
} as const;
