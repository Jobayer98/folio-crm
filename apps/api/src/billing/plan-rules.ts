import { UNLIMITED } from "@folio/contracts/billing";
import { type AddonEntitlement, entitlementKeys, type PlanEntitlements, type PlanModule, planModules } from "@folio/database/schema/billing";

export type Availability = "GENERAL" | "BETA" | "PREVIEW" | "PLANNED";
export interface ModuleFacts {
  key: PlanModule;
  name: string;
  description: string;
  requires: readonly PlanModule[];
  availability: Availability;
}
type Facts = Omit<ModuleFacts, "key">;

const built = (name: string, description: string, requires: readonly PlanModule[] = []): Facts => ({ name, description, requires, availability: "GENERAL" });
const planned = (...facts: Parameters<typeof built>): Facts => ({ ...built(...facts), availability: "PLANNED" });

const modules: Record<PlanModule, Facts> = {
  contacts: built("Contacts & Companies", "People and companies, with owners, duplicate hints and history"),
  leads: built("Leads", "Capture, assign, qualify and convert leads", ["contacts"]),
  deals: built("Deals & Pipelines", "Pipelines with stages, and the board", ["contacts"]),
  activities: built("Activities & Tasks", "Calls, meetings, notes, tasks and reminders", ["contacts"]),
  reports: built("Dashboard & Reports", "Sales, lead and team figures", ["leads", "deals"]),
  customization: built("Custom Fields & Views", "Own fields, tags and saved views", ["contacts"]),
  imports: built("Import", "Records from CSV files", ["contacts"]),
  files: built("Files", "Files on records", ["contacts"]),
  conversations: built("Inbox & Email", "Connected mailboxes and shared inboxes", ["contacts"]),
  lead_capture: built("Web Forms", "Forms on websites and lead sources", ["leads"]),
  automation: built("Automation", "Rules, lead scoring and routing", ["leads", "activities"]),
  sales_operations: built("Products, Quotes & Targets", "Catalog, quotes and sales targets", ["deals"]),
  api: built("API", "Keys and the public API", ["contacts"]),
  calendar: planned("Calendar", "Meetings and booking pages", ["activities"]),
  marketing: planned("Marketing", "Segments and email campaigns", ["contacts", "conversations"]),
  whatsapp: planned("WhatsApp", "WhatsApp in the inbox", ["conversations"]),
  support: planned("Support", "Tickets for customers of a business", ["conversations"]),
  assistant: planned("Assistant", "Drafts and summaries by AI", ["conversations"]),
  sites: planned("Sites", "Landing pages that bring in leads", ["lead_capture"]),
};
/** Every module, what it needs, and whether it can be sold (BR-OPS-030). */
export const moduleFacts: readonly ModuleFacts[] = planModules.map((key) => ({ key, ...modules[key] }));

export type EntitlementKind = "LIMIT" | "QUOTA" | "NUMBER";
export interface EntitlementFacts {
  key: (typeof entitlementKeys)[number];
  name: string;
  /** A ceiling, an allowance for each month, or a number that nobody uses up. */
  kind: EntitlementKind;
  /** The module without which it means nothing. */
  module: PlanModule | null;
  unlimited: boolean;
}
const limits: Record<EntitlementFacts["key"], Omit<EntitlementFacts, "key">> = {
  seats: { name: "Seats", kind: "LIMIT", module: null, unlimited: false },
  storage_bytes: { name: "Storage", kind: "LIMIT", module: "files", unlimited: false },
  campaign_emails_month: { name: "Campaign emails", kind: "QUOTA", module: "marketing", unlimited: true },
  whatsapp_conversations_month: { name: "WhatsApp conversations", kind: "QUOTA", module: "whatsapp", unlimited: true },
  ai_credits_month: { name: "AI credits", kind: "QUOTA", module: "assistant", unlimited: true },
  sites: { name: "Sites", kind: "LIMIT", module: "sites", unlimited: true },
  automation_rules: { name: "Active automation rules", kind: "LIMIT", module: "automation", unlimited: true },
  automation_runs_hour: { name: "Automation runs an hour", kind: "LIMIT", module: "automation", unlimited: false },
  automation_history_days: { name: "Automation history in days", kind: "NUMBER", module: "automation", unlimited: false },
  api_keys: { name: "API keys", kind: "LIMIT", module: "api", unlimited: true },
};
export const entitlementFacts: readonly EntitlementFacts[] = entitlementKeys.map((key) => ({ key, ...limits[key] }));

/** Something that can be bought on top of a version, for the whole subscription. */
export interface PlanAddon {
  name: string;
  entitlement: AddonEntitlement;
  amount: number;
  monthlyMinor: number | null;
  yearlyMinor: number | null;
}
/** What decides whether a version can be sold. */
export interface PlanContents {
  monthlyMinor: number | null;
  yearlyMinor: number | null;
  trialDays: number | null;
  modules: readonly PlanModule[];
  entitlements: PlanEntitlements;
  addons: readonly PlanAddon[];
}
export interface PlanIssue {
  /** Where it is: `prices`, `modules`, `modules.<key>`, `entitlements.<key>` or `addons.<index>`. */
  field: string;
  message: string;
}

