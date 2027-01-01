import { readBillingSettings, readSupportEmail } from "@folio/config/env";
import { type SettingsSection, type SettingsValues, readSettings, settingsDefaults, settingsSections } from "@folio/contracts/platform-settings";
import { platformSettings as settings } from "@folio/database/schema/platform";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { Database, type Transaction } from "./database.js";
import { apiError } from "./errors.js";
import { failureCode } from "./failure.js";
import { log } from "./log.js";

type Reader = Pick<Transaction, "select">;

/** What the server's own settings say; they count until something is stored. */
const serverDefaults = (): SettingsValues => settingsDefaults({ supportEmail: readSupportEmail(process.env), ...readBillingSettings(process.env) });

function valuesOf<Section extends SettingsSection>(section: Section, stored: unknown): SettingsValues[Section] {
  const { values, broken } = readSettings(section, stored, serverDefaults()[section]);
  if (broken.length > 0) log.warn("A stored platform setting cannot be used; its default counts.", { handler: section, errorCode: "SETTING_BROKEN" });
  return values;
}

async function storedIn<Section extends SettingsSection>(reader: Reader, section: Section): Promise<{ values: SettingsValues[Section]; version: number }> {
  const [row] = await reader.select({ values: settings.values, version: settings.version }).from(settings).where(eq(settings.section, section));
  return { values: valuesOf(section, row?.values), version: row?.version ?? 0 };
}

/**
 * A section as it holds now, and its version, which is 0 while nothing is stored. Settings that cannot be read count as
 * not set, so that nobody is kept out by them; inside a unit of work the rest of it goes on.
 */
export async function settingsIn<Section extends SettingsSection>(tx: Transaction, section: Section): Promise<{ values: SettingsValues[Section]; version: number }> {
  return orDefaults(section, () => tx.transaction((inner) => storedIn(inner, section)));
}

async function orDefaults<Section extends SettingsSection>(section: Section, read: () => Promise<{ values: SettingsValues[Section]; version: number }>) {
  try {
    return await read();
  } catch (error) {
    log.warn("The platform settings could not be read; the defaults count.", { handler: section, errorCode: failureCode(error) });
    return { values: serverDefaults()[section], version: 0 };
  }
}

/**
 * What staff set for the whole of Folio (BR-OPS-042). Read from the database at every use and never kept, so that a
 * change counts at once in every process.
 */
@Injectable()
export class PlatformSettings {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Inside a unit of work pass its `tx`. */
  async read<Section extends SettingsSection>(section: Section, tx?: Transaction): Promise<SettingsValues[Section]> {
    const { values } = await (tx ? settingsIn(tx, section) : orDefaults(section, () => storedIn(this.database.db, section)));
    return values;
  }

  /** Every section, for one reader of several. */
  async readAll(): Promise<SettingsValues> {
    try {
      const rows = await this.database.db.select({ section: settings.section, values: settings.values }).from(settings);
      const stored = new Map(rows.map((row) => [row.section, row.values]));
      return Object.fromEntries(settingsSections.map((section) => [section, valuesOf(section, stored.get(section))])) as SettingsValues;
    } catch (error) {
      log.warn("The platform settings could not be read; the defaults count.", { errorCode: failureCode(error) });
      return serverDefaults();
    }
  }
}

// --- For the console, in its own units of work -------------------------------------------------------------------------

export type SettingsCandidate = { id: string; values: Record<string, unknown>; state: "TESTING" | "FAILED"; code: string | null; by: string; at: Date };
export interface SettingsRow<Section extends SettingsSection = SettingsSection> {
  section: Section;
  values: SettingsValues[Section];
  /** 0 while nothing was saved. */
  version: number;
  updatedBy: string | null;
  updatedAt: Date | null;
  candidate: SettingsCandidate | null;
}

function rowOf<Section extends SettingsSection>(section: Section, row: typeof settings.$inferSelect | undefined): SettingsRow<Section> {
  const saved = row !== undefined && row.version > 0;
  const { candidate, candidateId, candidateState, candidateCode, candidateBy, candidateAt } = row ?? {};
  return {
    section,
    values: valuesOf(section, row?.values),
    version: row?.version ?? 0,
    updatedBy: saved ? row.updatedBy : null,
    updatedAt: saved ? row.updatedAt : null,
    candidate: candidate && candidateId && candidateState && candidateBy && candidateAt ? { id: candidateId, values: candidate, state: candidateState, code: candidateCode ?? null, by: candidateBy, at: candidateAt } : null,
  };
}

export async function settingsRow<Section extends SettingsSection>(tx: Transaction, section: Section): Promise<SettingsRow<Section>> {
  const [row] = await tx.select().from(settings).where(eq(settings.section, section));
  return rowOf(section, row);
}

/** The section, locked for the unit of work, as its editor saw it; 409 once somebody else changed it. */
export async function lockSettings<Section extends SettingsSection>(tx: Transaction, section: Section, version: number): Promise<SettingsRow<Section>> {
  await tx.insert(settings).values({ section }).onConflictDoNothing({ target: settings.section });
  const [row] = await tx.select().from(settings).where(eq(settings.section, section)).for("no key update");
  if (!row || row.version !== version) throw apiError(409, "VERSION_CONFLICT", "These settings were changed meanwhile. Load the latest and try again.");
  return rowOf(section, row);
}

const noCandidate = { candidate: null, candidateId: null, candidateState: null, candidateCode: null, candidateBy: null, candidateAt: null };

/** Puts new values in the place of the old ones. The caller has locked the section and checked the values. */
export async function storeSettings<Section extends SettingsSection>(tx: Transaction, section: Section, values: SettingsValues[Section], updatedBy: string | null): Promise<void> {
  await tx
    .update(settings)
    .set({ values: { ...values }, version: sql`${settings.version} + 1`, updatedBy, updatedAt: sql`statement_timestamp()`, ...noCandidate })
    .where(eq(settings.section, section));
}

/** Notes values that wait for a test. They take the place of an earlier candidate; what is in use stays. */
export async function proposeSettings<Section extends SettingsSection>(tx: Transaction, section: Section, { id, values, by }: { id: string; values: SettingsValues[Section]; by: string }): Promise<void> {
  await tx
    .update(settings)
    .set({ candidate: { ...values }, candidateId: id, candidateState: "TESTING", candidateCode: null, candidateBy: by, candidateAt: sql`statement_timestamp()` })
    .where(eq(settings.section, section));
}

/** The candidate that a test is about, locked; undefined once another one or a change took its place. */
export async function lockCandidate<Section extends SettingsSection>(tx: Transaction, section: Section, id: string): Promise<SettingsRow<Section> | undefined> {
  const [row] = await tx.select().from(settings).where(and(eq(settings.section, section), eq(settings.candidateId, id), eq(settings.candidateState, "TESTING"))).for("no key update");
  return row && rowOf(section, row);
}

export async function refuseCandidate(tx: Transaction, section: SettingsSection, id: string, code: string): Promise<void> {
  await tx.update(settings).set({ candidateState: "FAILED", candidateCode: code }).where(and(eq(settings.section, section), eq(settings.candidateId, id)));
}
