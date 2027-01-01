import { billingAddons, billingPlanVersions as versions, billingPlans as plans, type PlanEntitlements, type PlanModule } from "@folio/database/schema/billing";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { apiError, moduleAvailability, notFound, type Transaction } from "../platform/public.js";
import { type PlanAddon, type PlanContents, checkPlan } from "./plan-rules.js";

// Everything here runs in a unit of work of the console's own role: the CRM's role cannot write plans.

/** What someone writes in a draft. */
export interface PlanFields extends PlanContents {
  name: string;
  description: string;
  note: string;
}
/** Everything but the provider's IDs, which the console's role cannot read. */
const readable = {
  id: versions.id, planCode: versions.planCode, number: versions.number, state: versions.state, name: versions.name, description: versions.description, note: versions.note,
  monthlyMinor: versions.monthlyMinor, yearlyMinor: versions.yearlyMinor, trialDays: versions.trialDays, modules: versions.modules, entitlements: versions.entitlements, sample: versions.sample,
  updatedAt: versions.updatedAt, publishedAt: versions.publishedAt, publishedBy: versions.publishedBy,
};
type Stored = typeof versions.$inferSelect;
export type StoredAddon = PlanAddon & { id: string };
export type PlanVersion = Pick<Stored, keyof typeof readable> & { addons: StoredAddon[] };
const planColumns = { code: plans.code, name: plans.name, currency: plans.currency, isDefault: plans.isDefault, active: plans.active, version: plans.version, updatedAt: plans.updatedAt };
export type PlanRow = Pick<typeof plans.$inferSelect, keyof typeof planColumns>;

/** The provider's IDs for the prices of a version, and whether they are for real money. */
export interface VersionPrices {
  monthlyPriceId: string | null;
  yearlyPriceId: string | null;
  pricesLive: boolean;
  addons: Array<{ id: string; monthlyPriceId: string | null; yearlyPriceId: string | null }>;
}

const now = sql`statement_timestamp()`;
const conflict = () => apiError(409, "VERSION_CONFLICT", "This plan was changed meanwhile. Check the current state and try again.");
const archived = () => apiError(409, "PLAN_ARCHIVED", "This plan is archived and can't change any more.");
const noDraft = () => apiError(409, "NO_DRAFT", "This plan has no draft.");

/** The versions of a plan, the newest first. */
export async function planVersions(tx: Transaction, code: string): Promise<PlanVersion[]> {
  const found = await tx.select(readable).from(versions).where(eq(versions.planCode, code)).orderBy(sql`${versions.number} desc`);
  const addons = await versionAddons(tx, found.map(({ id }) => id));
  return found.map((version) => ({ ...version, addons: addons.get(version.id) ?? [] }));
}

/** The add-ons of versions, in the order in which they were written. */
export async function versionAddons(tx: Transaction, versionIds: readonly string[]): Promise<Map<string, StoredAddon[]>> {
  const { id, planVersionId, name, entitlement, amount, monthlyMinor, yearlyMinor } = billingAddons;
  const rows = versionIds.length === 0 ? [] : await tx.select({ id, planVersionId, name, entitlement, amount, monthlyMinor, yearlyMinor }).from(billingAddons).where(inArray(planVersionId, [...versionIds])).orderBy(asc(billingAddons.position));
  const found = new Map<string, StoredAddon[]>();
  for (const { planVersionId: version, ...addon } of rows) found.set(version, [...(found.get(version) ?? []), addon]);
  return found;
}

async function writeAddons(tx: Transaction, planVersionId: string, addons: readonly PlanAddon[]) {
  await tx.delete(billingAddons).where(eq(billingAddons.planVersionId, planVersionId));
  if (addons.length === 0) return;
  await tx.insert(billingAddons).values(addons.map(({ name, entitlement, amount, monthlyMinor, yearlyMinor }, position) => ({ planVersionId, position, name, entitlement, amount, monthlyMinor, yearlyMinor })));
}

/** Notes the provider's prices of a version and of its add-ons. */
export async function storePrices(tx: Transaction, versionId: string, { addons, ...prices }: VersionPrices) {
  await tx.update(versions).set(prices).where(eq(versions.id, versionId));
  for (const { id, ...ids } of addons) await tx.update(billingAddons).set(ids).where(eq(billingAddons.id, id));
}

