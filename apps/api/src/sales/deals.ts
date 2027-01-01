import { Inject, Injectable } from "@nestjs/common";
import {
  dealContactLimit,
  type CreateDealInput,
  type DealSort,
  type ListDealsQuery,
  boardPage,
  type BoardQuery,
  type MoveDealInput,
  type PutDealContactInput,
  type ReopenDealInput,
  type ReorderDealInput,
  type StageCategory,
  type UpdateDealInput,
} from "@folio/contracts/sales";
import type { CustomValues } from "@folio/contracts/custom-values";
import { dealContacts, dealHistory, deals, pipelineStages, pipelines } from "@folio/database/schema/sales";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { dealAssigned, dealCreated, dealStageChanged } from "./events.js";
import { assertVisible, summaries, type CustomerSummary } from "../customers/public.js";
import { SavedViews, assertTags, customFieldSet, readCustomValues, writeCustomValues, withView } from "../customization/public.js";
import {
  Database,
  apiError,
  compileQuery,
  describeFields,
  currentRequestId,
  exportSelection,
  exportValues,
  notFound,
  outbox,
  parseQuery,
  referencedIds,
  textMatch,
  type ExportPage,
  type SearchHit,
  type Transaction,
} from "../platform/public.js";
import { filterLimits } from "@folio/contracts/analytics";
import {
  MemberDirectory,
  assertActiveMember,
  auditActorOf,
  can,
  eventActorOf,
  isDelegated,
  lockCurrency,
  principalScope,
  resolveActor,
  memberScope,
  recordScope,
  recordShareEnded,
  workspaceSettings,
  type ActorContext,
  type Caller,
  type DelegatedPrincipal,
  type Permission,
  type RecordScope,
} from "../tenancy/public.js";
import { dealQueryFields } from "./fields.js";
import { dealArchived } from "./references.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";

const DEFAULT_PAGE = 25;
/** BR-SAL-019: gaps between neighbours in a stage. */
const SORT_GAP = 1024;

interface DealRow {
  id: string;
  pipelineId: string;
  stageId: string;
  title: string;
  amount: string;
  closingAmount: string | null;
  companyId: string | null;
  ownerMembershipId: string | null;
  expectedCloseDate: string | null;
  customValues: unknown;
  tagIds: string[];
  closedAt: Date | null;
  lostReason: string | null;
  version: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: deals.id,
  pipelineId: deals.pipelineId,
  stageId: deals.stageId,
  title: deals.title,
  amount: deals.amount,
  closingAmount: deals.closingAmount,
  companyId: deals.companyId,
  ownerMembershipId: deals.ownerMembershipId,
  expectedCloseDate: deals.expectedCloseDate,
  customValues: deals.customValues,
  tagIds: deals.tagIds,
  closedAt: deals.closedAt,
  lostReason: deals.lostReason,
  version: deals.version,
  archivedAt: deals.archivedAt,
  createdAt: deals.createdAt,
  updatedAt: deals.updatedAt,
};

interface StageRef {
  id: string;
  pipelineId: string;
  name: string;
  category: StageCategory;
  probability: number;
  archivedAt: Date | null;
  pipelineName: string;
  pipelineArchivedAt: Date | null;
}

interface ContactLink {
  dealId: string;
  contactId: string;
  isPrimary: boolean;
  relationshipLabel: string | null;
}

/** A deal as the API returns it. */
export interface DealView {
  id: string;
  title: string;
  amount: string;
  closingAmount: string | null;
  pipeline: { id: string; name: string; archived: boolean };
  stage: { id: string; name: string; category: StageCategory; probability: number; archived: boolean };
  company: { id: string; name: string | null; restricted: boolean; archived: boolean } | null;
  contacts: Array<{
    contactId: string;
    name: string | null;
    restricted: boolean;
    archived: boolean;
    isPrimary: boolean;
    relationshipLabel: string | null;
  }>;
  ownerMembershipId: string | null;
  ownerName: string | null;
  expectedCloseDate: string | null;
  /** Custom values by field key (BR-CFG-007). */
  customFields: CustomValues;
  /** The record's tags (BR-CFG-009). */
  tagIds: string[];
  closedAt: string | null;
  lostReason: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** Everything a view needs that is read inside the unit of work; owner names are added after it. */
interface Loaded {
  rows: DealRow[];
  stages: Map<string, StageRef>;
  links: ContactLink[];
  customers: Awaited<ReturnType<typeof summaries>>;
}

const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This deal changed since you loaded it. Reload and try again.");
const invalidInput = (field: string, message: string) =>
  apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: message });
const member = (caller: ActorContext): AuditActor => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId });
const now = sql`statement_timestamp()`;
/** What a text search looks through. */
const searched = [sql`${deals.title}`];
const textSearch = (q: string): SQL => textMatch(q, searched).contains;
/** An amount as PostgreSQL stores it (numeric(18,2)), so "1500" and "1500.00" compare equal. */
const storedAmount = (value: string) => {
  const [whole, fraction = ""] = value.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
};

/** Owner and Admin see every deal, unassigned included; others the deals whose owner is in their scope. */
// A deal shared with the actor is in scope too (BR-TEN-037).
const inScope = (scope: RecordScope): SQL | undefined => scope.condition(deals.ownerMembershipId, deals.id);

