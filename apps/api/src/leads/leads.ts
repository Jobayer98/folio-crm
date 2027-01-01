import { Inject, Injectable } from "@nestjs/common";
import { filterLimits } from "@folio/contracts/analytics";
import { normalizePhone } from "@folio/contracts/customers";
import {
  canTransition,
  contactMethodField,
  contactMethodMessage,
  isFinalLead,
  lastNameMessage,
  type AssignLeadInput,
  type ConvertLeadInput,
  duplicateHintLimit,
  leadName,
  type CreateLeadInput,
  type FindDuplicateLeadsQuery,
  type LeadSort,
  type LeadStatus,
  type ListLeadsQuery,
  type TransitionLeadInput,
  type UpdateLeadInput,
} from "@folio/contracts/leads";
import { leads, type ScoreReason } from "@folio/database/schema/leads";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { LeadConversions } from "./conversion-kind.js";
import { leadAssigned, leadConverted, leadCreated, leadStatusChanged } from "./events.js";
import { assertReusable, createForConversion, hintPhone } from "../customers/public.js";
import type { CustomValues } from "@folio/contracts/custom-values";
import { SavedViews, assertOption, assertTags, customFieldSet, readCustomValues, writeCustomValues, withView } from "../customization/public.js";
import {
  Database,
  Participants,
  apiError,
  compileQuery,
  describeFields,
  exportSelection,
  exportValues,
  idempotent,
  notFound,
  parseQuery,
  textMatch,
  type ExportPage,
  type SearchHit,
  type Transaction,
} from "../platform/public.js";
import { createDealForConversion } from "../sales/public.js";
import {
  MemberDirectory,
  assertActiveMember,
  auditActorOf,
  can,
  eventActorOf,
  isActiveMember,
  isDelegated,
  principalCan,
  principalScope,
  resolveActor,
  memberScope,
  recordScope,
  recordShareEnded,
  workspaceSettings,
  type ActorContext,
  type Caller,
  type Permission,
  type RecordScope,
} from "../tenancy/public.js";
import { leadQueryFields } from "./fields.js";
import { LeadRouting } from "./routing.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";

const DEFAULT_PAGE = 25;

