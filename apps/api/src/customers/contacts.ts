import { Inject, Injectable } from "@nestjs/common";
import {
  contactMethodField,
  contactMethodMessage,
  contactName,
  duplicateHintLimit,
  lastNameMessage,
  type ContactSort,
  type CreateContactInput,
  type FindDuplicateContactsQuery,
  type ListContactsQuery,
  type UpdateContactInput,
} from "@folio/contracts/customers";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { contactCreated } from "./events.js";
import type { CustomValues } from "@folio/contracts/custom-values";
import { SavedViews, assertOption, assertTags, customFieldSet, readCustomValues, writeCustomValues, withView } from "../customization/public.js";
import {
  Database,
  apiError,
  compileQuery,
  describeFields,
  exportSelection,
  exportValues,
  notFound,
  parseQuery,
  referencedIds,
  textMatch,
  type ExportPage,
  type SearchHit,
  type Transaction,
} from "../platform/public.js";
import { filterLimits } from "@folio/contracts/analytics";
import { MemberDirectory, auditActorOf, eventActorOf, can, isDelegated, principalScope, recordScope, recordShareEnded, workspaceSettings, type ActorContext, type Caller, type RecordScope } from "../tenancy/public.js";
import { contactQueryFields } from "./fields.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";
import {
  chooseOwner,
  currentCaller,
  databaseError,
  forbidden,
  hintPhone,
  member,
  storedPhone,
} from "./records.js";

const DEFAULT_PAGE = 25;

