import { type SettingsSection, type SettingsValues, inNetworks, isSensitive, settingsChanges, settingsSchemas } from "@folio/contracts/platform-settings";

// What is typed on the settings pages, and what is saved. No browser and no server is needed to decide it.

export const sections: Record<SettingsSection, { title: string; description: string }> = {
  general: { title: "General", description: "Names and defaults shown across the platform." },
  branding: { title: "Branding", description: "Used on sign-in pages, in the workspace and in system emails. The logo mark is part of the product and cannot be changed here." },
  subscriptions: { title: "Subscription defaults", description: "Applied to new subscriptions. Existing ones are unchanged." },
  notifications: { title: "Notification preferences", description: "What the platform tells administrators about. Each administrator's own preferences apply to the rest." },
  security: { title: "Authentication & security", description: "Sign-in rules for administrators and users. They apply from the next sign-in and the next new password on." },
  registration: { title: "Registration policy", description: "Who may create a new business. Administrator accounts are never self-registered." },
  email: { title: "Email configuration", description: "Where system email comes from. A wrong value stops verification and reset messages." },
};
export const isSection = (value: string): value is SettingsSection => Object.hasOwn(sections, value);
export const pathOf = (section: SettingsSection) => (section === "general" ? "/settings" : `/settings/${section}`);

const labels: Record<SettingsSection, Record<string, string>> = {
  general: { platformName: "Platform name", supportEmail: "Support email", defaultTimezone: "Default time zone", billingCurrency: "Billing currency", statusPageUrl: "Status page address" },
  branding: { productName: "Product name", accentColor: "Accent color", emailFooter: "Email footer", poweredBy: "Folio logo on public pages" },
  subscriptions: { defaultPlan: "Default plan", trialDays: "Trial length", graceDays: "Grace period" },
  notifications: {
    paymentFailed: "Failed payments", disputes: "Disputed payments", newBusiness: "New businesses", suspensions: "Suspensions", incidents: "Incidents", deadJobs: "Dead jobs",
    accessDecisions: "Support access decisions", unassignedTickets: "Unassigned tickets", weeklySummary: "Weekly summary",
  },
  security: {
    administratorCode: "Code for administrators", adminSessionHours: "Session length", adminIdleMinutes: "Sign out when idle", allowedNetworks: "Allowed networks",
    userPasswordLength: "Minimum password length", userSessionDays: "Stay signed in", userLockAfter: "Lock after failed attempts",
  },
  registration: { mode: "Who can register", blockedDomains: "Blocked domains", workspacesPerUser: "Workspaces per user" },
  email: { senderName: "Sender name", senderAddress: "Sender address", replyTo: "Reply-to address" },
};
export const labelOf = (section: SettingsSection, name: string): string => labels[section][name] ?? name;

/** What stands in a form: text as it was typed, and switches. */
export type Fields = Readonly<Record<string, string | boolean>>;
export type Problems = Readonly<Record<string, string>>;

/** The stored values as they stand in the form. A list has one entry on each line. */
export const fieldsOf = (values: object): Fields =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === "boolean" ? value : Array.isArray(value) ? value.join("\n") : value === null ? "" : String(value)]));

const lists = ["allowedNetworks", "blockedDomains"];
const numbers = ["trialDays", "graceDays", "adminSessionHours", "adminIdleMinutes", "userPasswordLength", "userSessionDays", "userLockAfter", "workspacesPerUser"];
/** Fields where nothing typed is an answer: the server's own value, or none at all. */
const optional = ["supportEmail", "billingCurrency", "statusPageUrl", "accentColor", "defaultPlan", "senderName", "senderAddress", "replyTo"];

function typed(name: string, value: string | boolean): unknown {
  if (typeof value === "boolean") return value;
  if (lists.includes(name)) return value.split(/[\n,]/);
  const text = value.trim();
  if (numbers.includes(name)) return /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
  return optional.includes(name) && text === "" ? null : value;
}

/** Reads the form by the same rules as the server: the values to save, or what is wrong with each field. */
export function read<Section extends SettingsSection>(section: Section, fields: Fields, ownAddress: string | null): { values: SettingsValues[Section] } | { problems: Problems } {
  const result = settingsSchemas[section].safeParse(Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, typed(name, value)])));
  if (!result.success) {
    const problems: Record<string, string> = {};
    for (const { path, message } of result.error.issues) problems[String(path[0])] ??= message;
    return { problems };
  }
  const { data } = result;
  if ("allowedNetworks" in data && !inNetworks(data.allowedNetworks, ownAddress)) {
    return { problems: { allowedNetworks: `Your own address${ownAddress ? `, ${ownAddress},` : ""} is not in this list. Add it, or you could not come back.` } };
  }
  return { values: data as SettingsValues[Section] };
}

export const isDirty = (fields: Fields, base: object): boolean => settingsChanges(fieldsOf(base), fields).length > 0;

/** What the question before a sensitive change says will happen, one fact on each line. */
export function effects(section: SettingsSection, before: object, after: object): string[] {
  const names = settingsChanges({ ...before }, { ...after });
  const next = after as Partial<SettingsValues["security"] & SettingsValues["registration"]>;
  const changed = (name: string) => names.includes(name);
  return [
    `Changes: ${names.map((name) => labelOf(section, name)).join(", ")}.`,
    ...(changed("allowedNetworks") && next.allowedNetworks?.length ? ["Administrators can use the platform admin only from the networks in the list, also to sign in."] : []),
    ...(changed("allowedNetworks") && !next.allowedNetworks?.length ? ["Administrators can use the platform admin from any network."] : []),
    ...(changed("mode") && next.mode !== "OPEN" ? ["Nobody can register or create another workspace. People who are invited can still join."] : []),
    ...(changed("mode") && next.mode === "OPEN" ? ["Anyone with a verified email can create a business."] : []),
    ...(section === "email" ? ["A test email goes to you first. The new values are used only after the mail service accepted it."] : []),
    ...(isSensitive(section) ? ["Recorded in the audit log with your reason."] : []),
  ];
}