export async function planRow(tx: Transaction, code: string): Promise<PlanRow> {
  const [row] = await tx.select(planColumns).from(plans).where(eq(plans.code, code));
  if (!row) throw notFound();
  return row;
}

/** Changes of plans follow one another, those of the plan file included. They are rare, and names are unique among all. */
const inOrder = (tx: Transaction) => tx.execute(sql`select pg_advisory_xact_lock(187411, 2)`);

async function open(tx: Transaction, code: string, version: number) {
  await inOrder(tx);
  const plan = await planRow(tx, code);
  if (plan.version !== version) throw conflict();
  const all = await planVersions(tx, code);
  return { plan, all, draft: all.find(({ state }) => state === "DRAFT"), published: all.find(({ state }) => state === "PUBLISHED") };
}

/** Counts a change of the plan, so that whoever saw it before cannot overwrite it. */
const touch = (tx: Transaction, { code, version }: PlanRow, change: { name?: string; active?: boolean } = {}) =>
  tx.update(plans).set({ ...change, version: version + 1, updatedAt: now }).where(eq(plans.code, code));

async function assertNameFree(tx: Transaction, name: string, code: string | null) {
  const taken = await tx
    .select({ code: plans.code })
    .from(plans)
    .leftJoin(versions, and(eq(versions.planCode, plans.code), eq(versions.state, "DRAFT")))
    .where(and(code === null ? undefined : ne(plans.code, code), or(sql`lower(${plans.name}) = lower(${name})`, sql`lower(${versions.name}) = lower(${name})`)))
    .limit(1);
  if (taken.length > 0) throw apiError(409, "NAME_TAKEN", "Another plan already uses this name.", { name: "Another plan already uses this name." });
}

/** A limit of 0 says the same as none, so only one of the two is stored. */
const contentsOf = ({ name, description, note, monthlyMinor, yearlyMinor, trialDays, modules, entitlements }: PlanFields) => ({
  name, description, note, monthlyMinor, yearlyMinor, trialDays, modules: [...modules] as PlanModule[],
  entitlements: Object.fromEntries(Object.entries(entitlements).filter(([, value]) => value > 0)) as PlanEntitlements,
});

/** Addresses beside those of the plans, in the console and its API. */
const reserved = ["compare", "export", "new"];

async function freeCode(tx: Transaction, name: string): Promise<string> {
  const plain = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 30).replace(/-+$/, "") || "plan";
  const taken = new Set([...reserved, ...(await tx.select({ code: plans.code }).from(plans)).map(({ code }) => code)]);
  let code = plain;
  for (let next = 2; taken.has(code); next++) code = `${plain}-${next}`;
  return code;
}

async function insertDraft(tx: Transaction, planCode: string, number: number, fields: PlanFields) {
  const [draft] = await tx.insert(versions).values({ planCode, number, state: "DRAFT", ...contentsOf(fields) }).returning({ id: versions.id });
  if (!draft) throw new Error("The draft was not written.");
  await writeAddons(tx, draft.id, fields.addons);
}

/**
 * Makes another plan the one new businesses start on; false when it is not on sale. Subscriptions that run keep theirs.
 */
export async function chooseDefaultPlan(tx: Transaction, code: string): Promise<boolean> {
  const { rows } = await tx.execute<{ chosen: boolean }>(sql`select choose_default_plan(${code}) as chosen`);
  return rows[0]?.chosen === true;
}

/** The plans on sale, by name, and which of them new businesses start on. */
export const plansOnSale = (tx: Transaction) => tx.select({ code: plans.code, name: plans.name, isDefault: plans.isDefault }).from(plans).innerJoin(versions, and(eq(versions.planCode, plans.code), eq(versions.state, "PUBLISHED"))).where(eq(plans.active, true)).orderBy(asc(plans.name), asc(plans.code));

/** A plan that nobody can choose until its first draft is published. Without a currency it takes that of the default plan. */
export async function createPlan(tx: Transaction, fields: PlanFields, currency: string | null = null): Promise<string> {
  await inOrder(tx);
  await assertNameFree(tx, fields.name, null);
  const [standard] = await tx.select({ currency: plans.currency }).from(plans).where(eq(plans.isDefault, true));
  if (!standard) throw apiError(409, "NO_DEFAULT_PLAN", "This server has no plans yet. Run `pnpm billing:plans` once to set up the first ones.");
  const code = await freeCode(tx, fields.name);
  await tx.insert(plans).values({ code, name: fields.name, currency: currency ?? standard.currency, active: false });
  await insertDraft(tx, code, 1, fields);
  return code;
}