const sortColumn: Record<DealSort, SQL> = {
  title: sql`lower(${deals.title})`,
  amount: sql`${deals.amount}`,
  createdAt: sql`${deals.createdAt}`,
  updatedAt: sql`${deals.updatedAt}`,
};
/** The sort value as text for the cursor: timestamps at microsecond precision, titles as compared, amounts exactly. */
const sortValue: Record<DealSort, SQL<string>> = {
  title: sql<string>`lower(${deals.title})`,
  amount: sql<string>`${deals.amount}::text`,
  createdAt: sql<string>`to_char(${deals.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  updatedAt: sql<string>`to_char(${deals.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};
const sortCast: Record<DealSort, string> = { title: "text", amount: "numeric", createdAt: "timestamptz", updatedAt: "timestamptz" };
const validSortValue: Record<DealSort, (value: string) => boolean> = {
  title: (value) => value.length <= 1000,
  amount: (value) => /^(0|[1-9][0-9]{0,15})\.[0-9]{2}$/.test(value),
  createdAt: isInstant,
  updatedAt: isInstant,
};

/**
 * Deals. Every statement runs in the workspace's unit of work, so RLS confines it to that workspace; a deal outside the
 * caller's scope looks missing (404). Lock order: the pipeline (shared, so pipeline configuration waits for deal
 * changes and the other way round), then the stage when a deal is placed in it, then the deal. Every change writes its
 * audit entry, and every lifecycle change its history entry (BR-SAL-024), in the same transaction.
 */
@Injectable()
export class Deals {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(SavedViews) private readonly savedViews: SavedViews,
  ) {}

  async list(actor: ActorContext, query: ListDealsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "createdAt";
    const direction = query.direction ?? "desc";
    const archived = query.archived ?? "false";
    const filter = fingerprint({
      sort,
      direction,
      archived,
      pipelineId: query.pipelineId,
      stageId: query.stageId,
      state: query.state,
      owner: query.owner,
      companyId: query.companyId,
      contactId: query.contactId,
      q: query.q,
    });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter, validSortValue[sort]) : undefined;
    const { loaded, total, more, last } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const scope = await recordScope(tx, caller, "deals.read");
      if (query.owner === "unassigned" && !scope.all) {
        return { loaded: await this.load(tx, caller, []), total: 0, more: false, last: undefined };
      }
      const closedIn = (category: StageCategory) =>
        and(
          isNotNull(deals.closedAt),
          sql`exists (select 1 from ${pipelineStages} where ${pipelineStages.id} = ${deals.stageId} and ${pipelineStages.category} = ${category})`,
        );
      // The same conditions bound the page and the total, so the total counts only deals the viewer may see.
      const matching = and(
        eq(deals.workspaceId, caller.workspaceId),
        inScope(scope),
        query.owner === "unassigned" ? isNull(deals.ownerMembershipId) : query.owner ? eq(deals.ownerMembershipId, query.owner) : undefined,
        archived === "false" ? isNull(deals.archivedAt) : archived === "true" ? isNotNull(deals.archivedAt) : undefined,
        query.pipelineId ? eq(deals.pipelineId, query.pipelineId) : undefined,
        query.stageId ? eq(deals.stageId, query.stageId) : undefined,
        query.state === "open" ? isNull(deals.closedAt) : query.state === "won" ? closedIn("WON") : query.state === "lost" ? closedIn("LOST") : undefined,
        query.companyId ? eq(deals.companyId, query.companyId) : undefined,
        query.contactId
          ? sql`exists (select 1 from ${dealContacts} where ${dealContacts.dealId} = ${deals.id} and ${dealContacts.contactId} = ${query.contactId})`
          : undefined,
        query.q ? textSearch(query.q) : undefined,
      );
      const key = sortColumn[sort];
      const after = position
        ? sql`(${key}, ${deals.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}::${sql.raw(sortCast[sort])}, ${position.id}::uuid)`
        : undefined;
      const order = direction === "asc" ? asc : desc;
      const rows = (await tx
        .select({ ...columns, position: sortValue[sort] })
        .from(deals)
        .where(and(matching, after))
        .orderBy(order(key), order(deals.id))
        .limit(limit + 1)
        .offset(query.page ? (query.page - 1) * limit : 0)) as Array<DealRow & { position: string }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(deals).where(matching);
      const page = rows.slice(0, limit);
      return { loaded: await this.load(tx, caller, page), total: counted?.total ?? 0, more: rows.length > limit, last: page.at(-1) };
    });
    return {
      data: await this.views(actor, loaded),
      nextCursor: more && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.id }) : null,
      total,
    };
  }

  /** The fields this workspace's members can filter, sort and show by, as the metadata publishes them. */
  async describeFields(actor: ActorContext) {
    return describeFields(await this.database.run({ workspaceId: actor.workspaceId }, (tx) => dealQueryFields(tx, actor.workspaceId)));
  }

  /**
   * Visible deals matching a filter tree. The workspace, the viewer's scope and the archived rule are joined with AND
   * around the member's own conditions, which can therefore only narrow the answer (BR-ANL-003). `total` counts the
   * visible matches.
   */
  async query(actor: ActorContext, body: unknown) {
    const { compiled, rows, total, loaded, applied } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, compiled, matching, caller, applied } = await this.plan(tx, actor, body);
      const found = (await tx
        .select({ ...columns, position: compiled.position })
        .from(deals)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)
        .offset(compiled.offset)) as Array<DealRow & { position: Array<string | null> }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(deals).where(matching);
      return { compiled, rows: found, total: counted?.total ?? 0, loaded: await this.load(tx, caller, found.slice(0, query.limit)), applied };
    });
    return { data: await this.views(actor, loaded), nextCursor: compiled.nextCursor(rows), total, ...(applied ? { view: applied } : {}) };
  }

  /**
   * One page of visible deals matching a list query, as the chosen fields' raw values (Data transfer BR-DAT-011), with
   * the names of their pipelines and stages, and of their companies when the member may see them.
   */
  async exportPage(actor: ActorContext, body: Record<string, unknown>, keys: readonly string[], cursor: string | null): Promise<ExportPage> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, fields, compiled, matching, caller } = await this.plan(tx, actor, { ...body, limit: filterLimits.pageSize, ...(cursor ? { cursor } : {}) });
      const found = (await tx
        .select({ id: deals.id, stageId: deals.stageId, companyId: deals.companyId, position: compiled.position, ...exportSelection(fields, keys) })
        .from(deals)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)) as Array<Record<string, unknown> & { id: string; stageId: string; companyId: string | null; position: Array<string | null> }>;
      const page = found.slice(0, query.limit);
      const references = new Map<string, string>();
      if (keys.includes("stage") || keys.includes("pipeline")) {
        for (const stage of (await this.stagesById(tx, page.map((row) => row.stageId))).values()) {
          references.set(stage.id, stage.name);
          references.set(stage.pipelineId, stage.pipelineName);
        }
      }
      if (keys.includes("company")) {
        const named = await summaries(tx, caller, { companyIds: page.flatMap((row) => (row.companyId ? [row.companyId] : [])) });
        for (const company of named.companies.values()) if (!company.restricted && company.name !== undefined) references.set(company.id, company.name);
      }
      const counted = cursor ? undefined : (await tx.select({ total: sql<number>`count(*)::int` }).from(deals).where(matching))[0];
      return {
        rows: page.map((row) => exportValues(row, keys.length)),
        references,
        nextCursor: compiled.nextCursor(found),
        ...(counted ? { total: counted.total } : {}),
      };
    });
  }

  /** The list query's conditions: the member's filter or view inside the workspace, scope and archived rules (BR-ANL-003). */
  private async plan(tx: Transaction, actor: ActorContext, body: unknown) {
    const fields = await dealQueryFields(tx, actor.workspaceId);
    const asked = parseQuery(fields, body);
    // A saved view is checked again here, and joined with AND inside the scope below (BR-CFG-011).
    const resolved = asked.viewId ? await this.savedViews.resolve(tx, actor, "DEAL", asked.viewId, describeFields(fields)) : undefined;
    const query = resolved ? withView(asked, resolved) : asked;
    const caller = await this.caller(tx, actor);
    const scope = await recordScope(tx, caller, "deals.read");
    const { timezone } = await workspaceSettings(tx, actor.workspaceId);
    const named = await summaries(tx, caller, { companyIds: referencedIds(query, "company") });
    const visible = new Set([...named.companies.values()].flatMap((company) => (company.restricted ? [] : [company.id])));
    const compiled = compileQuery(fields, sql`${deals.id}`, query, {
      workspaceId: actor.workspaceId,
      timeZone: timezone,
      defaultSort: [{ field: "createdAt", direction: "desc" }],
      visible: { company: visible },
    });
    const matching = and(
      eq(deals.workspaceId, actor.workspaceId),
      inScope(scope),
      query.archived === "false" ? isNull(deals.archivedAt) : query.archived === "true" ? isNotNull(deals.archivedAt) : undefined,
      query.q ? textSearch(query.q) : undefined,
      compiled.where,
    );
    return { query, fields, compiled, matching, caller, applied: resolved?.applied };
  }

  /**
   * At most `limit` visible active deals matching the text: those where it starts a field first, then the most
   * recently updated. No count, so a member never learns that there are others.
   */
  async search(actor: ActorContext, text: string, limit: number): Promise<SearchHit[]> {
    const match = textMatch(text, searched);
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "deals.read");
      return tx
        .select({ id: deals.id, title: deals.title, detail: pipelineStages.name })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(and(eq(deals.workspaceId, actor.workspaceId), inScope(scope), isNull(deals.archivedAt), match.contains))
        .orderBy(desc(match.starts), desc(deals.updatedAt), asc(deals.id))
        .limit(limit);
    });
    return rows;
  }

  async get(actor: Caller, dealId: string) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = isDelegated(actor) ? actor : await this.caller(tx, actor);
      return this.load(tx, caller, [await this.findVisible(tx, caller, dealId)]);
    });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /** Creation rules: BR-SAL-014 to BR-SAL-017, BR-SAL-021, BR-SAL-024, BR-SAL-027. */
  async create(actor: ActorContext, input: CreateDealInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "deals.create")) throw forbidden();
      const created = await createDealIn(tx, caller, { ...input, enforceCustomRequired: true }, () =>
        this.chooseOwner(tx, caller, input.ownerMembershipId === undefined ? caller.membershipId : input.ownerMembershipId, false),
      );
      return this.load(tx, caller, [created]);
    });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /**
   * `updateDeal` for an automation rule, in its unit of work: the deal's tags and the workspace's own fields, under the
   * same rules. Nothing else of a deal is a rule's to change (BR-AUT-009). Returns whether anything changed.
   */
  async annotateFor(tx: Transaction, principal: DelegatedPrincipal, dealId: string, input: Pick<UpdateDealInput, "expectedVersion" | "tagIds" | "customFields">): Promise<boolean> {
    const current = await this.lockDeal(tx, principal, dealId, input.expectedVersion);
    const { set, changes } = await annotations(tx, principal.workspaceId, current, input);
    if (Object.keys(changes).length === 0) return false;
    await tx.update(deals).set({ ...set, version: current.version + 1, updatedAt: now }).where(eq(deals.id, current.id));
    await append(tx, auditActorOf(principal), { action: "deal.updated", entityType: "deal", entityId: current.id, changes });
    return true;
  }

  /** Edit and reassign; an amount change on an open deal appends AMOUNT_CHANGED (BR-SAL-024). */
  async update(actor: ActorContext, dealId: string, input: UpdateDealInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      // An amount change writes a history entry, so its stage is locked before the deal.
      const current = await this.lockDeal(tx, caller, dealId, input.expectedVersion, input.amount !== undefined);
      const next: Partial<Pick<DealRow, "title" | "amount" | "companyId" | "expectedCloseDate" | "ownerMembershipId">> = {};
      if (input.title !== undefined && input.title !== current.title) next.title = input.title;
      if (input.expectedCloseDate !== undefined && input.expectedCloseDate !== current.expectedCloseDate) {
        next.expectedCloseDate = input.expectedCloseDate;
      }
      if (input.amount !== undefined && storedAmount(input.amount) !== current.amount) {
        // BR-SAL-005: a closed deal's amount changes only after reopening.
        if (current.closedAt) throw apiError(409, "DEAL_CLOSED", "This deal is closed. Reopen it before changing its amount.");
        next.amount = storedAmount(input.amount);
      }
      if (input.companyId !== undefined && input.companyId !== current.companyId) {
        if (input.companyId) await assertAttachable(tx, caller, input.companyId, []);
        next.companyId = input.companyId;
      }
      if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== current.ownerMembershipId) {
        if (!can(caller, "deals.reassign")) throw forbidden("You can't reassign deals.");
        if (!(await recordScope(tx, caller, "deals.reassign")).allows(current.ownerMembershipId)) throw forbidden("You can't reassign deals.");
        next.ownerMembershipId = await this.chooseOwner(tx, caller, input.ownerMembershipId, current.ownerMembershipId === null);
      }
      const annotated = await annotations(tx, caller.workspaceId, current, input);
      const fields = Object.keys(next) as Array<keyof typeof next>;
      if (fields.length === 0 && Object.keys(annotated.changes).length === 0) return this.load(tx, caller, [current]);
      const [updated] = (await tx
        .update(deals)
        .set({ ...next, ...annotated.set, version: current.version + 1, updatedAt: now })
        .where(eq(deals.id, current.id))
        .returning(columns)) as DealRow[];
      if (!updated) throw notFound();
      if (next.amount !== undefined) {
        await record(tx, caller, updated, await this.stageOf(tx, updated.stageId), { kind: "AMOUNT_CHANGED", previousAmount: current.amount });
      }
      const changes: Record<string, unknown> = {};
      for (const field of fields) if (field !== "ownerMembershipId") changes[field] = { old: current[field], new: updated[field] };
      Object.assign(changes, annotated.changes);
      if (Object.keys(changes).length) {
        await append(tx, member(caller), { action: "deal.updated", entityType: "deal", entityId: current.id, changes });
      }
      if (next.ownerMembershipId !== undefined) {
        // BR-TEN-037: a share ends when the record changes owner.
        await recordShareEnded(tx, caller.workspaceId, "DEAL", [current.id]);
        await append(tx, member(caller), {
          action: "deal.reassigned",
          entityType: "deal",
          entityId: current.id,
          changes: { ownerMembershipId: { old: current.ownerMembershipId, new: updated.ownerMembershipId } },
        });
        await dealAssigned(tx, { dealId: current.id, from: current.ownerMembershipId, to: updated.ownerMembershipId, actorMembershipId: caller.membershipId });
      }
      return this.load(tx, caller, [updated]);
    });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /** BR-SAL-003, BR-SAL-017: add a contact, or change its primary flag or label. */
  async putContact(actor: ActorContext, dealId: string, contactId: string, input: PutDealContactInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockDeal(tx, caller, dealId, input.expectedVersion);
      const found = await assertVisible(tx, caller, { contactIds: [contactId] });
      const links = await this.linksOf(tx, [current.id]);
      const existing = links.find((link) => link.contactId === contactId);
      const label = input.relationshipLabel === undefined ? (existing?.relationshipLabel ?? null) : input.relationshipLabel;
      if (existing && existing.isPrimary === input.isPrimary && existing.relationshipLabel === label) return this.load(tx, caller, [current]);
      if (!existing) {
        const summary = found.contacts.get(contactId);
        if (summary && !summary.restricted && summary.archived) throw contactArchived();
        if (links.length >= dealContactLimit) throw invalidInput("contacts", `A deal can have at most ${dealContactLimit} contacts.`);
      }
      if (input.isPrimary) {
        await tx
          .update(dealContacts)
          .set({ isPrimary: false })
          .where(and(eq(dealContacts.dealId, current.id), eq(dealContacts.isPrimary, true), ne(dealContacts.contactId, contactId)));
      }
      if (existing) {
        await tx
          .update(dealContacts)
          .set({ isPrimary: input.isPrimary, relationshipLabel: label })
          .where(and(eq(dealContacts.dealId, current.id), eq(dealContacts.contactId, contactId)));
      } else {
        await tx.insert(dealContacts).values({
          workspaceId: caller.workspaceId,
          dealId: current.id,
          contactId,
          isPrimary: input.isPrimary,
          relationshipLabel: label,
        });
      }
      const updated = await this.bump(tx, current);
      await append(tx, member(caller), existing
        ? {
            action: "deal.updated",
            entityType: "deal",
            entityId: current.id,
            changes: {
              contactId,
              ...(existing.isPrimary !== input.isPrimary ? { isPrimary: { old: existing.isPrimary, new: input.isPrimary } } : {}),
              ...(existing.relationshipLabel !== label ? { relationshipLabel: { old: existing.relationshipLabel, new: label } } : {}),
            },
          }
        : { action: "deal.contact-added", entityType: "deal", entityId: current.id, changes: { contactId, isPrimary: input.isPrimary, relationshipLabel: label } });
      return this.load(tx, caller, [updated]);
    });
    return { data: (await this.views(actor, loaded))[0] };
  }

  async removeContact(actor: ActorContext, dealId: string, contactId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockDeal(tx, caller, dealId, expectedVersion);
      await assertVisible(tx, caller, { contactIds: [contactId] });
      const removed = await tx
        .delete(dealContacts)
        .where(and(eq(dealContacts.dealId, current.id), eq(dealContacts.contactId, contactId)))
        .returning({ contactId: dealContacts.contactId });
      if (removed.length === 0) throw notFound();
      await this.bump(tx, current);
      await append(tx, member(caller), { action: "deal.contact-removed", entityType: "deal", entityId: current.id, changes: { contactId } });
    });
  }

  /**
   * An Open target moves the deal and appends STAGE_CHANGED; a Won or Lost target closes it, appends WON or LOST with
   * the closing amount (and reason), and a Won close writes `EVT-sales.deal-won.v1` to the outbox. Deal, history, audit
   * and outbox commit together or not at all. In an Open target the deal goes between the named neighbours or last;
   * named neighbours in its own stage reorder it instead (no history, BR-SAL-018). Retried on a deadlock.
   */
  async move(actor: ActorContext, dealId: string, input: MoveDealInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const { current, target } = await this.lockForStageChange(tx, caller, dealId, input.targetStageId, input.expectedVersion);
      // BR-SAL-005: a closed deal changes stage only by reopening.
      if (current.closedAt) throw apiError(409, "DEAL_CLOSED", "This deal is closed. Reopen it before moving it.");
      if (!target) throw stageNotInPipeline();
      const neighbours = { afterDealId: input.afterDealId, beforeDealId: input.beforeDealId };
      const placed = neighbours.afterDealId !== undefined || neighbours.beforeDealId !== undefined;
      if (target.category === "OPEN") {
        if (input.closingAmount !== undefined) throw invalidInput("closingAmount", "A closing amount is only given when closing a deal.");
        if (input.lostReason !== undefined) throw invalidInput("lostReason", "A reason is only given when closing a deal as lost.");
        if (target.id === current.stageId) {
          if (!placed) return this.load(tx, caller, [current]);
          return this.load(tx, caller, [await this.reposition(tx, caller, current, neighbours)]);
        }
      } else if (placed) {
        throw invalidInput("afterDealId", "Closed deals have no place in a column. Leave out the neighbours.");
      }
      if (target.archivedAt || target.pipelineArchivedAt) throw stageArchived();
      if (target.category === "OPEN") {
        const sortOrder = placed ? await positionIn(tx, caller, target.id, current.id, neighbours) : undefined;
        const moved = await this.placeIn(tx, caller, current, target, {}, sortOrder);
        await record(tx, caller, moved, target, { kind: "STAGE_CHANGED", fromStageId: current.stageId });
        await append(tx, member(caller), {
          action: "deal.moved",
          entityType: "deal",
          entityId: current.id,
          changes: { stageId: { old: current.stageId, new: target.id } },
        });
        await dealStageChanged(tx, stagePayload(current, target), false, eventActorOf(caller));
        return this.load(tx, caller, [moved]);
      }
      // A close (BR-SAL-016): the closing amount defaults to the current amount; Lost needs a reason, Won takes none.
      if (target.category === "WON" && input.lostReason !== undefined) {
        throw invalidInput("lostReason", "A reason is only given when closing a deal as lost.");
      }
      if (target.category === "LOST" && input.lostReason === undefined) {
        throw apiError(400, "LOST_REASON_REQUIRED", "Say why this deal was lost.", { lostReason: "Enter a reason of up to 500 characters." });
      }
      const closingAmount = input.closingAmount === undefined ? current.amount : storedAmount(input.closingAmount);
      const lostReason = target.category === "LOST" ? (input.lostReason ?? null) : null;
      const closed = await this.placeIn(tx, caller, current, target, { closedAt: now, closingAmount, lostReason });
      const kind = target.category === "WON" ? "WON" : "LOST";
      const sequence = await record(tx, caller, closed, target, { kind, fromStageId: current.stageId, closingAmount, lostReason });
      await append(tx, member(caller), {
        action: kind === "WON" ? "deal.won" : "deal.lost",
        entityType: "deal",
        entityId: current.id,
        changes: {
          stageId: { old: current.stageId, new: target.id },
          closingAmount: { old: null, new: closingAmount },
          // BR-AUD-003: the loss reason is free text, recorded as changed without its value.
          ...(kind === "LOST" ? { lostReason: { changed: true } } : {}),
        },
      });
      await dealStageChanged(tx, stagePayload(current, target), kind === "LOST", eventActorOf(caller));
      // Every close as Won, including a re-win after a reopen; the consumer deduplicates.
      if (kind === "WON") {
        await outbox.add(tx, {
          type: dealWonEvent.type,
          version: dealWonEvent.version,
          payload: { dealId: current.id, stageHistorySequence: sequence },
          actorMembershipId: caller.membershipId,
        });
      }
      return this.load(tx, caller, [closed]);
    }, { retrySafe: true });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /**
   * BR-SAL-005: a closed deal returns to an active Open stage of its pipeline. The close fields are cleared and
   * REOPENED is appended; earlier history entries keep their snapshots.
   */
  async reopen(actor: ActorContext, dealId: string, input: ReopenDealInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const { current, target } = await this.lockForStageChange(tx, caller, dealId, input.targetStageId, input.expectedVersion);
      if (!current.closedAt) throw apiError(409, "DEAL_NOT_CLOSED", "This deal is already open.");
      if (!target) throw stageNotInPipeline();
      if (target.archivedAt || target.pipelineArchivedAt) throw stageArchived();
      if (target.category !== "OPEN") {
        throw apiError(400, "STAGE_NOT_OPEN", "Reopen the deal into an Open stage.", { targetStageId: "Choose an Open stage." });
      }
      const reopened = await this.placeIn(tx, caller, current, target, { closedAt: null, closingAmount: null, lostReason: null });
      await record(tx, caller, reopened, target, { kind: "REOPENED", fromStageId: current.stageId });
      await append(tx, member(caller), {
        action: "deal.reopened",
        entityType: "deal",
        entityId: current.id,
        changes: {
          stageId: { old: current.stageId, new: target.id },
          closingAmount: { old: current.closingAmount, new: null },
          ...(current.lostReason !== null ? { lostReason: { changed: true } } : {}),
        },
      });
      await dealStageChanged(tx, stagePayload(current, target), false, eventActorOf(caller));
      return this.load(tx, caller, [reopened]);
    }, { retrySafe: true });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /**
   * BR-SAL-018, BR-SAL-019: moves an open deal within its stage, between the named neighbours. Lock order: pipeline
   * (shared) → the deal's stage → the deal; every placement in a stage takes that stage's lock, so positions stay
   * distinct and a rebalance never races another placement. No history or audit entry.
   */
  async reorder(actor: ActorContext, dealId: string, input: ReorderDealInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const seen = await this.findVisible(tx, caller, dealId);
      await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, seen.pipelineId)).for("share");
      await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, seen.stageId)).for("update");
      const current = await this.findVisible(tx, caller, dealId, true);
      if (current.version !== input.expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "DEAL_ARCHIVED", "This deal is archived. Restore it first.");
      if (current.closedAt) throw apiError(409, "DEAL_CLOSED", "This deal is closed. Closed deals have no place in a column.");
      // The stage locked above is the one the deal is in, unless it moved between the two reads: then the caller's
      // version is newer than what we saw, and the request is retried by the client with fresh data.
      if (current.stageId !== seen.stageId) throw versionConflict();
      return this.load(tx, caller, [await this.reposition(tx, caller, current, input)]);
    }, { retrySafe: true });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /**
   * One column per active Open stage in board order and one Won and one Lost column grouping every stage of that
   * category, archived ones included (BR-SAL-028); closed columns hold deals closed in the last 30 days. Only visible,
   * non-archived deals; count and total cover every visible deal of a column.
   */
  async board(actor: ActorContext, pipelineId: string, query: BoardQuery) {
    const limit = query.limit ?? boardPage.default;
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const scope = await recordScope(tx, caller, "deals.read");
      const [pipeline] = await tx
        .select({ id: pipelines.id })
        .from(pipelines)
        .where(and(eq(pipelines.workspaceId, caller.workspaceId), eq(pipelines.id, pipelineId)));
      if (!pipeline) throw notFound();
      const stages = await tx
        .select({ id: pipelineStages.id, name: pipelineStages.name, category: pipelineStages.category, archivedAt: pipelineStages.archivedAt })
        .from(pipelineStages)
        .where(eq(pipelineStages.pipelineId, pipeline.id))
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.id));
      const stageView = new Map(stages.map((st) => [st.id, { id: st.id, name: st.name, archived: st.archivedAt !== null }]));
      // Columns in board order; a closed column sits where the first active stage of its category does.
      const columns: BoardColumnSpec[] = [];
      for (const st of stages) {
        if (st.archivedAt) continue;
        if (st.category === "OPEN") columns.push({ key: st.id, category: "OPEN", stageIds: [st.id] });
        else if (!columns.some((c) => c.key === st.category)) {
          columns.push({ key: st.category, category: st.category, stageIds: stages.filter((x) => x.category === st.category).map((x) => x.id) });
        }
      }
      const wanted = query.stageId
        ? columns.filter((c) => c.category === "OPEN" && c.key === query.stageId)
        : query.state
          ? columns.filter((c) => c.key === query.state?.toUpperCase())
          : columns;
      if (query.stageId && wanted.length === 0) {
        throw apiError(400, "STAGE_NOT_IN_PIPELINE", "Choose an active Open stage of this pipeline.", { stageId: "Choose an active Open stage of this pipeline." });
      }
      // Nothing is visible for a filter outside the caller's scope: unassigned deals are for Owners and Admins only.
      const hidden = query.owner === "unassigned" && !scope.all;
      const visible = and(
        eq(deals.workspaceId, caller.workspaceId),
        eq(deals.pipelineId, pipeline.id),
        isNull(deals.archivedAt),
        inScope(scope),
        query.owner === "unassigned" ? isNull(deals.ownerMembershipId) : query.owner ? eq(deals.ownerMembershipId, query.owner) : undefined,
      );
      const recent = sql`${deals.closedAt} >= statement_timestamp() - interval '30 days'`;
      const out = [];
      for (const column of wanted) {
        const open = column.category === "OPEN";
        const inColumn = open
          ? and(visible, eq(deals.stageId, column.key), isNull(deals.closedAt))
          : and(visible, inArray(deals.stageId, column.stageIds), isNotNull(deals.closedAt), recent);
        const filter = fingerprint({ pipelineId: pipeline.id, column: column.key, owner: query.owner });
        const position = query.cursor
          ? decodeCursor(query.cursor, caller.workspaceId, filter, open ? (v) => /^-?[0-9]{1,19}$/.test(v) : isInstant)
          : undefined;
        if (hidden) {
          out.push({ key: column.key, category: column.category, stageId: open ? column.key : null, count: 0, total: "0.00", deals: [], nextCursor: null, rows: [] as BoardRow[] });
          continue;
        }
        const after = position
          ? open
            ? sql`(${deals.sortOrder}, ${deals.id}) > (${position.value}::bigint, ${position.id}::uuid)`
            : sql`(${deals.closedAt}, ${deals.id}) < (${position.value}::timestamptz, ${position.id}::uuid)`
          : undefined;
        const rows = (await tx
          .select({
            id: deals.id,
            title: deals.title,
            amount: deals.amount,
            closingAmount: deals.closingAmount,
            stageId: deals.stageId,
            ownerMembershipId: deals.ownerMembershipId,
            expectedCloseDate: deals.expectedCloseDate,
            closedAt: deals.closedAt,
            version: deals.version,
            position: open
              ? sql<string>`${deals.sortOrder}::text`
              : sql<string>`to_char(${deals.closedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          })
          .from(deals)
          .where(and(inColumn, after))
          .orderBy(...(open ? [asc(deals.sortOrder), asc(deals.id)] : [desc(deals.closedAt), desc(deals.id)]))
          .limit(limit + 1)) as BoardRow[];
        const [totals] = await tx
          .select({
            count: sql<number>`count(*)::int`,
            total: open
              ? sql<string>`coalesce(sum(${deals.amount}), 0)::numeric(30, 2)::text`
              : sql<string>`coalesce(sum(${deals.closingAmount}), 0)::numeric(30, 2)::text`,
          })
          .from(deals)
          .where(inColumn);
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        out.push({
          key: column.key,
          category: column.category,
          stageId: open ? column.key : null,
          count: totals?.count ?? 0,
          total: totals?.total ?? "0.00",
          deals: [],
          nextCursor: rows.length > limit && last ? encodeCursor(caller.workspaceId, filter, { value: last.position, id: last.id }) : null,
          rows: page,
        });
      }
      return { pipelineId: pipeline.id, columns: out, stageView };
    });
    const owners = await this.members.describeMembers(
      actor,
      result.columns.flatMap((c) => c.rows.flatMap((r) => (r.ownerMembershipId ? [r.ownerMembershipId] : []))),
    );
    return {
      data: {
        pipelineId: result.pipelineId,
        columns: result.columns.map(({ rows, ...column }) => ({
          ...column,
          deals: rows.map((r) => ({
            id: r.id,
            title: r.title,
            amount: r.amount,
            closingAmount: r.closingAmount,
            stage: result.stageView.get(r.stageId) ?? { id: r.stageId, name: "", archived: true },
            ownerMembershipId: r.ownerMembershipId,
            ownerName: r.ownerMembershipId ? (owners.get(r.ownerMembershipId)?.name ?? "Unknown member") : null,
            expectedCloseDate: r.expectedCloseDate,
            closedAt: r.closedAt?.toISOString() ?? null,
            version: r.version,
          })),
        })),
      },
    };
  }

  /** BR-SAL-020: archive never deletes; the deal leaves the board, default lists and reports. */
  /**
   * Sets the amount of an open deal in the caller's unit of work, whatever its version, under the rules of `updateDeal`:
   * 403 when the caller may not edit it, 409 DEAL_CLOSED or DEAL_ARCHIVED. Locks the deal, so call it before locking
   * anything that belongs to the deal.
   */
  async setAmount(tx: Transaction, caller: ActorContext, dealId: string, amount: string): Promise<void> {
    const seen = await this.findVisible(tx, caller, dealId);
    await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, seen.pipelineId)).for("share");
    await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, seen.stageId)).for("key share");
    const current = await this.findVisible(tx, caller, dealId, true);
    // Moved between the two reads: the lock is on another stage.
    if (current.stageId !== seen.stageId) throw versionConflict();
    if (current.archivedAt) throw dealArchived();
    if (storedAmount(amount) === current.amount) return;
    if (current.closedAt) throw apiError(409, "DEAL_CLOSED", "This deal is closed. Reopen it before changing its amount.");
    const [updated] = (await tx
      .update(deals)
      .set({ amount: storedAmount(amount), version: current.version + 1, updatedAt: now })
      .where(eq(deals.id, current.id))
      .returning(columns)) as DealRow[];
    if (!updated) throw notFound();
    await record(tx, caller, updated, await this.stageOf(tx, updated.stageId), { kind: "AMOUNT_CHANGED", previousAmount: current.amount });
    await append(tx, member(caller), { action: "deal.updated", entityType: "deal", entityId: current.id, changes: { amount: { old: current.amount, new: updated.amount } } });
  }

  async archive(actor: ActorContext, dealId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "deals.archive")) throw forbidden();
      const current = await this.lockDeal(tx, caller, dealId, expectedVersion, false, "deals.archive");
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This deal is already archived.");
      await tx.update(deals).set({ archivedAt: now, version: current.version + 1, updatedAt: now }).where(eq(deals.id, current.id));
      await recordShareEnded(tx, caller.workspaceId, "DEAL", [current.id]);
      await append(tx, member(caller), { action: "deal.archived", entityType: "deal", entityId: current.id, changes: { archived: { old: false, new: true } } });
    });
  }

  async restore(actor: ActorContext, dealId: string, expectedVersion: number) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "deals.archive")) throw forbidden();
      // The deal's stage is locked too (pipeline → stage → deal), so an open deal returns at the end of its column
      // without sharing a position with a deal placed meanwhile (BR-SAL-019).
      const seen = await this.findVisible(tx, caller, dealId);
      await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, seen.pipelineId)).for("share");
      const [stage] = await tx
        .select({ id: pipelineStages.id, pipelineId: pipelineStages.pipelineId })
        .from(pipelineStages)
        .where(eq(pipelineStages.id, seen.stageId))
        .for("update");
      const current = await this.findVisible(tx, caller, dealId, true, "deals.archive");
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.stageId !== seen.stageId) throw versionConflict();
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This deal is not archived.");
      const sortOrder = !current.closedAt && stage ? { sortOrder: await nextSortOrder(tx, stage, caller.workspaceId) } : {};
      const [restored] = (await tx
        .update(deals)
        .set({ archivedAt: null, ...sortOrder, version: current.version + 1, updatedAt: now })
        .where(eq(deals.id, current.id))
        .returning(columns)) as DealRow[];
      if (!restored) throw notFound();
      await append(tx, member(caller), { action: "deal.restored", entityType: "deal", entityId: current.id, changes: { archived: { old: true, new: false } } });
      return this.load(tx, caller, [restored]);
    });
    return { data: (await this.views(actor, loaded))[0] };
  }

  /** BR-SAL-024: the visible deal's entries in sequence order, with the stage as it is named now and marked if archived. */
  async history(actor: ActorContext, dealId: string, query: { cursor?: number | undefined; limit?: number | undefined }) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const deal = await this.findVisible(tx, caller, dealId);
      const entries = await tx
        .select({
          sequence: dealHistory.sequence,
          kind: dealHistory.kind,
          fromStageId: dealHistory.fromStageId,
          toStageId: dealHistory.toStageId,
          toCategory: dealHistory.toCategory,
          toProbability: dealHistory.toProbability,
          amount: dealHistory.amount,
          previousAmount: dealHistory.previousAmount,
          closingAmount: dealHistory.closingAmount,
          lostReason: dealHistory.lostReason,
          changedBy: dealHistory.changedByMembershipId,
          changedAt: dealHistory.changedAt,
        })
        .from(dealHistory)
        .where(and(eq(dealHistory.dealId, deal.id), query.cursor ? gt(dealHistory.sequence, query.cursor) : undefined))
        .orderBy(asc(dealHistory.sequence))
        .limit(limit + 1);
      const stageIds = [...new Set(entries.flatMap((e) => (e.fromStageId ? [e.fromStageId, e.toStageId] : [e.toStageId])))];
      const stages = stageIds.length
        ? await tx
            .select({ id: pipelineStages.id, name: pipelineStages.name, archivedAt: pipelineStages.archivedAt })
            .from(pipelineStages)
            .where(inArray(pipelineStages.id, stageIds))
        : [];
      return { entries, stages: new Map(stages.map((s) => [s.id, { id: s.id, name: s.name, archived: s.archivedAt !== null }])) };
    });
    const page = rows.entries.slice(0, limit);
    const people = await this.members.describeMembers(actor, page.flatMap((e) => (e.changedBy ? [e.changedBy] : [])));
    const stage = (id: string) => rows.stages.get(id) ?? { id, name: "", archived: true };
    return {
      data: page.map((e) => ({
        sequence: e.sequence,
        kind: e.kind,
        fromStage: e.fromStageId ? stage(e.fromStageId) : null,
        toStage: stage(e.toStageId),
        toCategory: e.toCategory,
        toProbability: e.toProbability,
        amount: e.amount,
        previousAmount: e.previousAmount,
        closingAmount: e.closingAmount,
        lostReason: e.lostReason,
        changedBy: e.changedBy ? { membershipId: e.changedBy, name: people.get(e.changedBy)?.name ?? null } : null,
        changedAt: e.changedAt.toISOString(),
      })),
      nextCursor: rows.entries.length > limit && page.length ? String(page[page.length - 1]?.sequence) : null,
    };
  }

  /** Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const current = await resolveActor(tx, actor);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** A deal `permission` reaches for the caller (by default: read, or update when locking), or 404. */
  private async findVisible(tx: Transaction, caller: Caller, dealId: string, lock = false, permission: Permission = lock ? "deals.update" : "deals.read") {
    const scope = await principalScope(tx, caller, permission);
    const query = tx
      .select(columns)
      .from(deals)
      .where(and(eq(deals.workspaceId, caller.workspaceId), eq(deals.id, dealId), inScope(scope)));
    const [row] = (await (lock ? query.for("update") : query)) as DealRow[];
    if (!row) {
      // BR-TEN-037: a deal the caller can open (a share, say) but this permission does not reach is refused, not hidden.
      if (permission === "deals.read") throw notFound();
      await this.findVisible(tx, caller, dealId);
      throw forbidden();
    }
    return row;
  }

  /**
   * Lock order: the deal's pipeline, shared, so pipeline and stage configuration (which takes it exclusively)
   * never interleaves with a deal change; then, with `lockStage`, the deal's stage, key-shared; then the deal; then the
   * version check (409 when stale). A change that writes a history entry needs `lockStage`: the entry's foreign key
   * takes that key-share lock anyway, and taken after the deal's lock it deadlocks with a reorder that holds the stage
   * and waits for this deal. If the deal moves between the two reads, its version changed and the check fails.
   */
  private async lockDeal(tx: Transaction, caller: Caller, dealId: string, expectedVersion: number, lockStage = false, permission: Permission = "deals.update") {
    const seen = await this.findVisible(tx, caller, dealId);
    await tx.select({ id: pipelines.id }).from(pipelines).where(eq(pipelines.id, seen.pipelineId)).for("share");
    if (lockStage) await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, seen.stageId)).for("key share");
    const current = await this.findVisible(tx, caller, dealId, true, permission);
    if (current.version !== expectedVersion) throw versionConflict();
    return current;
  }

  /**
   * Lock order for a stage change: the deal's pipeline (shared), then its stages in ID order: the target stage when it
   * belongs to that pipeline, exclusively (so placing the deal last cannot race another placement), and the deal's
   * current stage, key-shared; then the deal and its version. The history entry's foreign key to the current stage
   * takes that key-share lock anyway: taken late, after the deal's lock, it deadlocks with a reorder that holds the
   * current stage and waits for this deal. An archived deal is refused before anything else about the change. `target`
   * is undefined when the stage is not in the deal's pipeline (including another workspace's stage, which RLS hides);
   * callers report that after their own state checks.
   */
  private async lockForStageChange(tx: Transaction, caller: ActorContext, dealId: string, targetStageId: string, expectedVersion: number) {
    const seen = await this.findVisible(tx, caller, dealId);
    const [pipeline] = await tx
      .select({ id: pipelines.id, name: pipelines.name, archivedAt: pipelines.archivedAt })
      .from(pipelines)
      .where(eq(pipelines.id, seen.pipelineId))
      .for("share");
    if (!pipeline) throw notFound();
    let stage: Omit<StageRef, "pipelineName" | "pipelineArchivedAt"> | undefined;
    // Lower-case UUID strings sort as PostgreSQL orders the UUIDs, the order pipeline configuration locks stages in.
    const targetId = targetStageId.toLowerCase();
    for (const stageId of [...new Set([seen.stageId, targetId])].sort()) {
      if (stageId !== targetId) {
        await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, stageId)).for("key share");
        continue;
      }
      [stage] = await tx
        .select({
          id: pipelineStages.id,
          pipelineId: pipelineStages.pipelineId,
          name: pipelineStages.name,
          category: pipelineStages.category,
          probability: pipelineStages.probability,
          archivedAt: pipelineStages.archivedAt,
        })
        .from(pipelineStages)
        .where(and(eq(pipelineStages.workspaceId, caller.workspaceId), eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.id, targetId)))
        .for("update");
    }
    const current = await this.findVisible(tx, caller, dealId, true);
    if (current.version !== expectedVersion) throw versionConflict();
    if (current.archivedAt) throw apiError(409, "DEAL_ARCHIVED", "This deal is archived. Restore it first.");
    const target: StageRef | undefined = stage ? { ...stage, pipelineName: pipeline.name, pipelineArchivedAt: pipeline.archivedAt } : undefined;
    return { current, target };
  }

  /** Gives the locked open deal a new place in its own (locked) stage and its next version; no history (BR-SAL-018). */
  private async reposition(tx: Transaction, caller: ActorContext, current: DealRow, neighbours: Neighbours) {
    const sortOrder = await positionIn(tx, caller, current.stageId, current.id, neighbours);
    const [updated] = (await tx
      .update(deals)
      .set({ sortOrder, version: current.version + 1, updatedAt: now })
      .where(eq(deals.id, current.id))
      .returning(columns)) as DealRow[];
    if (!updated) throw notFound();
    return updated;
  }

  /** Puts the locked deal last among the open deals of `target`, with any close-field changes, at its next version. */
  private async placeIn(
    tx: Transaction,
    caller: ActorContext,
    current: DealRow,
    target: StageRef,
    close: { closedAt?: SQL | null; closingAmount?: string | null; lostReason?: string | null },
    sortOrder?: number,
  ) {
    const [updated] = (await tx
      .update(deals)
      .set({
        ...close,
        stageId: target.id,
        sortOrder: sortOrder ?? (await nextSortOrder(tx, target, caller.workspaceId)),
        version: current.version + 1,
        updatedAt: now,
      })
      .where(eq(deals.id, current.id))
      .returning(columns)) as DealRow[];
    if (!updated) throw notFound();
    return updated;
  }

  private async stageOf(tx: Transaction, stageId: string): Promise<StageRef> {
    const stages = await this.stagesById(tx, [stageId]);
    const stage = stages.get(stageId);
    if (!stage) throw new Error("A deal's stage is missing.");
    return stage;
  }

  private async stagesById(tx: Transaction, ids: string[]) {
    if (ids.length === 0) return new Map<string, StageRef>();
    const rows = await tx
      .select({
        id: pipelineStages.id,
        pipelineId: pipelineStages.pipelineId,
        name: pipelineStages.name,
        category: pipelineStages.category,
        probability: pipelineStages.probability,
        archivedAt: pipelineStages.archivedAt,
        pipelineName: pipelines.name,
        pipelineArchivedAt: pipelines.archivedAt,
      })
      .from(pipelineStages)
      .innerJoin(pipelines, eq(pipelines.id, pipelineStages.pipelineId))
      .where(inArray(pipelineStages.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row as StageRef]));
  }

  private async linksOf(tx: Transaction, dealIds: string[]): Promise<ContactLink[]> {
    if (dealIds.length === 0) return [];
    return tx
      .select({
        dealId: dealContacts.dealId,
        contactId: dealContacts.contactId,
        isPrimary: dealContacts.isPrimary,
        relationshipLabel: dealContacts.relationshipLabel,
      })
      .from(dealContacts)
      .where(inArray(dealContacts.dealId, dealIds))
      .orderBy(desc(dealContacts.isPrimary), asc(dealContacts.createdAt), asc(dealContacts.contactId));
  }

  /** Every deal change moves the deal to its next version. */
  private async bump(tx: Transaction, current: DealRow) {
    const [updated] = (await tx
      .update(deals)
      .set({ version: current.version + 1, updatedAt: now })
      .where(eq(deals.id, current.id))
      .returning(columns)) as DealRow[];
    if (!updated) throw notFound();
    return updated;
  }

  /**
   * BR-SAL-021 (follows BR-CUS-015): `null` unassigns (Owner and Admin only); nobody assigns an unassigned deal to
   * themselves; others are chosen from the members `deals.reassign` reaches (a Rep only themselves, a Manager members
   * in scope; 403 otherwise); every chosen member must be active (400).
   */
  private async chooseOwner(tx: Transaction, caller: ActorContext, owner: string | null, wasUnassigned: boolean) {
    const people = await memberScope(tx, caller, "deals.reassign");
    if (owner === null) {
      if (!people.all) throw forbidden("Only Owners and Admins can leave a deal unassigned.");
      return null;
    }
    if (owner === caller.membershipId) {
      if (wasUnassigned) throw forbidden("You can't assign an unassigned deal to yourself. Ask another Owner or Admin.");
      return owner;
    }
    if (people.none || people.onlySelf) throw forbidden("You can only create deals that you own.");
    await assertActiveMember(tx, caller, owner, { within: people });
    return owner;
  }

  /** Stages, contact links and customer summaries for these deals, read under the caller's unit of work. */
  private async load(tx: Transaction, caller: Caller, rows: DealRow[]): Promise<Loaded> {
    const links = await this.linksOf(tx, rows.map((row) => row.id));
    return {
      rows,
      stages: await this.stagesById(tx, rows.map((row) => row.stageId)),
      links,
      customers: await summaries(tx, caller, {
        companyIds: rows.flatMap((row) => (row.companyId ? [row.companyId] : [])),
        contactIds: links.map((link) => link.contactId),
      }),
    };
  }

  private async views(actor: Caller, loaded: Loaded): Promise<DealView[]> {
    const fieldSet = loaded.rows.length ? await this.database.run({ workspaceId: actor.workspaceId }, (tx) => customFieldSet(tx, actor.workspaceId, "DEAL")) : null;
    // Members are not shown to an integration.
    const owners = isDelegated(actor) ? undefined : await this.members.describeMembers(actor, loaded.rows.flatMap((row) => (row.ownerMembershipId ? [row.ownerMembershipId] : [])));
    const shown = (summary: CustomerSummary | undefined, id: string) =>
      summary && !summary.restricted
        ? { name: summary.name, restricted: false, archived: summary.archived }
        : { name: null, restricted: true, archived: false, id };
    return loaded.rows.map((row) => {
      const stage = loaded.stages.get(row.stageId);
      if (!stage) throw new Error("A deal's stage is missing.");
      return {
        id: row.id,
        title: row.title,
        amount: row.amount,
        closingAmount: row.closingAmount,
        pipeline: { id: stage.pipelineId, name: stage.pipelineName, archived: stage.pipelineArchivedAt !== null },
        stage: { id: stage.id, name: stage.name, category: stage.category, probability: stage.probability, archived: stage.archivedAt !== null },
        company: row.companyId
          ? (() => {
              const { name, restricted, archived } = shown(loaded.customers.companies.get(row.companyId), row.companyId);
              return { id: row.companyId, name, restricted, archived };
            })()
          : null,
        contacts: loaded.links
          .filter((link) => link.dealId === row.id)
          .map((link) => {
            const { name, restricted, archived } = shown(loaded.customers.contacts.get(link.contactId), link.contactId);
            return { contactId: link.contactId, name, restricted, archived, isPrimary: link.isPrimary, relationshipLabel: link.relationshipLabel };
          }),
        ownerMembershipId: row.ownerMembershipId,
        ownerName: owners && row.ownerMembershipId ? (owners.get(row.ownerMembershipId)?.name ?? "Unknown member") : null,
        expectedCloseDate: row.expectedCloseDate,
        customFields: fieldSet ? readCustomValues(fieldSet, row.customValues) : {},
      tagIds: row.tagIds,
        closedAt: row.closedAt?.toISOString() ?? null,
        lostReason: row.lostReason,
        archivedAt: row.archivedAt?.toISOString() ?? null,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
}

const stagePayload = (deal: DealRow, target: StageRef) => ({ dealId: deal.id, pipelineId: deal.pipelineId, fromStageId: deal.stageId, toStageId: target.id });

const stageNotInPipeline = () =>
  apiError(400, "STAGE_NOT_IN_PIPELINE", "Choose a stage of this deal's pipeline.", { targetStageId: "Choose a stage of this deal's pipeline." });
const stageArchived = () =>
  apiError(400, "STAGE_ARCHIVED", "This stage or its pipeline is archived. Choose an active stage.", { targetStageId: "Choose an active stage." });

interface Neighbours {
  afterDealId?: string | undefined;
  beforeDealId?: string | undefined;
}
interface BoardColumnSpec {
  key: string;
  category: StageCategory;
  stageIds: string[];
}
interface BoardRow {
  id: string;
  title: string;
  amount: string;
  closingAmount: string | null;
  stageId: string;
  ownerMembershipId: string | null;
  expectedCloseDate: string | null;
  closedAt: Date | null;
  version: number;
  position: string;
}
const staleNeighbour = () =>
  apiError(409, "STALE_NEIGHBOUR", "The cards around this place changed. The board was refreshed; try again.");

/**
 * BR-SAL-019: the position for `dealId` in `stageId` between the named neighbours (the card above and the card below).
 * The caller holds the stage's lock. Each neighbour must be a visible, open, non-archived deal of the stage and not the
 * deal itself, and the one above must come first; otherwise 409 STALE_NEIGHBOUR. The midpoint of the gap is used; with
 * no gap left, the stage's open deals are renumbered 1024 apart in the same transaction.
 */
async function positionIn(tx: Transaction, caller: ActorContext, stageId: string, dealId: string, neighbours: Neighbours): Promise<number> {
  const named = [neighbours.afterDealId, neighbours.beforeDealId].filter((id): id is string => id !== undefined);
  if (named.includes(dealId)) throw invalidInput("afterDealId", "Name the cards around the new place, not the deal itself.");
  const scope = await recordScope(tx, caller, "deals.read");
  const found = named.length
    ? await tx
        .select({ id: deals.id, sortOrder: deals.sortOrder, stageId: deals.stageId, closedAt: deals.closedAt, archivedAt: deals.archivedAt })
        .from(deals)
        .where(and(eq(deals.workspaceId, caller.workspaceId), inArray(deals.id, named), inScope(scope)))
    : [];
  const neighbour = (id: string | undefined) => {
    if (id === undefined) return undefined;
    const row = found.find((r) => r.id === id);
    if (!row || row.stageId !== stageId || row.closedAt || row.archivedAt) throw staleNeighbour();
    return { id: row.id, sortOrder: Number(row.sortOrder) };
  };
  const above = neighbour(neighbours.afterDealId);
  const below = neighbour(neighbours.beforeDealId);
  const before = (a: { id: string; sortOrder: number }, b: { id: string; sortOrder: number }) =>
    a.sortOrder < b.sortOrder || (a.sortOrder === b.sortOrder && a.id < b.id);
  if (above && below && !before(above, below)) throw staleNeighbour();
  const others = and(
    eq(deals.workspaceId, caller.workspaceId),
    eq(deals.stageId, stageId),
    isNull(deals.closedAt),
    isNull(deals.archivedAt),
    ne(deals.id, dealId),
  );
  // With one neighbour, the other side is the next deal in the stage's full order (visible or not).
  let low = above?.sortOrder;
  let high = below?.sortOrder;
  if (above && !below) {
    const [next] = await tx
      .select({ sortOrder: deals.sortOrder })
      .from(deals)
      .where(and(others, sql`(${deals.sortOrder}, ${deals.id}) > (${above.sortOrder}, ${above.id}::uuid)`))
      .orderBy(asc(deals.sortOrder), asc(deals.id))
      .limit(1);
    high = next ? Number(next.sortOrder) : undefined;
  }
  if (below && !above) {
    const [previous] = await tx
      .select({ sortOrder: deals.sortOrder })
      .from(deals)
      .where(and(others, sql`(${deals.sortOrder}, ${deals.id}) < (${below.sortOrder}, ${below.id}::uuid)`))
      .orderBy(desc(deals.sortOrder), desc(deals.id))
      .limit(1);
    low = previous ? Number(previous.sortOrder) : 0;
  }
  if (high === undefined) return (low ?? 0) + SORT_GAP;
  const from = low ?? 0;
  if (high - from >= 2) return from + Math.floor((high - from) / 2);
  // No gap: renumber the stage's open deals with the moving deal in its new place (BR-SAL-019).
  const ordered = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(others)
    .orderBy(asc(deals.sortOrder), asc(deals.id));
  const ids = ordered.map((r) => r.id);
  const at = above ? ids.indexOf(above.id) + 1 : below ? ids.indexOf(below.id) : ids.length;
  ids.splice(at, 0, dealId);
  const renumbered = ids.filter((id) => id !== dealId).map((id) => ({ id, sortOrder: (ids.indexOf(id) + 1) * SORT_GAP }));
  if (renumbered.length) {
    // Each row is renumbered only if it is still an open deal of this stage when its lock is granted.
    await tx.execute(sql`
      update ${deals} set sort_order = v.sort_order
      from (values ${sql.join(renumbered.map((r) => sql`(${r.id}::uuid, ${r.sortOrder}::bigint)`), sql`, `)}) as v(id, sort_order)
      where ${deals.id} = v.id and ${deals.stageId} = ${stageId}::uuid and ${deals.closedAt} is null and ${deals.archivedAt} is null`);
  }
  return (at + 1) * SORT_GAP;
}

/** `EVT-sales.deal-won.v1`: payload `dealId` and `stageHistorySequence`, the WON entry's sequence. */
export const dealWonEvent = { type: "sales.deal-won", version: 1 } as const;

/**
 * BR-SAL-019: the next gapped position after the stage's last open, non-archived deal. Filtered like the `deals_board`
 * index (workspace, pipeline, stage, sort order), so the maximum is read from the index.
 */
async function nextSortOrder(tx: Transaction, stage: { id: string; pipelineId: string }, workspaceId: string): Promise<number> {
  const [{ next } = { next: SORT_GAP }] = await tx
    .select({ next: sql<number>`(coalesce(max(${deals.sortOrder}), 0) + ${SORT_GAP})::bigint` })
    .from(deals)
    .where(
      and(
        eq(deals.workspaceId, workspaceId),
        eq(deals.pipelineId, stage.pipelineId),
        eq(deals.stageId, stage.id),
        isNull(deals.archivedAt),
        isNull(deals.closedAt),
      ),
    );
  return Number(next);
}

const contactArchived = () =>
  apiError(409, "CONTACT_ARCHIVED", "A contact you chose is archived.", { contacts: "Choose active contacts." });

/** BR-SAL-002, BR-SAL-014, BR-SAL-027: an active Open stage of the active pipeline, locked to place the deal last. */
async function lockTargetStage(tx: Transaction, caller: ActorContext, pipelineId: string, stageId: string): Promise<StageRef> {
  const [pipeline] = await tx
    .select({ id: pipelines.id, name: pipelines.name, archivedAt: pipelines.archivedAt })
    .from(pipelines)
    .where(and(eq(pipelines.workspaceId, caller.workspaceId), eq(pipelines.id, pipelineId)))
    .for("share");
  if (!pipeline) throw notFound();
  const [stage] = await tx
    .select({
      id: pipelineStages.id,
      pipelineId: pipelineStages.pipelineId,
      name: pipelineStages.name,
      category: pipelineStages.category,
      probability: pipelineStages.probability,
      archivedAt: pipelineStages.archivedAt,
    })
    .from(pipelineStages)
    .where(and(eq(pipelineStages.workspaceId, caller.workspaceId), eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.id, stageId)))
    .for("update");
  if (!stage) throw apiError(400, "STAGE_NOT_IN_PIPELINE", "Choose a stage of this pipeline.", { stageId: "Choose a stage of this pipeline." });
  if (stage.archivedAt || pipeline.archivedAt) {
    throw apiError(400, "STAGE_ARCHIVED", "This stage or its pipeline is archived. Choose an active stage.", { stageId: "Choose an active stage." });
  }
  if (stage.category !== "OPEN") {
    throw apiError(400, "STAGE_NOT_OPEN", "Deals start in an Open stage. Close them afterwards.", { stageId: "Choose an Open stage." });
  }
  return { ...stage, pipelineName: pipeline.name, pipelineArchivedAt: pipeline.archivedAt };
}

/** The company and contacts must be visible (404) and active when attached (409). */
async function assertAttachable(tx: Transaction, caller: ActorContext, companyId: string | null, contactIds: string[]) {
  if (!companyId && contactIds.length === 0) return;
  const found = await assertVisible(tx, caller, { companyIds: companyId ? [companyId] : [], contactIds });
  const company = companyId ? found.companies.get(companyId) : undefined;
  if (company && !company.restricted && company.archived) {
    throw apiError(409, "COMPANY_ARCHIVED", "The company you chose is archived.", { companyId: "Choose an active company." });
  }
  for (const contact of found.contacts.values()) if (!contact.restricted && contact.archived) throw contactArchived();
}

/**
 * BR-SAL-024: one append-only entry with the next sequence and snapshots of the stage as it is now. The deal is locked
 * (or new), so sequences cannot race; a failed insert fails the whole change.
 */
async function record(
  tx: Transaction,
  caller: ActorContext,
  deal: DealRow,
  stage: StageRef,
  entry:
    | { kind: "CREATED" }
    | { kind: "AMOUNT_CHANGED"; previousAmount: string }
    | { kind: "STAGE_CHANGED" | "REOPENED"; fromStageId: string }
    | { kind: "WON" | "LOST"; fromStageId: string; closingAmount: string; lostReason: string | null },
): Promise<number> {
  const [{ sequence } = { sequence: 1 }] = await tx
    .select({ sequence: sql<number>`(coalesce(max(${dealHistory.sequence}), 0) + 1)::int` })
    .from(dealHistory)
    .where(eq(dealHistory.dealId, deal.id));
  await tx.insert(dealHistory).values({
    workspaceId: caller.workspaceId,
    dealId: deal.id,
    sequence,
    kind: entry.kind,
    pipelineId: deal.pipelineId,
    fromStageId: "fromStageId" in entry ? entry.fromStageId : null,
    toStageId: stage.id,
    toCategory: stage.category,
    toProbability: stage.probability,
    amount: deal.amount,
    previousAmount: entry.kind === "AMOUNT_CHANGED" ? entry.previousAmount : null,
    closingAmount: entry.kind === "WON" || entry.kind === "LOST" ? entry.closingAmount : null,
    lostReason: entry.kind === "LOST" ? entry.lostReason : null,
    changedByMembershipId: caller.membershipId,
    requestId: currentRequestId() ?? null,
    changedAt: now,
  });
  return sequence;
}

/** What a new deal needs; `createDeal` and `createDealForConversion` share it. */
export interface NewDeal {
  title: string;
  amount: string;
  pipelineId: string;
  stageId: string;
  companyId?: string | null | undefined;
  contacts?: Array<{ contactId: string; isPrimary: boolean; relationshipLabel?: string | null | undefined }> | undefined;
  expectedCloseDate?: string | null | undefined;
  customFields?: Record<string, unknown> | undefined;
  /** The new deal's tags (BR-CFG-009); conversion sets none. */
  tagIds?: string[] | undefined;
  /** A member's create supplies required custom values; a conversion cannot (BR-CFG-005). */
  enforceCustomRequired?: boolean | undefined;
}

/**
 * Creates a deal inside the caller's unit of work: locks the pipeline (shared) and an active Open stage of it
 * (BR-SAL-014, BR-SAL-027), then asks `resolveOwner` for the owner (lock order, Sales Pipeline and stage before
 * anything else), checks the company and contacts are visible and active, places the deal last in its stage, appends
 * the CREATED history entry (BR-SAL-024), locks the workspace currency if it is the first deal, and audits
 * `deal.created`. Every write is in the caller's transaction, so a later failure removes all of it, currency lock
 * included.
 */
export async function createDealIn(
  tx: Transaction,
  caller: ActorContext,
  input: NewDeal,
  resolveOwner: () => Promise<string | null>,
): Promise<DealRow> {
  const stage = await lockTargetStage(tx, caller, input.pipelineId, input.stageId);
  const owner = await resolveOwner();
  const contacts = input.contacts ?? [];
  await assertAttachable(tx, caller, input.companyId ?? null, contacts.map((c) => c.contactId));
  const fieldSet = await customFieldSet(tx, caller.workspaceId, "DEAL");
  const custom = await writeCustomValues(tx, caller.workspaceId, fieldSet, input.customFields, { mode: "create", enforceRequired: input.enforceCustomRequired ?? false });
  const newTags = (input.tagIds ?? []).map((id) => id.toLowerCase());
  await assertTags(tx, caller.workspaceId, newTags);
  const next = await nextSortOrder(tx, stage, caller.workspaceId);
  const [created] = (await tx
    .insert(deals)
    .values({
      workspaceId: caller.workspaceId,
      pipelineId: stage.pipelineId,
      stageId: stage.id,
      title: input.title,
      amount: input.amount,
      companyId: input.companyId ?? null,
      ownerMembershipId: owner,
      expectedCloseDate: input.expectedCloseDate ?? null,
      customValues: custom.stored,
          tagIds: newTags,
      sortOrder: next,
    })
    .returning(columns)) as DealRow[];
  if (!created) throw new Error("Insert returned no row.");
  if (contacts.length) {
    await tx.insert(dealContacts).values(
      contacts.map((c) => ({
        workspaceId: caller.workspaceId,
        dealId: created.id,
        contactId: c.contactId,
        isPrimary: c.isPrimary,
        relationshipLabel: c.relationshipLabel ?? null,
      })),
    );
  }
  await record(tx, caller, created, stage, { kind: "CREATED" });
  // The first deal locks the workspace currency. Idempotent; the row lock is only taken while unlocked.
  if (!(await workspaceSettings(tx, caller.workspaceId)).currencyLocked) await lockCurrency(tx, caller.workspaceId);
  await append(tx, member(caller), {
    action: "deal.created",
    entityType: "deal",
    entityId: created.id,
    changes: {
      title: created.title,
      amount: created.amount,
      pipelineId: created.pipelineId,
      stageId: created.stageId,
      ownerMembershipId: created.ownerMembershipId,
      ...(created.companyId ? { companyId: created.companyId } : {}),
      ...(created.expectedCloseDate ? { expectedCloseDate: created.expectedCloseDate } : {}),
      ...(contacts.length ? { contactIds: contacts.map((c) => c.contactId) } : {}),
      ...(custom.changed.length ? { customFields: custom.changed } : {}),
      ...(newTags.length ? { tagIds: newTags } : {}),
    },
  });
  await dealCreated(tx, { dealId: created.id, pipelineId: created.pipelineId, stageId: created.stageId, ownerMembershipId: created.ownerMembershipId }, { actorMembershipId: caller.membershipId });
  await dealAssigned(tx, { dealId: created.id, from: null, to: created.ownerMembershipId, actorMembershipId: caller.membershipId });
  return created;
}

/** The tags and the workspace's own fields an update changes, with what the audit records of them. */
async function annotations(tx: Transaction, workspaceId: string, current: DealRow, input: Pick<UpdateDealInput, "tagIds" | "customFields">) {
  const set: { customValues?: Record<string, unknown>; tagIds?: string[] } = {};
  const changes: Record<string, unknown> = {};
  if (input.customFields !== undefined) {
    const fieldSet = await customFieldSet(tx, workspaceId, "DEAL");
    const custom = await writeCustomValues(tx, workspaceId, fieldSet, input.customFields, { mode: "update", stored: current.customValues, enforceRequired: true });
    if (custom.changed.length) {
      set.customValues = custom.stored;
      // Keys only, never values (TM-105).
      changes.customFields = custom.changed;
    }
  }
  if (input.tagIds !== undefined) {
    // BR-CFG-009: the record's new set of tags; ones it has may stay even if archived since.
    const wanted = input.tagIds.map((id) => id.toLowerCase());
    if (!sameTags(wanted, current.tagIds)) {
      await assertTags(tx, workspaceId, wanted, current.tagIds);
      set.tagIds = wanted;
      changes.tagIds = { old: current.tagIds, new: wanted };
    }
  }
  return { set, changes };
}

/** Whether two tag lists hold the same tags, whatever their order. */
function sameTags(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}
