import { settingsChanges, type SettingsSection, type SettingsValues } from "@folio/contracts/platform-settings";

// Decisions about the platform settings that need no database.

/** What the sections are called, also in the operator log. */
export const sectionNames: Record<SettingsSection, string> = {
  general: "General",
  branding: "Branding",
  subscriptions: "Subscription defaults",
  notifications: "Notification preferences",
  security: "Authentication & security",
  registration: "Registration policy",
  email: "Email configuration",
};

/** The log refuses a field whose name says it holds a secret. This one is a length. */
const loggedNames: Record<string, string> = { userPasswordLength: "userMinimumLength" };
/** An entry of the log has a greatest size, and a list of blocked domains can be longer. */
const LISTED = 50;
/** A long list names what the other state lacks first, so that no entry that came or went is hidden behind the others. */
function logged(value: unknown, other: unknown): unknown {
  if (!Array.isArray(value) || !Array.isArray(other) || Math.max(value.length, other.length) <= LISTED) return value;
  const elsewhere = new Set(other);
  const own = value.filter((entry) => !elsewhere.has(entry));
  const shown = own.slice(0, LISTED);
  return [...shown, ...(own.length > LISTED ? [`and ${own.length - LISTED} more`] : []), ...(value.length > own.length ? [`and ${value.length - own.length} unchanged`] : [])];
}

/** The fields that change, as the log shows them: what they were and what they become. Null when nothing does. */
export function loggedChange(before: Record<string, unknown>, after: Record<string, unknown>): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const names = settingsChanges(before, after);
  if (names.length === 0) return null;
  const pick = (values: Record<string, unknown>, others: Record<string, unknown>) => Object.fromEntries(names.map((name) => [loggedNames[name] ?? name, logged(values[name], others[name])]));
  return { before: pick(before, after), after: pick(after, before) };
}

/**
 * What the row keeps of the default plan. The plan itself is marked among the plans; the code is kept once somebody chose
 * another one here, because the plan file must not undo that choice.
 */
export const keptDefaultPlan = (values: SettingsValues["subscriptions"], stored: string | null, current: string | null): string | null => (stored !== null || values.defaultPlan !== current ? values.defaultPlan : null);

/** So long after it was asked for, a test that nobody answered counts as failed, and its values are never used. */
const TEST_MINUTES = 10;
export const testIsOver = (askedAt: Date, now: Date): boolean => now.getTime() - askedAt.getTime() >= TEST_MINUTES * 60_000;

/** Whether a test still waits for its answer. Until then nobody else can put other values in its place. */
export const testRuns = (candidate: { state: "TESTING" | "FAILED"; at: Date } | null, now: Date): boolean => candidate?.state === "TESTING" && !testIsOver(candidate.at, now);

/** Why a test email did not go out, in plain words. Never anything the mail service wrote. */
const meanings: Record<string, string> = {
  MAIL_EENVELOPE: "The mail service refused the sender address. Check that it is verified there.",
  MAIL_EMESSAGE: "The mail service refused the email. Check that the sender address is verified there.",
  MAIL_EAUTH: "The mail service refused the login that is set on the server.",
  MAIL_TIMEOUT: "The mail service did not answer in time.",
  MAIL_ETIMEDOUT: "The mail service did not answer in time.",
  MAIL_ESOCKET: "The mail service could not be reached.",
  MAIL_ECONNECTION: "The mail service could not be reached.",
  MAIL_EDNS: "The mail service could not be reached.",
  TEST_NOT_ANSWERED: "No answer came in time. Check under Background Jobs that the workers run.",
};
export const testMeaning = (code: string): string => meanings[code] ?? "The mail service did not accept the test email.";