/** A lead as the API returns it. */
export interface LeadView {
  id: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  /** Custom values by field key (BR-CFG-007). */
  customFields: CustomValues;
  /** The record's tags (BR-CFG-009). */
  tagIds: string[];
  status: LeadStatus;
  disqualificationReason: string | null;
  ownerMembershipId: string | null;
  /** Null without an owner, and for a delegated principal, which may not read members. */
  ownerName: string | null;
  convertedAt: string | null;
  convertedContactId: string | null;
  convertedCompanyId: string | null;
  convertedDealId: string | null;
  /** Set by the scoring job (BR-LEA-023); null until the lead is first scored. */
  score: number | null;
  scoreBand: string | null;
  /** The rules that gave the score, empty when none matched or the lead is not scored. */
  scoreBreakdown: ScoreReason[];
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface LeadRow {
  id: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  customValues: unknown;
  tagIds: string[];
  status: LeadStatus;
  disqualificationReason: string | null;
  ownerMembershipId: string | null;
  convertedAt: Date | null;
  convertedContactId: string | null;
  convertedCompanyId: string | null;
  convertedDealId: string | null;
  score: number | null;
  scoreBand: string | null;
  scoreBreakdown: ScoreReason[] | null;
  archivedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: leads.id,
  firstName: leads.firstName,
  lastName: leads.lastName,
  companyName: leads.companyName,
  email: leads.email,
  phone: leads.phone,
  source: leads.source,
  customValues: leads.customValues,
  tagIds: leads.tagIds,
  status: leads.status,
  disqualificationReason: leads.disqualificationReason,
  ownerMembershipId: leads.ownerMembershipId,
  convertedAt: leads.convertedAt,
  convertedContactId: leads.convertedContactId,
  convertedCompanyId: leads.convertedCompanyId,
  convertedDealId: leads.convertedDealId,
  score: leads.score,
  scoreBand: leads.scoreBand,
  scoreBreakdown: leads.scoreBreakdown,
  archivedAt: leads.archivedAt,
  version: leads.version,
  createdAt: leads.createdAt,
  updatedAt: leads.updatedAt,
};

/** Editable fields; all are structured, so the audit records old and new values. */
const EDITABLE = ["firstName", "lastName", "companyName", "email", "phone", "source"] as const;
type EditableField = (typeof EDITABLE)[number];

const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This lead changed since you loaded it. Reload and try again.");
const leadFinal = () =>
  apiError(409, "LEAD_FINAL", "This lead is converted or disqualified, so it can't be changed. It can still be archived.");
const invalidTransition = () =>
  apiError(409, "INVALID_TRANSITION", "This lead can't move to that status from its current one.");
const notQualified = () =>
  apiError(409, "LEAD_NOT_QUALIFIED", "Only a qualified lead can be converted. Mark it as qualified first.");
const leadArchived = () =>
  apiError(409, "LEAD_ARCHIVED", "This lead is archived. Restore it before converting it.");
const ownerInactive = () =>
  apiError(400, "OWNER_INACTIVE", "This lead needs an active owner before it can be converted. Reassign the lead first.");
const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

/** Rows the actor may see: Owner and Admin everything; others only owners in their scope. */
// A lead shared with the actor is in scope too (BR-TEN-037).
const inScope = (scope: RecordScope): SQL | undefined => scope.condition(leads.ownerMembershipId, leads.id);

/** BR-LEA-020: the display name, as sorted. */
const displayName = sql`coalesce(nullif(concat_ws(' ', ${leads.firstName}, ${leads.lastName}), ''), ${leads.companyName}, ${leads.email}, ${leads.phone})`;
const sortColumn: Record<LeadSort, SQL> = {
  name: sql`lower(${displayName})`,
  createdAt: sql`${leads.createdAt}`,
  updatedAt: sql`${leads.updatedAt}`,
};
/** The sort value as text for the cursor: timestamps at microsecond precision, names as compared. */
const sortValue: Record<LeadSort, SQL<string>> = {
  name: sql<string>`lower(${displayName})`,
  createdAt: sql<string>`to_char(${leads.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  updatedAt: sql<string>`to_char(${leads.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

/** What a text search looks through. */
const searched = [sql`${leads.firstName}`, sql`${leads.lastName}`, sql`concat_ws(' ', ${leads.firstName}, ${leads.lastName})`, sql`${leads.companyName}`, sql`${leads.email}`];
const textSearch = (q: string): SQL => textMatch(q, searched).contains;

/**
 * Leads. Every statement runs in the workspace's unit of work, so RLS confines it to that workspace; visibility follows
 * the actor's scope, and a lead outside it looks missing (404). Converted and Disqualified leads are final
 * (BR-LEA-015): only archive and restore change them. Every change writes its audit entries in the same transaction.
 */
@Injectable()
export class Leads {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(SavedViews) private readonly savedViews: SavedViews,
    @Inject(LeadRouting) private readonly routing: LeadRouting,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  async list(actor: Caller, query: ListLeadsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "createdAt";
    const direction = query.direction ?? "desc";
    const archived = query.archived ?? "false";
    const filter = fingerprint({
      sort,
      direction,
      archived,
      status: query.status?.join(","),
      owner: query.owner,
      source: query.source,
      q: query.q,
    });
    const position = query.cursor
      ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) =>
          sort === "name" ? value.length <= 1000 : isInstant(value),
        )
      : undefined;
    const { rows, total } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await principalScope(tx, actor, "leads.read");
      // Unassigned leads are visible to Owner and Admin only; for others the filter matches nothing.
      if (query.owner === "unassigned" && !scope.all) return { rows: [] as Array<LeadRow & { position: string }>, total: 0 };
      const key = sortColumn[sort];
      // The same conditions bound the page and the total, so the total counts only leads the viewer may see.
      const matching = and(
        eq(leads.workspaceId, actor.workspaceId),
        inScope(scope),
        query.owner === "unassigned"
          ? isNull(leads.ownerMembershipId)
          : query.owner
            ? eq(leads.ownerMembershipId, query.owner)
            : undefined,
        archived === "false" ? isNull(leads.archivedAt) : archived === "true" ? isNotNull(leads.archivedAt) : undefined,
        query.status ? inArray(leads.status, query.status) : undefined,
        query.source ? eq(leads.source, query.source) : undefined,
        query.q
          ? textSearch(query.q)
          : undefined,
      );
      const after = position
        ? sort === "name"
          ? sql`(${key}, ${leads.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}, ${position.id}::uuid)`
          : sql`(${key}, ${leads.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}::timestamptz, ${position.id}::uuid)`
        : undefined;
      const order = direction === "asc" ? asc : desc;
      const rows = (await tx
        .select({ ...columns, position: sortValue[sort] })
        .from(leads)
        .where(and(matching, after))
        .orderBy(order(key), order(leads.id))
        .limit(limit + 1)
        .offset(query.page ? (query.page - 1) * limit : 0)) as Array<LeadRow & { position: string }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(leads).where(matching);
      return { rows, total: counted?.total ?? 0 };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page),
      nextCursor:
        rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.id }) : null,
      total,
    };
  }

  /** The fields this workspace's members can filter, sort and show by, as the metadata publishes them. */
  async describeFields(actor: ActorContext) {
    return describeFields(await this.database.run({ workspaceId: actor.workspaceId }, (tx) => leadQueryFields(tx, actor.workspaceId)));
  }

  /**
   * Visible leads matching a filter tree. The workspace, the viewer's scope and the archived rule are joined with AND
   * around the member's own conditions, which can therefore only narrow the answer (BR-ANL-003). `total` counts the
   * visible matches.
   */
  async query(actor: ActorContext, body: unknown) {
    const { query, compiled, rows, total, applied } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, compiled, matching, applied } = await this.plan(tx, actor, body);
      const found = (await tx
        .select({ ...columns, position: compiled.position })
        .from(leads)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)
        .offset(compiled.offset)) as Array<LeadRow & { position: Array<string | null> }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(leads).where(matching);
      return { query, compiled, rows: found, total: counted?.total ?? 0, applied };
    });
    return { data: await this.views(actor, rows.slice(0, query.limit)), nextCursor: compiled.nextCursor(rows), total, ...(applied ? { view: applied } : {}) };
  }

  /**
   * One page of visible leads matching a list query, as the chosen fields' raw values (Data transfer BR-DAT-011). The
   * same conditions as `query`; the total only on the first page.
   */
  async exportPage(actor: ActorContext, body: Record<string, unknown>, keys: readonly string[], cursor: string | null): Promise<ExportPage> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, fields, compiled, matching } = await this.plan(tx, actor, { ...body, limit: filterLimits.pageSize, ...(cursor ? { cursor } : {}) });
      const found = (await tx
        .select({ id: leads.id, position: compiled.position, ...exportSelection(fields, keys) })
        .from(leads)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)) as Array<Record<string, unknown> & { id: string; position: Array<string | null> }>;
      const counted = cursor ? undefined : (await tx.select({ total: sql<number>`count(*)::int` }).from(leads).where(matching))[0];
      return {
        rows: found.slice(0, query.limit).map((row) => exportValues(row, keys.length)),
        references: new Map(),
        nextCursor: compiled.nextCursor(found),
        ...(counted ? { total: counted.total } : {}),
      };
    });
  }

  /** The list query's conditions: the member's filter or view inside the workspace, scope and archived rules (BR-ANL-003). */
  private async plan(tx: Transaction, actor: ActorContext, body: unknown) {
    const fields = await leadQueryFields(tx, actor.workspaceId);
    const asked = parseQuery(fields, body);
    // A saved view is checked again here, and joined with AND inside the scope below (BR-CFG-011).
    const resolved = asked.viewId ? await this.savedViews.resolve(tx, actor, "LEAD", asked.viewId, describeFields(fields)) : undefined;
    const query = resolved ? withView(asked, resolved) : asked;
    const scope = await recordScope(tx, actor, "leads.read");
    const { timezone } = await workspaceSettings(tx, actor.workspaceId);
    const compiled = compileQuery(fields, sql`${leads.id}`, query, {
      workspaceId: actor.workspaceId,
      timeZone: timezone,
      defaultSort: [{ field: "createdAt", direction: "desc" }],
    });
    const matching = and(
      eq(leads.workspaceId, actor.workspaceId),
      inScope(scope),
      query.archived === "false" ? isNull(leads.archivedAt) : query.archived === "true" ? isNotNull(leads.archivedAt) : undefined,
      query.q ? textSearch(query.q) : undefined,
      compiled.where,
    );
    return { query, fields, compiled, matching, applied: resolved?.applied };
  }

  /**
   * At most `limit` visible active leads matching the text: those where it starts a field first, then the most
   * recently updated. No count, so a member never learns that there are others.
   */
  async search(actor: ActorContext, text: string, limit: number): Promise<SearchHit[]> {
    const match = textMatch(text, searched);
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "leads.read");
      return tx
        .select(columns)
        .from(leads)
        .where(and(eq(leads.workspaceId, actor.workspaceId), inScope(scope), isNull(leads.archivedAt), match.contains))
        .orderBy(desc(match.starts), desc(leads.updatedAt), asc(leads.id))
        .limit(limit);
    });
    return (rows as LeadRow[]).map((row) => {
      const title = leadName(row);
      return { id: row.id, title, detail: [row.companyName, row.email, row.phone].find((value) => value && value !== title) ?? null };
    });
  }

  async get(actor: Caller, leadId: string) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await principalScope(tx, actor, "leads.read");
      const [found] = (await tx
        .select(columns)
        .from(leads)
        .where(and(eq(leads.workspaceId, actor.workspaceId), eq(leads.id, leadId), inScope(scope)))) as LeadRow[];
      if (!found) throw notFound();
      return found;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  /** `route`: the workspace's routing rules choose the owner, and `input` names none. */
  async create(actor: Caller, input: CreateLeadInput, options: { route?: boolean } = {}) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => this.createIn(tx, actor, input, options));
    return { data: (await this.views(actor, [row]))[0] };
  }

  /**
   * `createLead`'s rules and audit in the caller's transaction, which must carry the workspace's context. An import
   * passes its job ID, kept on the lead and in the audit entry (Data transfer BR-DAT-009).
   */
  async createIn(tx: Transaction, actor: Caller, input: CreateLeadInput, { importJobId, route = false }: { importJobId?: string; route?: boolean } = {}): Promise<LeadRow> {
    const caller = await this.caller(tx, actor);
    if (route && !principalCan(caller, "leads.assign")) throw forbidden("You do not have permission to assign leads, so you can't use the routing rules.");
    // BR-CFG-014: a source from the workspace's list, active for a new value.
    await assertOption(tx, actor.workspaceId, "LEAD_SOURCE", input.source, "source");
    const fieldSet = await customFieldSet(tx, actor.workspaceId, "LEAD");
    const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "create", enforceRequired: true });
    const newTags = (input.tagIds ?? []).map((id) => id.toLowerCase());
    await assertTags(tx, actor.workspaceId, newTags);
    const phone = await this.phone(tx, actor.workspaceId, input.phone, input.phoneRegion);
    const owner = route
      ? null
      : await this.chooseOwner(
          tx,
          caller,
          input.ownerMembershipId === undefined ? (isDelegated(caller) ? null : caller.membershipId) : input.ownerMembershipId,
          false,
        );
    const [inserted] = (await tx
      .insert(leads)
      .values({
        workspaceId: actor.workspaceId,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        companyName: input.companyName ?? null,
        email: input.email ?? null,
        phone: phone ?? null,
        source: input.source ?? null,
        customValues: custom.stored,
        tagIds: newTags,
        ownerMembershipId: owner,
        importJobId: importJobId ?? null,
      })
      .returning(columns)) as LeadRow[];
    if (!inserted) throw new Error("Insert returned no row.");
    const routed = route ? await this.routing.assignNew(tx, actor.workspaceId, inserted.id) : null;
    const created: LeadRow = routed ? { ...inserted, ownerMembershipId: routed.ownerMembershipId } : inserted;
    const changes: Record<string, unknown> = { status: created.status, ownerMembershipId: created.ownerMembershipId };
    if (routed?.ruleId) changes.routingRuleId = routed.ruleId;
    for (const field of EDITABLE) {
      if (created[field] !== null) changes[field] = created[field];
    }
    // Keys only, never values (TM-105).
    if (custom.changed.length) changes.customFields = custom.changed;
    if (newTags.length) changes.tagIds = newTags;
    if (importJobId) changes.importJobId = importJobId;
    await append(tx, auditActorOf(caller), { action: "lead.created", entityType: "lead", entityId: created.id, changes });
    if (!importJobId) await leadCreated(tx, { leadId: created.id, ownerMembershipId: created.ownerMembershipId, source: created.source }, eventActorOf(caller));
    await leadAssigned(tx, { leadId: created.id, from: null, to: created.ownerMembershipId, jobId: importJobId ?? null, ...eventActorOf(caller) });
    return created;
  }

  async update(actor: Caller, leadId: string, input: UpdateLeadInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockOpen(tx, caller, leadId, input.expectedVersion);
      const next: Partial<Pick<typeof leads.$inferInsert, EditableField>> = {};
      for (const field of ["firstName", "lastName", "companyName", "email"] as const) {
        const value = input[field];
        if (value !== undefined && value !== current[field]) next[field] = value;
      }
      if (input.source !== undefined && input.source !== current.source) {
        // An archived source the lead already holds stays; a new one must be active (BR-CFG-014).
        await assertOption(tx, actor.workspaceId, "LEAD_SOURCE", input.source, "source", current.source);
        next.source = input.source;
      }
      if (input.phone !== undefined) {
        const phone = await this.phone(tx, actor.workspaceId, input.phone, input.phoneRegion);
        if (phone !== undefined && phone !== current.phone) next.phone = phone;
      }
      // BR-LEA-010: after the change the lead still has a last name and an email or phone. A lead created before that
      // rule must be completed when it is next edited.
      const after = <F extends EditableField>(field: F) => (next[field] === undefined ? current[field] : next[field]);
      if (!after("lastName")) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { lastName: lastNameMessage });
      }
      if (!after("email") && !after("phone")) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { [contactMethodField]: contactMethodMessage });
      }
      let customChanged: string[] = [];
      let customValues: Record<string, unknown> | undefined;
      if (input.customFields !== undefined) {
        const fieldSet = await customFieldSet(tx, actor.workspaceId, "LEAD");
        const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "update", stored: current.customValues, enforceRequired: true });
        if (custom.changed.length) {
          customChanged = custom.changed;
          customValues = custom.stored;
        }
      }
      // BR-CFG-009: the record's new set of tags; ones it has may stay even if archived since.
      let tagIds: string[] | undefined;
      if (input.tagIds !== undefined) {
        const wanted = input.tagIds.map((id) => id.toLowerCase());
        if (!sameTags(wanted, current.tagIds)) {
          await assertTags(tx, actor.workspaceId, wanted, current.tagIds);
          tagIds = wanted;
        }
      }
      const fields = Object.keys(next) as EditableField[];
      if (fields.length === 0 && customValues === undefined && tagIds === undefined) return current;
      const [updated] = (await tx
        .update(leads)
        .set({ ...next, ...(customValues !== undefined ? { customValues } : {}), ...(tagIds !== undefined ? { tagIds } : {}), version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(leads.id, current.id))
        .returning(columns)) as LeadRow[];
      if (!updated) throw notFound();
      const changes: Record<string, unknown> = {};
      for (const field of fields) changes[field] = { old: current[field], new: updated[field] };
      if (customChanged.length) changes.customFields = customChanged;
      if (tagIds !== undefined) changes.tagIds = { old: current.tagIds, new: tagIds };
      await append(tx, auditActorOf(caller), { action: "lead.updated", entityType: "lead", entityId: current.id, changes });
      return updated;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async assign(actor: Caller, leadId: string, input: AssignLeadInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      // The pipeline checked leads.assign with the role it read; recheck under this transaction.
      if (!principalCan(caller, "leads.assign")) throw forbidden();
      // A Manager never sees an unassigned lead, so assigning one is 404 like any lead outside scope.
      const current = await this.lockOpen(tx, caller, leadId, input.expectedVersion, "leads.assign");
      if (input.ownerMembershipId === current.ownerMembershipId) return current;
      const owner = await this.chooseOwner(tx, caller, input.ownerMembershipId, current.ownerMembershipId === null);
      const [updated] = (await tx
        .update(leads)
        .set({ ownerMembershipId: owner, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(leads.id, current.id))
        .returning(columns)) as LeadRow[];
      if (!updated) throw notFound();
      // BR-TEN-037: a share ends when the record changes owner.
      await recordShareEnded(tx, caller.workspaceId, "LEAD", [current.id]);
      await append(tx, auditActorOf(caller), {
        action: "lead.reassigned",
        entityType: "lead",
        entityId: current.id,
        changes: { ownerMembershipId: { old: current.ownerMembershipId, new: owner } },
      });
      await leadAssigned(tx, { leadId: current.id, from: current.ownerMembershipId, to: owner, ...eventActorOf(caller) });
      return updated;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async transition(actor: ActorContext, leadId: string, input: TransitionLeadInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockOpen(tx, caller, leadId, input.expectedVersion);
      // BR-LEA-013: only the listed pairs; CONVERTED only through conversion.
      if (!canTransition(current.status, input.toStatus)) throw invalidTransition();
      const disqualified = input.toStatus === "DISQUALIFIED";
      const [updated] = (await tx
        .update(leads)
        .set({
          status: input.toStatus,
          disqualificationReason: disqualified ? (input.reason ?? null) : null,
          version: current.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(leads.id, current.id))
        .returning(columns)) as LeadRow[];
      if (!updated) throw notFound();
      const changes: Record<string, unknown> = { status: { old: current.status, new: updated.status } };
      // The reason is free text, recorded as changed without its value (BR-AUD-003).
      if (disqualified) changes.disqualificationReason = { changed: true };
      await append(tx, member(caller), {
        action: disqualified ? "lead.disqualified" : "lead.status-changed",
        entityType: "lead",
        entityId: current.id,
        changes,
      });
      await leadStatusChanged(tx, { leadId: current.id, from: current.status, to: updated.status }, eventActorOf(caller));
      return updated;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async archive(actor: ActorContext, leadId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "leads.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, leadId, "leads.archive");
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This lead is already archived.");
      await tx
        .update(leads)
        .set({ archivedAt: sql`statement_timestamp()`, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(leads.id, current.id));
      await recordShareEnded(tx, caller.workspaceId, "LEAD", [current.id]);
      await append(tx, member(caller), {
        action: "lead.archived",
        entityType: "lead",
        entityId: current.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  async restore(actor: ActorContext, leadId: string, expectedVersion: number) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "leads.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, leadId, "leads.archive");
      if (current.version !== expectedVersion) throw versionConflict();
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This lead is not archived.");
      const [restored] = (await tx
        .update(leads)
        .set({ archivedAt: null, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(leads.id, current.id))
        .returning(columns)) as LeadRow[];
      if (!restored) throw notFound();
      await append(tx, member(caller), {
        action: "lead.restored",
        entityType: "lead",
        entityId: current.id,
        changes: { archived: { old: true, new: false } },
      });
      return restored;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  /**
   * Converts a Qualified lead in one unit of work that Leads owns (lock order: idempotency key, the lead, then
   * Customers, then Sales). The lead must be visible (404), which is also the access re-check before a stored result is
   * replayed. Records are created for the lead's owner, who must be active (BR-LEA-017); reused ones must be visible
   * and active and are never changed (BR-LEA-018). Any failure rolls back every record, audit entry, history entry, the
   * currency lock and the idempotency row.
   */
  async convert(actor: ActorContext, leadId: string, key: string, input: ConvertLeadInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      if (!can(caller, "leads.convert")) throw forbidden();
      await this.findVisible(tx, caller, leadId);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      const result = await idempotent(tx, { scope, operation: "convertLead", key, input: { leadId, ...input } }, async () => {
        // Concurrent conversions wait here; the later one finds the lead Converted (409 LEAD_FINAL).
        const lead = await this.lockVisible(tx, caller, leadId, "leads.convert");
        // BR-LEA-021: archival is a gate of its own, checked first and under the same row lock as archive and restore,
        // so a concurrent archive and conversion commit exactly one outcome.
        if (lead.archivedAt) throw leadArchived();
        if (isFinalLead(lead.status)) throw leadFinal();
        if (lead.status !== "QUALIFIED") throw notQualified();
        const owner = lead.ownerMembershipId;
        if (!owner || !(await isActiveMember(tx, caller, owner))) throw ownerInactive();
        await assertReusable(tx, caller, {
          contactId: input.contact.mode === "reuse" ? input.contact.id : undefined,
          companyId: input.company.mode === "reuse" ? input.company.id : undefined,
        });
        const made = await createForConversion(tx, caller, owner, {
          contact: input.contact.mode === "create" ? input.contact.fields : undefined,
          company: input.company.mode === "create" ? input.company.fields : undefined,
          linkCompanyId: input.company.mode === "reuse" ? input.company.id : null,
        });
        const contactId = input.contact.mode === "reuse" ? input.contact.id : made.contactId;
        if (!contactId) throw new Error("Conversion produced no contact.");
        const companyId = made.companyId;
        const dealId = input.deal ? await createDealForConversion(tx, caller, owner, { ...input.deal, companyId, contactId }) : null;
        const [converted] = await tx
          .update(leads)
          .set({
            status: "CONVERTED",
            convertedAt: sql`statement_timestamp()`,
            convertedContactId: contactId,
            convertedCompanyId: companyId,
            convertedDealId: dealId,
            version: lead.version + 1,
            updatedAt: sql`statement_timestamp()`,
          })
          .where(eq(leads.id, lead.id))
          .returning({ id: leads.id });
        if (!converted) throw notFound();
        await recordShareEnded(tx, caller.workspaceId, "LEAD", [lead.id]);
        for (const { impl } of this.participants.list(LeadConversions)) {
          await impl.onConverted(tx, { workspaceId: caller.workspaceId, leadId: lead.id, contactId, membershipId: caller.membershipId });
        }
        await append(tx, member(caller), {
          action: "lead.converted",
          entityType: "lead",
          entityId: lead.id,
          changes: {
            status: { old: lead.status, new: "CONVERTED" },
            contactId,
            contactMode: input.contact.mode,
            companyId,
            companyMode: input.company.mode,
            dealId,
          },
        });
        await leadConverted(tx, { leadId: lead.id, contactId, companyId, dealId }, eventActorOf(caller));
        return { status: 200, body: { data: { leadId: lead.id, contactId, companyId, dealId } } };
      });
      return result.body;
    });
  }

  /**
   * Up to five visible, active leads with the same normalized email or the same phone once read as E.164 (BR-LEA-011).
   * Lead emails are not unique, so this only informs. Hidden, archived and excluded leads are filtered in the query
   * itself, so the answer is the same whether there are no matches or only ones the viewer cannot see.
   */
  async duplicates(actor: ActorContext, query: FindDuplicateLeadsQuery) {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "leads.read");
      const phone = await hintPhone(tx, actor.workspaceId, query.phone, query.phoneRegion);
      if (query.email === undefined && phone === null) return [];
      // Postgres lowercases the input exactly as it derived normalized_email, so both sides agree.
      const emailMatch = query.email === undefined ? sql`false` : sql`${leads.normalizedEmail} = lower(${query.email})`;
      const phoneMatch = phone === null ? sql`false` : sql`${leads.phone} = ${phone}`;
      return tx
        .select({
          id: leads.id,
          firstName: leads.firstName,
          lastName: leads.lastName,
          companyName: leads.companyName,
          email: leads.email,
          phone: leads.phone,
          status: leads.status,
          byEmail: sql<boolean>`${emailMatch}`,
          byPhone: sql<boolean>`${phoneMatch}`,
        })
        .from(leads)
        .where(
          and(
            eq(leads.workspaceId, actor.workspaceId),
            isNull(leads.archivedAt),
            inScope(scope),
            query.excludeId ? ne(leads.id, query.excludeId) : undefined,
            or(emailMatch, phoneMatch),
          ),
        )
        .orderBy(desc(leads.updatedAt), asc(leads.id))
        .limit(duplicateHintLimit);
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: leadName(row),
        status: row.status as LeadStatus,
        matchedOn: [...(row.byEmail ? (["email"] as const) : []), ...(row.byPhone ? (["phone"] as const) : [])],
      })),
    };
  }

  /**
   * Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. A
   * delegated principal was re-read by whoever opened this unit of work.
   */
  private async caller<C extends Caller>(tx: Transaction, actor: C): Promise<C | ActorContext> {
    if (isDelegated(actor)) return actor;
    const current = await resolveActor(tx, actor);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** A lead the caller may see, or 404; no lock. */
  private async findVisible(tx: Transaction, caller: Caller, leadId: string) {
    const scope = await principalScope(tx, caller, "leads.read");
    const [row] = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.workspaceId, caller.workspaceId), eq(leads.id, leadId), inScope(scope)));
    if (!row) throw notFound();
  }

  /** Locks a lead that `permission` reaches for the caller, or 404. */
  private async lockVisible(tx: Transaction, caller: Caller, leadId: string, permission: Permission = "leads.update"): Promise<LeadRow> {
    const scope = await principalScope(tx, caller, permission);
    const [row] = (await tx
      .select(columns)
      .from(leads)
      .where(and(eq(leads.workspaceId, caller.workspaceId), eq(leads.id, leadId), inScope(scope)))
      .for("update")) as LeadRow[];
    if (!row) {
      // BR-TEN-037: a lead the caller can open (a share, say) but this permission does not reach is refused, not hidden.
      if (permission === "leads.read") throw notFound();
      await this.findVisible(tx, caller, leadId);
      throw forbidden();
    }
    return row;
  }

  /** A visible lead that may still change: final leads are 409 LEAD_FINAL, stale versions 409. */
  private async lockOpen(tx: Transaction, caller: Caller, leadId: string, expectedVersion: number, permission: Permission = "leads.update") {
    const current = await this.lockVisible(tx, caller, leadId, permission);
    if (isFinalLead(current.status)) throw leadFinal();
    if (current.version !== expectedVersion) throw versionConflict();
    return current;
  }

  /**
   * BR-LEA-016 (capture follows BR-CUS-015): `null` unassigns (Owner and Admin only); nobody, Owner and Admin included,
   * assigns an unassigned lead to themselves; others are chosen from the members `leads.assign` reaches (a Rep only
   * themselves, a Manager members in scope; 403 otherwise); every chosen member must be active (400).
   * A delegated principal leaves the lead unassigned, or names any active member when it holds `leads.assign`.
   */
  private async chooseOwner(tx: Transaction, caller: Caller, owner: string | null, wasUnassigned: boolean) {
    if (isDelegated(caller)) {
      if (owner === null) return null;
      if (!principalCan(caller, "leads.assign")) throw forbidden("This integration or rule can't choose a lead's owner.");
      await assertActiveMember(tx, caller, owner);
      return owner;
    }
    const people = await memberScope(tx, caller, "leads.assign");
    if (owner === null) {
      if (!people.all) throw forbidden("Only Owners and Admins can leave a lead unassigned.");
      return null;
    }
    if (owner === caller.membershipId) {
      if (wasUnassigned) throw forbidden("You can't assign an unassigned lead to yourself. Ask another Owner or Admin.");
      return owner;
    }
    if (people.none || people.onlySelf) throw forbidden("You can only capture leads that you own.");
    await assertActiveMember(tx, caller, owner, { within: people });
    return owner;
  }

  /** BR-LEA-011 follows BR-CUS-013: E.164 or null; `undefined` when absent; local input needs a region (400). */
  private async phone(tx: Transaction, workspaceId: string, input: string | null | undefined, region: string | undefined) {
    if (input === undefined) return undefined;
    const fallback = region ?? (input?.trim().startsWith("+") ? null : (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion);
    const result = normalizePhone(input, fallback);
    if (!result.ok) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { phone: result.message });
    return result.e164;
  }

  private async views(actor: Caller, rows: LeadRow[]): Promise<LeadView[]> {
    const fieldSet = rows.length ? await this.database.run({ workspaceId: actor.workspaceId }, (tx) => customFieldSet(tx, actor.workspaceId, "LEAD")) : null;
    const owners = isDelegated(actor)
      ? undefined
      : await this.members.describeMembers(
          actor,
          rows.flatMap((row) => (row.ownerMembershipId ? [row.ownerMembershipId] : [])),
        );
    return rows.map((row) => ({
      id: row.id,
      firstName: row.firstName,
      lastName: row.lastName,
      companyName: row.companyName,
      email: row.email,
      phone: row.phone,
      source: row.source,
      customFields: fieldSet ? readCustomValues(fieldSet, row.customValues) : {},
      tagIds: row.tagIds,
      status: row.status,
      disqualificationReason: row.disqualificationReason,
      ownerMembershipId: row.ownerMembershipId,
      ownerName: row.ownerMembershipId && owners ? (owners.get(row.ownerMembershipId)?.name ?? "Unknown member") : null,
      convertedAt: row.convertedAt ? row.convertedAt.toISOString() : null,
      convertedContactId: row.convertedContactId,
      convertedCompanyId: row.convertedCompanyId,
      convertedDealId: row.convertedDealId,
      score: row.score,
      scoreBand: row.scoreBand,
      scoreBreakdown: row.scoreBreakdown ?? [],
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}

/** Whether two tag lists hold the same tags, whatever their order. */
function sameTags(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}