/** A contact as the API returns it. */
export interface ContactView {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  lifecycleStage: string | null;
  /** Custom values by field key (BR-CFG-007). */
  customFields: CustomValues;
  /** The record's tags (BR-CFG-009). */
  tagIds: string[];
  companyId: string | null;
  companyName: string | null;
  companyArchived: boolean;
  companyRestricted: boolean;
  ownerMembershipId: string | null;
  /** Null without an owner, and for a delegated principal, which may not read members. */
  ownerName: string | null;
  archivedAt: string | null;
  /** The record this one was merged into (BR-CUS-025). */
  mergedIntoId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface ContactRow {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  lifecycleStage: string | null;
  customValues: unknown;
  tagIds: string[];
  companyId: string | null;
  ownerMembershipId: string | null;
  archivedAt: Date | null;
  mergedIntoId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/** The linked company as this viewer may see it (BR-CUS-020): absent from the map when it is outside their scope. */
interface CompanyLink {
  name: string;
  archived: boolean;
}

const columns = {
  id: contacts.id,
  firstName: contacts.firstName,
  lastName: contacts.lastName,
  email: contacts.email,
  phone: contacts.phone,
  jobTitle: contacts.jobTitle,
  lifecycleStage: contacts.lifecycleStage,
  customValues: contacts.customValues,
  tagIds: contacts.tagIds,
  companyId: contacts.companyId,
  ownerMembershipId: contacts.ownerMembershipId,
  archivedAt: contacts.archivedAt,
  mergedIntoId: contacts.mergedIntoId,
  version: contacts.version,
  createdAt: contacts.createdAt,
  updatedAt: contacts.updatedAt,
};

/** Every editable field is structured, so the audit records old and new values. */
const EDITABLE = ["firstName", "lastName", "email", "phone", "jobTitle", "lifecycleStage", "companyId"] as const;
type EditableField = (typeof EDITABLE)[number];

const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This contact changed since you loaded it. Reload and try again.");
/** BR-CUS-017: the conflict never names, links or identifies the other contact. */
const emailInUse = () =>
  apiError(409, "EMAIL_IN_USE", "Another active contact already uses this email address.", {
    email: "Another active contact already uses this email address.",
  });
const companyMissing = () => apiError(404, "NOT_FOUND", "Not found.", { companyId: "Choose a company you can see." });
const companyArchived = () =>
  apiError(409, "COMPANY_ARCHIVED", "The company you chose is archived.", {
    companyId: "This company is archived. Choose another company or leave it empty.",
  });

/** Rows the actor may see: Owner and Admin everything; others only owners in their scope. */
// A contact or company shared with the actor is in scope too (BR-TEN-037).
const inScope = (scope: RecordScope): SQL | undefined => scope.condition(contacts.ownerMembershipId, contacts.id);
const companyInScope = (scope: RecordScope): SQL | undefined => scope.condition(companies.ownerMembershipId, companies.id);

/** The display name as sorted and searched: first then last name, either of which may be absent. */
const fullName = sql`concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})`;
const sortColumn: Record<ContactSort, SQL> = {
  name: sql`lower(${fullName})`,
  createdAt: sql`${contacts.createdAt}`,
  updatedAt: sql`${contacts.updatedAt}`,
};
/** The sort value as text for the cursor: timestamps at microsecond precision, names as compared. */
const sortValue: Record<ContactSort, SQL<string>> = {
  name: sql<string>`lower(${fullName})`,
  createdAt: sql<string>`to_char(${contacts.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  updatedAt: sql<string>`to_char(${contacts.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

/** What a text search looks through. */
const searched = [sql`${contacts.firstName}`, sql`${contacts.lastName}`, fullName, sql`${contacts.email}`];
const textSearch = (q: string): SQL => textMatch(q, searched).contains;

/** Runs a write and turns a race on the active-email index into 409 EMAIL_IN_USE. */
async function guardEmail<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { code, constraint } = databaseError(error);
    if (code === "23505" && constraint === "contacts_email_active") throw emailInUse();
    throw error;
  }
}

/**
 * Contacts. Every statement runs in the workspace's unit of work, so RLS confines it to that workspace; visibility
 * follows the actor's scope, and a contact outside it looks missing (404). The linked company is named only when the
 * viewer can see it (BR-CUS-020). Every change writes its audit entries in the same transaction.
 */
@Injectable()
export class Contacts {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(SavedViews) private readonly savedViews: SavedViews,
  ) {}

  async list(actor: Caller, query: ListContactsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "name";
    const direction = query.direction ?? "asc";
    const status = query.status ?? "active";
    const filter = fingerprint({ sort, direction, status, owner: query.owner, q: query.q, companyId: query.companyId, lifecycleStage: query.lifecycleStage });
    const position = query.cursor
      ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) =>
          sort === "name" ? value.length <= 1000 : isInstant(value),
        )
      : undefined;
    const { rows, total, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const none = { rows: [] as Array<ContactRow & { position: string }>, total: 0, links: new Map<string, CompanyLink>() };
      const scope = await principalScope(tx, actor, "contacts.read");
      // Unassigned contacts are visible to Owner and Admin only; for others the filter matches nothing.
      if (query.owner === "unassigned" && !scope.all) return none;
      // Filtering by a company the viewer cannot see shows nothing, so the filter never confirms a hidden company.
      if (query.companyId && !(await this.companyLinks(tx, actor, [query.companyId])).size) return none;
      const key = sortColumn[sort];
      // The same conditions bound the page and the total, so the total counts only contacts the viewer may see.
      const matching = and(
        eq(contacts.workspaceId, actor.workspaceId),
        inScope(scope),
        query.owner === "unassigned"
          ? isNull(contacts.ownerMembershipId)
          : query.owner
            ? eq(contacts.ownerMembershipId, query.owner)
            : undefined,
        status === "active" ? isNull(contacts.archivedAt) : status === "archived" ? isNotNull(contacts.archivedAt) : undefined,
        query.lifecycleStage === "none"
          ? isNull(contacts.lifecycleStage)
          : query.lifecycleStage
            ? eq(contacts.lifecycleStage, query.lifecycleStage)
            : undefined,
        query.companyId ? eq(contacts.companyId, query.companyId) : undefined,
        query.q
          ? textSearch(query.q)
          : undefined,
      );
      const after = position
        ? sort === "name"
          ? sql`(${key}, ${contacts.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}, ${position.id}::uuid)`
          : sql`(${key}, ${contacts.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}::timestamptz, ${position.id}::uuid)`
        : undefined;
      const order = direction === "asc" ? asc : desc;
      const rows = (await tx
        .select({ ...columns, position: sortValue[sort] })
        .from(contacts)
        .where(and(matching, after))
        .orderBy(order(key), order(contacts.id))
        .limit(limit + 1)
        .offset(query.page ? (query.page - 1) * limit : 0)) as Array<ContactRow & { position: string }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(contacts).where(matching);
      const links = await this.companyLinks(tx, actor, rows.slice(0, limit).map((row) => row.companyId));
      return { rows, total: counted?.total ?? 0, links };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page, links),
      nextCursor:
        rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.id }) : null,
      total,
    };
  }

  /** The fields this workspace's members can filter, sort and show by, as the metadata publishes them. */
  async describeFields(actor: ActorContext) {
    return describeFields(await this.database.run({ workspaceId: actor.workspaceId }, (tx) => contactQueryFields(tx, actor.workspaceId)));
  }

  /**
   * Visible contacts matching a filter tree. The workspace, the viewer's scope and the archived rule are joined with AND
   * around the member's own conditions, which can therefore only narrow the answer (BR-ANL-003). `total` counts the
   * visible matches.
   */
  async query(actor: ActorContext, body: unknown) {
    const { query, compiled, rows, total, links, applied } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, compiled, matching, applied } = await this.plan(tx, actor, body);
      const found = (await tx
        .select({ ...columns, position: compiled.position })
        .from(contacts)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)
        .offset(compiled.offset)) as Array<ContactRow & { position: Array<string | null> }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(contacts).where(matching);
      const links = await this.companyLinks(tx, actor, found.slice(0, query.limit).map((row) => row.companyId));
      return { query, compiled, rows: found, total: counted?.total ?? 0, links, applied };
    });
    return { data: await this.views(actor, rows.slice(0, query.limit), links), nextCursor: compiled.nextCursor(rows), total, ...(applied ? { view: applied } : {}) };
  }

  /**
   * One page of visible contacts matching a list query, as the chosen fields' raw values (Data transfer BR-DAT-011).
   * A company is named only when the member may see it.
   */
  async exportPage(actor: ActorContext, body: Record<string, unknown>, keys: readonly string[], cursor: string | null): Promise<ExportPage> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, fields, compiled, matching } = await this.plan(tx, actor, { ...body, limit: filterLimits.pageSize, ...(cursor ? { cursor } : {}) });
      const found = (await tx
        .select({ id: contacts.id, companyId: contacts.companyId, position: compiled.position, ...exportSelection(fields, keys) })
        .from(contacts)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)) as Array<Record<string, unknown> & { id: string; companyId: string | null; position: Array<string | null> }>;
      const page = found.slice(0, query.limit);
      const links = keys.includes("company") ? await this.companyLinks(tx, actor, page.map((row) => row.companyId)) : new Map<string, CompanyLink>();
      const counted = cursor ? undefined : (await tx.select({ total: sql<number>`count(*)::int` }).from(contacts).where(matching))[0];
      return {
        rows: page.map((row) => exportValues(row, keys.length)),
        references: new Map([...links].map(([id, link]) => [id, link.name])),
        nextCursor: compiled.nextCursor(found),
        ...(counted ? { total: counted.total } : {}),
      };
    });
  }

  /** The list query's conditions: the member's filter or view inside the workspace, scope and archived rules (BR-ANL-003). */
  private async plan(tx: Transaction, actor: ActorContext, body: unknown) {
    const fields = await contactQueryFields(tx, actor.workspaceId);
    const asked = parseQuery(fields, body);
    // A saved view is checked again here, and joined with AND inside the scope below (BR-CFG-011).
    const resolved = asked.viewId ? await this.savedViews.resolve(tx, actor, "CONTACT", asked.viewId, describeFields(fields)) : undefined;
    const query = resolved ? withView(asked, resolved) : asked;
    const scope = await recordScope(tx, actor, "contacts.read");
    const { timezone } = await workspaceSettings(tx, actor.workspaceId);
    const visible = new Set((await this.companyLinks(tx, actor, referencedIds(query, "company"))).keys());
    const compiled = compileQuery(fields, sql`${contacts.id}`, query, {
      workspaceId: actor.workspaceId,
      timeZone: timezone,
      defaultSort: [{ field: "lastName", direction: "asc" }],
      visible: { company: visible },
    });
    const matching = and(
      eq(contacts.workspaceId, actor.workspaceId),
      inScope(scope),
      query.archived === "false" ? isNull(contacts.archivedAt) : query.archived === "true" ? isNotNull(contacts.archivedAt) : undefined,
      query.q ? textSearch(query.q) : undefined,
      compiled.where,
    );
    return { query, fields, compiled, matching, scope, applied: resolved?.applied };
  }

  /**
   * At most `limit` visible active contacts matching the text: those where it starts a field first, then the most
   * recently updated. No count, so a member never learns that there are others.
   */
  async search(actor: ActorContext, text: string, limit: number): Promise<SearchHit[]> {
    const match = textMatch(text, searched);
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "contacts.read");
      return tx
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), inScope(scope), isNull(contacts.archivedAt), match.contains))
        .orderBy(desc(match.starts), desc(contacts.updatedAt), asc(contacts.id))
        .limit(limit);
    });
    return rows.map(({ id, email, ...name }) => {
      const title = contactName(name);
      return { id, title: title || email || "Unnamed contact", detail: title ? email : null };
    });
  }

  async get(actor: Caller, contactId: string) {
    const { row, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await principalScope(tx, actor, "contacts.read");
      const [found] = (await tx
        .select(columns)
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), eq(contacts.id, contactId), inScope(scope)))) as ContactRow[];
      if (!found) throw notFound();
      return { row: found, links: await this.companyLinks(tx, actor, [found.companyId]) };
    });
    return { data: (await this.views(actor, [row], links))[0] };
  }

  async create(actor: Caller, input: CreateContactInput) {
    const { row, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const created = await this.createIn(tx, actor, input);
      return { row: created, links: await this.companyLinks(tx, await currentCaller(tx, actor), [created.companyId]) };
    });
    return { data: (await this.views(actor, [row], links))[0] };
  }

  /**
   * `createContact`'s rules and audit in the caller's transaction, which must carry the workspace's context. An import
   * passes its job ID, kept on the contact and in the audit entry (Data transfer BR-DAT-009).
   */
  async createIn(tx: Transaction, actor: Caller, input: CreateContactInput, importJobId?: string): Promise<ContactRow> {
    const caller = await currentCaller(tx, actor);
    // BR-CFG-013: a stage from the workspace's list, active for a new value.
    await assertOption(tx, actor.workspaceId, "LIFECYCLE_STAGE", input.lifecycleStage, "lifecycleStage");
    const fieldSet = await customFieldSet(tx, actor.workspaceId, "CONTACT");
    const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "create", enforceRequired: true });
    const newTags = (input.tagIds ?? []).map((id) => id.toLowerCase());
    await assertTags(tx, actor.workspaceId, newTags);
    const phone = await storedPhone(tx, actor.workspaceId, input.phone, input.phoneRegion);
    const owner = await chooseOwner(
      tx,
      caller,
      input.ownerMembershipId === undefined ? (isDelegated(caller) ? null : caller.membershipId) : input.ownerMembershipId,
      false,
      "contact",
    );
    if (input.companyId) await this.lockLinkable(tx, caller, input.companyId);
    const [created] = (await guardEmail(() =>
      tx
        .insert(contacts)
        .values({
          workspaceId: actor.workspaceId,
          firstName: input.firstName ?? null,
          lastName: input.lastName ?? null,
          email: input.email ?? null,
          phone: phone === undefined ? null : phone,
          jobTitle: input.jobTitle ?? null,
          lifecycleStage: input.lifecycleStage ?? null,
          customValues: custom.stored,
        tagIds: newTags,
          companyId: input.companyId ?? null,
          ownerMembershipId: owner,
          importJobId: importJobId ?? null,
        })
        .returning(columns),
    )) as ContactRow[];
    if (!created) throw new Error("Insert returned no row.");
    const changes: Record<string, unknown> = { ownerMembershipId: created.ownerMembershipId };
    for (const field of EDITABLE) {
      if (created[field] !== null) changes[field] = created[field];
    }
    // Keys only, never values (TM-105).
    if (custom.changed.length) changes.customFields = custom.changed;
    if (newTags.length) changes.tagIds = newTags;
    if (importJobId) changes.importJobId = importJobId;
    await append(tx, auditActorOf(caller), { action: "contact.created", entityType: "contact", entityId: created.id, changes });
    if (!importJobId) await contactCreated(tx, { contactId: created.id, ownerMembershipId: created.ownerMembershipId }, eventActorOf(caller));
    return created;
  }

  async update(actor: Caller, contactId: string, input: UpdateContactInput) {
    const { row, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      const current = await this.lockVisible(tx, caller, await principalScope(tx, caller, "contacts.update"), contactId);
      if (current.version !== input.expectedVersion) throw versionConflict();

      const next: Partial<Pick<typeof contacts.$inferInsert, EditableField>> = {};
      for (const field of ["firstName", "lastName", "email", "jobTitle"] as const) {
        const value = input[field];
        if (value !== undefined && value !== current[field]) next[field] = value;
      }
      if (input.phone !== undefined) {
        const phone = await storedPhone(tx, actor.workspaceId, input.phone, input.phoneRegion);
        if (phone !== undefined && phone !== current.phone) next.phone = phone;
      }
      if (input.lifecycleStage !== undefined && input.lifecycleStage !== current.lifecycleStage) {
        // An archived stage the contact already holds stays; a new one must be active (BR-CFG-013).
        await assertOption(tx, actor.workspaceId, "LIFECYCLE_STAGE", input.lifecycleStage, "lifecycleStage", current.lifecycleStage);
        next.lifecycleStage = input.lifecycleStage;
      }
      if (input.companyId !== undefined && input.companyId !== current.companyId) {
        // A new link needs a visible, active company; unlinking is always allowed.
        if (input.companyId !== null) await this.lockLinkable(tx, caller, input.companyId);
        next.companyId = input.companyId;
      }
      // BR-CUS-011: after a field change the contact still has a last name and an email or phone. A contact created
      // before that rule must be completed when its fields are next edited; reassigning alone does not require it.
      const after = <F extends EditableField>(field: F) => (next[field] === undefined ? current[field] : next[field]);
      if (Object.keys(next).length > 0 && !after("lastName")) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { lastName: lastNameMessage });
      }
      if (Object.keys(next).length > 0 && !after("email") && !after("phone")) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { [contactMethodField]: contactMethodMessage });
      }
      let customChanged: string[] = [];
      let customValues: Record<string, unknown> | undefined;
      if (input.customFields !== undefined) {
        const fieldSet = await customFieldSet(tx, actor.workspaceId, "CONTACT");
        const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "update", stored: current.customValues, enforceRequired: true });
        if (custom.changed.length) {
          customChanged = custom.changed;
          customValues = custom.stored;
        }
      }
      let owner: string | null | undefined;
      if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== current.ownerMembershipId) {
        if (!(await principalScope(tx, caller, "contacts.reassign")).allows(current.ownerMembershipId)) throw forbidden();
        owner = await chooseOwner(tx, caller, input.ownerMembershipId, current.ownerMembershipId === null, "contact");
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
      if (fields.length === 0 && owner === undefined && customValues === undefined && tagIds === undefined) {
        return { row: current, links: await this.companyLinks(tx, caller, [current.companyId]) };
      }

      const [updated] = (await guardEmail(() =>
        tx
          .update(contacts)
          .set({
            ...next,
            ...(customValues !== undefined ? { customValues } : {}),
          ...(tagIds !== undefined ? { tagIds } : {}),
            ...(owner !== undefined ? { ownerMembershipId: owner } : {}),
            version: current.version + 1,
            updatedAt: sql`statement_timestamp()`,
          })
          .where(eq(contacts.id, current.id))
          .returning(columns),
      )) as ContactRow[];
      if (!updated) throw notFound();
      if (fields.length || customChanged.length || tagIds !== undefined) {
        const changes: Record<string, unknown> = {};
        for (const field of fields) changes[field] = { old: current[field], new: updated[field] };
        if (customChanged.length) changes.customFields = customChanged;
        if (tagIds !== undefined) changes.tagIds = { old: current.tagIds, new: tagIds };
        await append(tx, auditActorOf(caller), { action: "contact.updated", entityType: "contact", entityId: current.id, changes });
      }
      if (owner !== undefined) {
        // BR-TEN-037: a share ends when the record changes owner.
        if (owner !== current.ownerMembershipId) await recordShareEnded(tx, caller.workspaceId, "CONTACT", [current.id]);
        await append(tx, auditActorOf(caller), {
          action: "contact.reassigned",
          entityType: "contact",
          entityId: current.id,
          changes: { ownerMembershipId: { old: current.ownerMembershipId, new: owner } },
        });
      }
      return { row: updated, links: await this.companyLinks(tx, caller, [updated.companyId]) };
    });
    return { data: (await this.views(actor, [row], links))[0] };
  }

  async archive(actor: ActorContext, contactId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      if (!can(caller, "contacts.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, await recordScope(tx, caller, "contacts.archive"), contactId);
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This contact is already archived.");
      await tx
        .update(contacts)
        .set({ archivedAt: sql`statement_timestamp()`, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(contacts.id, current.id));
      await recordShareEnded(tx, caller.workspaceId, "CONTACT", [current.id]);
      await append(tx, member(caller), {
        action: "contact.archived",
        entityType: "contact",
        entityId: current.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  async restore(actor: ActorContext, contactId: string, expectedVersion: number) {
    const { row, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      if (!can(caller, "contacts.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, await recordScope(tx, caller, "contacts.archive"), contactId);
      if (current.version !== expectedVersion) throw versionConflict();
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This contact is not archived.");
      // BR-CUS-025: a merged contact comes back only through undo, which also returns what moved.
      if (current.mergedIntoId) throw apiError(409, "MERGED", "This contact was merged into another. Undo the merge to bring it back.");
      // BR-CUS-017: an email taken by an active contact meanwhile fails on the index; it stays archived.
      const [restored] = (await guardEmail(() =>
        tx
          .update(contacts)
          .set({ archivedAt: null, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
          .where(eq(contacts.id, current.id))
          .returning(columns),
      )) as ContactRow[];
      if (!restored) throw notFound();
      await append(tx, member(caller), {
        action: "contact.restored",
        entityType: "contact",
        entityId: current.id,
        changes: { archived: { old: true, new: false } },
      });
      return { row: restored, links: await this.companyLinks(tx, caller, [restored.companyId]) };
    });
    return { data: (await this.views(actor, [row], links))[0] };
  }

  /**
   * Up to five visible, active contacts with the same normalized email or the same phone once read as E.164
   * (BR-CUS-013). Hidden, archived and excluded contacts are filtered in the query itself, so the answer is the same
   * whether there are no matches or only ones the viewer cannot see. The company is named only when the viewer can see
   * it (BR-CUS-020).
   */
  async duplicates(actor: ActorContext, query: FindDuplicateContactsQuery) {
    const { rows, links } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "contacts.read");
      const phone = await hintPhone(tx, actor.workspaceId, query.phone, query.phoneRegion);
      // Postgres lowercases the input exactly as it derived normalized_email, so both sides agree.
      const emailMatch = query.email === undefined ? sql`false` : sql`${contacts.normalizedEmail} = lower(${query.email})`;
      const phoneMatch = phone === null ? sql`false` : sql`${contacts.phone} = ${phone}`;
      if (query.email === undefined && phone === null) return { rows: [], links: new Map<string, CompanyLink>() };
      const rows = await tx
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          companyId: contacts.companyId,
          byEmail: sql<boolean>`${emailMatch}`,
          byPhone: sql<boolean>`${phoneMatch}`,
        })
        .from(contacts)
        .where(
          and(
            eq(contacts.workspaceId, actor.workspaceId),
            isNull(contacts.archivedAt),
            inScope(scope),
            query.excludeId ? ne(contacts.id, query.excludeId) : undefined,
            or(emailMatch, phoneMatch),
          ),
        )
        .orderBy(desc(contacts.updatedAt), asc(contacts.id))
        .limit(duplicateHintLimit);
      return { rows, links: await this.companyLinks(tx, actor, rows.map((row) => row.companyId)) };
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: contactName(row),
        companyName: row.companyId ? (links.get(row.companyId)?.name ?? null) : null,
        matchedOn: [...(row.byEmail ? (["email"] as const) : []), ...(row.byPhone ? (["phone"] as const) : [])],
      })),
    };
  }

  /** Locks a contact the caller may see (and so edit, archive within role rights), or 404. */
  private async lockVisible(tx: Transaction, caller: Caller, scope: RecordScope, contactId: string) {
    const [row] = (await tx
      .select(columns)
      .from(contacts)
      .where(and(eq(contacts.workspaceId, caller.workspaceId), eq(contacts.id, contactId), inScope(scope)))
      .for("update")) as ContactRow[];
    if (!row) {
      // BR-TEN-037: a contact the caller can open (a share, say) but this permission does not reach is refused, not hidden.
      const readable = await principalScope(tx, caller, "contacts.read");
      const [seen] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, caller.workspaceId), eq(contacts.id, contactId), inScope(readable)));
      throw seen ? forbidden() : notFound();
    }
    return row;
  }

  /**
   * A company a contact may be linked to: in this workspace, visible to the caller (404 otherwise) and active (409).
   * The share lock holds off a concurrent archive until this unit commits.
   */
  private async lockLinkable(tx: Transaction, caller: Caller, companyId: string) {
    const workspaceId = caller.workspaceId;
    const scope = await principalScope(tx, caller, "companies.read");
    const [company] = await tx
      .select({ archivedAt: companies.archivedAt })
      .from(companies)
      .where(and(eq(companies.workspaceId, workspaceId), eq(companies.id, companyId), companyInScope(scope)))
      .for("share");
    if (!company) throw companyMissing();
    if (company.archivedAt) throw companyArchived();
  }

  /** Names and archive state of the linked companies the viewer can see; hidden ones are left out (BR-CUS-020). */
  private async companyLinks(tx: Transaction, viewer: Caller, ids: Array<string | null>) {
    const workspaceId = viewer.workspaceId;
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    const links = new Map<string, CompanyLink>();
    if (!wanted.length) return links;
    const scope = await principalScope(tx, viewer, "companies.read");
    const rows = await tx
      .select({ id: companies.id, name: companies.name, archivedAt: companies.archivedAt })
      .from(companies)
      .where(and(eq(companies.workspaceId, workspaceId), inArray(companies.id, wanted), companyInScope(scope)));
    for (const row of rows) links.set(row.id, { name: row.name, archived: row.archivedAt !== null });
    return links;
  }

  private async views(actor: Caller, rows: ContactRow[], links: Map<string, CompanyLink>): Promise<ContactView[]> {
    const fieldSet = rows.length ? await this.database.run({ workspaceId: actor.workspaceId }, (tx) => customFieldSet(tx, actor.workspaceId, "CONTACT")) : null;
    const owners = isDelegated(actor)
      ? undefined
      : await this.members.describeMembers(
          actor,
          rows.flatMap((row) => (row.ownerMembershipId ? [row.ownerMembershipId] : [])),
        );
    return rows.map((row) => {
      const link = row.companyId ? links.get(row.companyId) : undefined;
      return {
        id: row.id,
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email,
        phone: row.phone,
        jobTitle: row.jobTitle,
        lifecycleStage: row.lifecycleStage,
        customFields: fieldSet ? readCustomValues(fieldSet, row.customValues) : {},
      tagIds: row.tagIds,
        companyId: link ? row.companyId : null,
        companyName: link ? link.name : null,
        companyArchived: link ? link.archived : false,
        companyRestricted: Boolean(row.companyId && !link),
        ownerMembershipId: row.ownerMembershipId,
        ownerName: row.ownerMembershipId && owners ? (owners.get(row.ownerMembershipId)?.name ?? "Unknown member") : null,
        archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
        mergedIntoId: row.mergedIntoId,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
}

/** Whether two tag lists hold the same tags, whatever their order. */
function sameTags(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}
