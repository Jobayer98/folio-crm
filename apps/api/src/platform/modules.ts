import { type ModuleAvailability, type ModuleKey, moduleKeys, platformModules } from "@folio/database/schema/platform";
import { eq, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { apiError } from "./errors.js";

/** The keys belong to the tables; other contexts take them from here. */
export { type ModuleKey, moduleKeys };

export interface ModuleFacts {
  key: ModuleKey;
  name: string;
  description: string;
  /** Without these it makes no sense: it is open only while each of them is. */
  requires: readonly ModuleKey[];
  /** Whether this release has it. What is not built stays planned. */
  built: boolean;
}
type Facts = Omit<ModuleFacts, "key">;

const built = (name: string, description: string, requires: readonly ModuleKey[] = []): Facts => ({ name, description, requires, built: true });
const planned = (...facts: Parameters<typeof built>): Facts => ({ ...built(...facts), built: false });

const modules: Record<ModuleKey, Facts> = {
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
  calendar: built("Calendar", "Meetings, reminders and working hours", ["activities"]),
  marketing: planned("Marketing", "Segments and email campaigns", ["contacts", "conversations"]),
  whatsapp: planned("WhatsApp", "WhatsApp in the inbox", ["conversations"]),
  support: planned("Support", "Tickets for customers of a business", ["conversations"]),
  assistant: planned("Assistant", "Drafts and summaries by AI", ["conversations"]),
  sites: planned("Sites", "Landing pages that bring in leads", ["lead_capture"]),
};
/** Every module and what it needs (BR-OPS-030). */
export const moduleFacts: readonly ModuleFacts[] = moduleKeys.map((key) => ({ key, ...modules[key] }));
export const moduleName = (key: ModuleKey) => modules[key].name;

/** The module and everything it needs, also indirectly. */
export function withRequired(key: ModuleKey): ModuleKey[] {
  const found = new Set<ModuleKey>([key]);
  // A set also hands out what is added while it is walked through.
  for (const each of found) for (const required of modules[each].requires) found.add(required);
  return [...found];
}

export type Availabilities = Readonly<Record<ModuleKey, ModuleAvailability>>;
export interface ModuleState {
  availability: ModuleAvailability;
  /** Goes up with every change; 0 while nobody has made one. */
  version: number;
  updatedAt: Date | null;
}

/** Each module's availability now: what the console set, else what the code says. */
export async function moduleStates(tx: Transaction): Promise<Record<ModuleKey, ModuleState>> {
  const set = new Map((await tx.select().from(platformModules)).map((row) => [row.key, row]));
  const entries = moduleFacts.map(({ key, built: exists }): [ModuleKey, ModuleState] => {
    const row = set.get(key);
    // A release that no longer has a module does not offer it, whatever was set before.
    const availability = exists ? (row?.availability ?? "GENERAL") : "PLANNED";
    return [key, { availability, version: row?.version ?? 0, updatedAt: row?.updatedAt ?? null }];
  });
  return Object.fromEntries(entries) as Record<ModuleKey, ModuleState>;
}

export async function moduleAvailability(tx: Transaction): Promise<Availabilities> {
  const states = await moduleStates(tx);
  return Object.fromEntries(moduleKeys.map((key) => [key, states[key].availability])) as Record<ModuleKey, ModuleAvailability>;
}

/** Why a module is closed for a business: nobody has it, or its plan does not include it. */
export type Closure = "HIDDEN" | "NOT_INCLUDED";
export type ClosedModules = ReadonlyMap<ModuleKey, Closure>;

/**
 * The modules a business can't use: first by availability, then by its plan (BR-OPS-029). `included`: what the plan has,
 * or null where no plan applies. A module is closed as well while one that it needs is.
 */
export function closedModules(availability: Availabilities, included: readonly ModuleKey[] | null): ClosedModules {
  const has = included && new Set(included);
  const closed = new Map<ModuleKey, Closure>();
  for (const key of moduleKeys) {
    const needed = withRequired(key);
    if (needed.some((each) => availability[each] === "PLANNED")) closed.set(key, "HIDDEN");
    else if (has && needed.some((each) => !has.has(each))) closed.set(key, "NOT_INCLUDED");
  }
  return closed;
}

/**
 * Sets a module's availability (BR-OPS-030). Data and plans stay as they are. Runs in the caller's unit of work, as the
 * console's role; `version` is the one the caller saw. Returns what it was. 409 for a module that is not built.
 */
export async function setModuleAvailability(tx: Transaction, key: ModuleKey, version: number, availability: ModuleAvailability): Promise<ModuleAvailability> {
  if (!modules[key].built) throw apiError(409, "MODULE_NOT_BUILT", "This module is not part of this release yet, so it stays planned.");
  const conflict = () => apiError(409, "VERSION_CONFLICT", "This module was changed meanwhile. Reload the page and try again.");
  const before = await moduleStates(tx);
  if (before[key].version !== version) throw conflict();
  if (before[key].availability === availability) throw apiError(409, "NOTHING_CHANGED", "The module already has this availability.");
  const next = { availability, version: version + 1, updatedAt: sql`statement_timestamp()` };
  // The condition on the version decides between two changes at the same moment.
  const written =
    version === 0
      ? await tx.insert(platformModules).values({ key, ...next }).onConflictDoNothing().returning({ key: platformModules.key })
      : await tx.update(platformModules).set(next).where(sql`${eq(platformModules.key, key)} and ${platformModules.version} = ${version}`).returning({ key: platformModules.key });
  if (written.length === 0) throw conflict();
  return before[key].availability;
}