const listed = (names: readonly string[]) => new Intl.ListFormat("en-GB").format(names);

/** What stops a version from being published, and what is worth a second look (BR-OPS-020). */
export function checkPlan({ monthlyMinor, yearlyMinor, modules: chosen, entitlements, addons }: PlanContents): { errors: PlanIssue[]; warnings: PlanIssue[] } {
  const errors: PlanIssue[] = [];
  const warnings: PlanIssue[] = [];
  const has = new Set(chosen);
  if (monthlyMinor === null && yearlyMinor === null) errors.push({ field: "prices", message: "Set a price per month, per year or both." });
  if (has.size === 0) errors.push({ field: "modules", message: "Include at least one module." });
  for (const { key, name, requires, availability } of moduleFacts) {
    if (!has.has(key)) continue;
    const field = `modules.${key}`;
    const missing = requires.filter((each) => !has.has(each)).map((each) => modules[each].name);
    if (missing.length > 0) errors.push({ field, message: `${name} needs ${listed(missing)}.` });
    if (availability === "PLANNED") errors.push({ field, message: `${name} is not available yet and can't be sold.` });
    else if (availability !== "GENERAL") warnings.push({ field, message: `${name} is ${availability === "BETA" ? "in beta" : "a preview"}. Say so where the plan is sold.` });
  }
  for (const { key, name, module } of entitlementFacts) {
    const value = entitlements[key] ?? 0;
    const field = `entitlements.${key}`;
    if (key === "seats") {
      if (value < 1) errors.push({ field, message: "Allow at least one seat." });
    } else if (module && value > 0 && !has.has(module)) errors.push({ field, message: `${name} needs the module ${modules[module].name}.` });
    else if (module && value === 0 && has.has(module)) warnings.push({ field, message: `${modules[module].name} is included, but ${name} is 0.` });
  }
  addons.forEach((addon, index) => {
    const field = `addons.${index}`;
    const { name, module } = limits[addon.entitlement];
    if (module && !has.has(module)) errors.push({ field, message: `${addon.name} needs the module ${modules[module].name}.` });
    if (entitlements[addon.entitlement] === UNLIMITED) errors.push({ field, message: `${addon.name} adds nothing: ${name} is already unlimited.` });
    // One subscription is paid by the month or by the year, never by both.
    if (monthlyMinor !== null && addon.monthlyMinor === null) errors.push({ field, message: `${addon.name} needs a price per month, because the plan has one.` });
    if (yearlyMinor !== null && addon.yearlyMinor === null) errors.push({ field, message: `${addon.name} needs a price per year, because the plan has one.` });
  });
  if (monthlyMinor !== null && yearlyMinor !== null) {
    if (yearlyMinor > monthlyMinor * 12) warnings.push({ field: "prices", message: "A year costs more than twelve single months." });
    if (yearlyMinor < monthlyMinor * 7) warnings.push({ field: "prices", message: "A year costs less than seven single months." });
  }
  return { errors, warnings };
}

export interface PlanChange {
  kind: "NAME" | "DESCRIPTION" | "MONTHLY" | "YEARLY" | "TRIAL" | "MODULE" | "ENTITLEMENT" | "ADDON";
  /** Which module, entitlement or, by its name, add-on. */
  key: string | null;
  /** As stored, an add-on as JSON; null where there is or was nothing. */
  from: string | null;
  to: string | null;
}
type Described = PlanContents & { name: string; description: string };

/** What is different in `to`, in the order in which a plan is written. */
export function planChanges(from: Described, to: Described): PlanChange[] {
  const text = (value: string | number | null) => (value === null || value === "" ? null : String(value));
  const change = (kind: PlanChange["kind"], a: string | number | null, b: string | number | null, key: string | null = null): PlanChange[] => (a === b ? [] : [{ kind, key, from: text(a), to: text(b) }]);
  const included = (plan: Described, key: PlanModule) => (plan.modules.includes(key) ? "INCLUDED" : null);
  const addon = (plan: Described, name: string) => {
    const found = plan.addons.find((each) => each.name === name);
    return found ? JSON.stringify({ entitlement: found.entitlement, amount: found.amount, monthlyMinor: found.monthlyMinor, yearlyMinor: found.yearlyMinor }) : null;
  };
  const addonNames = [...new Set([...from.addons, ...to.addons].map(({ name }) => name))];
  return [
    ...change("NAME", from.name, to.name),
    ...change("DESCRIPTION", from.description, to.description),
    ...change("MONTHLY", from.monthlyMinor, to.monthlyMinor),
    ...change("YEARLY", from.yearlyMinor, to.yearlyMinor),
    ...change("TRIAL", from.trialDays, to.trialDays),
    ...planModules.flatMap((key) => change("MODULE", included(from, key), included(to, key), key)),
    ...entitlementKeys.flatMap((key) => change("ENTITLEMENT", from.entitlements[key] ?? 0, to.entitlements[key] ?? 0, key)),
    ...addonNames.flatMap((name) => change("ADDON", addon(from, name), addon(to, name), name)),
  ];
}