/** Writes the plan's one draft, and starts it if there is none. Returns its number and whether it is new. */
export async function savePlanDraft(tx: Transaction, code: string, version: number, fields: PlanFields): Promise<{ number: number; started: boolean }> {
  const { plan, all, draft, published } = await open(tx, code, version);
  if (published && !plan.active) throw archived();
  await assertNameFree(tx, fields.name, code);
  const number = draft?.number ?? (all[0]?.number ?? 0) + 1;
  if (draft) {
    await tx.update(versions).set({ ...contentsOf(fields), updatedAt: now }).where(eq(versions.id, draft.id));
    await writeAddons(tx, draft.id, fields.addons);
  } else await insertDraft(tx, code, number, fields);
  // Customers keep seeing the published name until the new one is published too.
  await touch(tx, plan, published ? {} : { name: fields.name });
  return { number, started: !draft };
}

/** Removes the draft, and with it a plan that was never published (BR-OPS-021). */
export async function discardPlanDraft(tx: Transaction, code: string, version: number): Promise<{ name: string; number: number; planDeleted: boolean }> {
  const { plan, draft, published } = await open(tx, code, version);
  if (!draft) throw noDraft();
  await tx.delete(versions).where(eq(versions.id, draft.id));
  if (published) await touch(tx, plan);
  else await tx.delete(plans).where(eq(plans.code, code));
  return { name: plan.name, number: draft.number, planDeleted: !published };
}

/** The draft, if it can be published as it is now; else 409 with every reason (BR-OPS-020). */
export async function publishableDraft(tx: Transaction, code: string, version: number, confirmName: string): Promise<{ plan: PlanRow; draft: PlanVersion; published: PlanVersion | undefined }> {
  const { plan, draft, published } = await open(tx, code, version);
  if (published && !plan.active) throw archived();
  if (!draft) throw noDraft();
  if (confirmName !== draft.name) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { confirmName: "This is not the name of the plan." });
  const { errors } = checkPlan(draft, await moduleAvailability(tx));
  if (errors.length > 0) {
    const reasons: Record<string, string> = {};
    for (const { field, message } of errors) reasons[field] = reasons[field] ? `${reasons[field]} ${message}` : message;
    throw apiError(409, "PLAN_NOT_PUBLISHABLE", "This draft can't be published yet.", reasons);
  }
  await assertNameFree(tx, draft.name, code);
  return { plan, draft, published };
}

/** Puts the draft on offer in place of the version before. Whoever has that one keeps it (BR-OPS-019). */
export async function publishPlan(tx: Transaction, code: string, version: number, confirmName: string, prices: VersionPrices | null, operatorId: string) {
  const found = await publishableDraft(tx, code, version, confirmName);
  const { plan, draft, published } = found;
  if (published) await tx.update(versions).set({ state: "SUPERSEDED" }).where(eq(versions.id, published.id));
  if (prices) await storePrices(tx, draft.id, prices);
  await tx.update(versions).set({ state: "PUBLISHED", publishedAt: now, publishedBy: operatorId, updatedAt: now }).where(eq(versions.id, draft.id));
  await touch(tx, plan, { name: draft.name, active: true });
  return found;
}

/** Takes the plan off the offer. Whoever has it keeps it; a draft goes, because nothing can be published any more. */
export async function archivePlan(tx: Transaction, code: string, version: number): Promise<PlanRow> {
  const { plan, draft, published } = await open(tx, code, version);
  if (!published) throw apiError(409, "PLAN_NOT_PUBLISHED", "This plan was never published. Discard its draft instead.");
  if (!plan.active) throw archived();
  if (plan.isDefault) throw apiError(409, "DEFAULT_PLAN", "New businesses start on the default plan, so it can't be archived.");
  if (draft) await tx.delete(versions).where(eq(versions.id, draft.id));
  await touch(tx, plan, { active: false });
  return plan;
}
