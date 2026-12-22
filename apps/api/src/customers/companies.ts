import { Inject, Injectable } from "@nestjs/common";
import {
  duplicateHintLimit,
  hintDomain,
  type CompanySort,
  type CreateCompanyInput,
  type FindDuplicateCompaniesQuery,
  type ListCompaniesQuery,
  type UpdateCompanyInput,
} from "@folio/contracts/customers";
import { companies } from "@folio/database/schema/customers";
import { and, asc, desc, eq, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { companyCreated } from "./events.js";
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
  textMatch,
  type ExportPage,
  type SearchHit,
  type Transaction,
} from "../platform/public.js";
import { filterLimits } from "@folio/contracts/analytics";
import { MemberDirectory, auditActorOf, eventActorOf, can, isDelegated, principalScope, recordScope, recordShareEnded, workspaceSettings, type ActorContext, type Caller, type Permission, type RecordScope } from "../tenancy/public.js";
import { companyQueryFields } from "./fields.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";
import { chooseOwner, currentCaller, forbidden, member, prefixPattern, storedPhone } from "./records.js";

const DEFAULT_PAGE = 25;

/** A company as the API returns it. */
export interface CompanyView {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  phone: string | null;
  address: string | null;
  lifecycleStage: string | null;
  /** Custom values by field key (BR-CFG-007). */
  customFields: CustomValues;
  /** The record's tags (BR-CFG-009). */
  tagIds: string[];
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

interface CompanyRow {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  phone: string | null;
  address: string | null;
  lifecycleStage: string | null;
  customValues: unknown;
  tagIds: string[];
  ownerMembershipId: string | null;
  archivedAt: Date | null;
  mergedIntoId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: companies.id,
  name: companies.name,
  domain: companies.domain,
  website: companies.website,
  industry: companies.industry,
  phone: companies.phone,
  address: companies.address,
  lifecycleStage: companies.lifecycleStage,
  customValues: companies.customValues,
  tagIds: companies.tagIds,
  ownerMembershipId: companies.ownerMembershipId,
  archivedAt: companies.archivedAt,
  mergedIntoId: companies.mergedIntoId,
  version: companies.version,
  createdAt: companies.createdAt,
  updatedAt: companies.updatedAt,
};

/** Fields whose old and new values may be audited (BR-AUD-003). The address is free text: changed, never its value. */
const STRUCTURED = ["name", "domain", "website", "industry", "phone", "lifecycleStage"] as const;
type EditableField = (typeof STRUCTURED)[number] | "address";

const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This company changed since you loaded it. Reload and try again.");

/** Rows the actor may see: everything, the owners in their scope, or a company shared with them (BR-TEN-037). */
const inScope = (scope: RecordScope): SQL | undefined => scope.condition(companies.ownerMembershipId, companies.id);

/** What a text search looks through. */
const searched = [sql`${companies.name}`, sql`${companies.domain}`];
const textSearch = (q: string): SQL => textMatch(q, searched).contains;

const sortColumn: Record<CompanySort, SQL> = {
  name: sql`lower(${companies.name})`,
  createdAt: sql`${companies.createdAt}`,
  updatedAt: sql`${companies.updatedAt}`,
};
/** The sort value as text for the cursor: timestamps at microsecond precision, names as compared. */
const sortValue: Record<CompanySort, SQL<string>> = {
  name: sql<string>`lower(${companies.name})`,
  createdAt: sql<string>`to_char(${companies.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  updatedAt: sql<string>`to_char(${companies.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

/**
 * Companies. Every statement runs in the workspace's unit of work, so RLS confines it to that workspace; visibility
 * follows the actor's scope, and a company outside it looks missing (404). Every change writes its audit entries in the
 * same transaction.
 */
@Injectable()
export class Companies {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(SavedViews) private readonly savedViews: SavedViews,
  ) {}

  async list(actor: Caller, query: ListCompaniesQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "name";
    const direction = query.direction ?? "asc";
    const status = query.status ?? "active";
    const filter = fingerprint({ sort, direction, status, owner: query.owner, q: query.q, lifecycleStage: query.lifecycleStage });
    const position = query.cursor
      ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) =>
          sort === "name" ? value.length <= 1000 : isInstant(value),
        )
      : undefined;
    const { rows, total } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await principalScope(tx, actor, "companies.read");
      // Unassigned companies are visible to Owner and Admin only; for others the filter matches nothing.
      if (query.owner === "unassigned" && !scope.all) return { rows: [], total: 0 };
      const key = sortColumn[sort];
      // The same conditions bound the page and the total, so the total counts only companies the viewer may see.
      const matching = and(
        eq(companies.workspaceId, actor.workspaceId),
        inScope(scope),
        query.owner === "unassigned"
          ? isNull(companies.ownerMembershipId)
          : query.owner
            ? eq(companies.ownerMembershipId, query.owner)
            : undefined,
        status === "active" ? isNull(companies.archivedAt) : status === "archived" ? isNotNull(companies.archivedAt) : undefined,
        query.lifecycleStage === "none"
          ? isNull(companies.lifecycleStage)
          : query.lifecycleStage
            ? eq(companies.lifecycleStage, query.lifecycleStage)
            : undefined,
        query.q
          ? textSearch(query.q)
          : undefined,
      );
      const after = position
        ? sort === "name"
          ? sql`(${key}, ${companies.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}, ${position.id}::uuid)`
          : sql`(${key}, ${companies.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${position.value}::timestamptz, ${position.id}::uuid)`
        : undefined;
      const order = direction === "asc" ? asc : desc;
      const rows = (await tx
        .select({ ...columns, position: sortValue[sort] })
        .from(companies)
        .where(and(matching, after))
        .orderBy(order(key), order(companies.id))
        .limit(limit + 1)
        .offset(query.page ? (query.page - 1) * limit : 0)) as Array<CompanyRow & { position: string }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(companies).where(matching);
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
    return describeFields(await this.database.run({ workspaceId: actor.workspaceId }, (tx) => companyQueryFields(tx, actor.workspaceId)));
  }

  /**
   * Visible companies matching a filter tree. The workspace, the viewer's scope and the archived rule are joined with AND
   * around the member's own conditions, which can therefore only narrow the answer (BR-ANL-003). `total` counts the
   * visible matches.
   */
  async query(actor: ActorContext, body: unknown) {
    const { query, compiled, rows, total, applied } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, compiled, matching, applied } = await this.plan(tx, actor, body);
      const found = (await tx
        .select({ ...columns, position: compiled.position })
        .from(companies)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)
        .offset(compiled.offset)) as Array<CompanyRow & { position: Array<string | null> }>;
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(companies).where(matching);
      return { query, compiled, rows: found, total: counted?.total ?? 0, applied };
    });
    return { data: await this.views(actor, rows.slice(0, query.limit)), nextCursor: compiled.nextCursor(rows), total, ...(applied ? { view: applied } : {}) };
  }

  /** One page of visible companies matching a list query, as the chosen fields' raw values (Data transfer BR-DAT-011). */
  async exportPage(actor: ActorContext, body: Record<string, unknown>, keys: readonly string[], cursor: string | null): Promise<ExportPage> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const { query, fields, compiled, matching } = await this.plan(tx, actor, { ...body, limit: filterLimits.pageSize, ...(cursor ? { cursor } : {}) });
      const found = (await tx
        .select({ id: companies.id, position: compiled.position, ...exportSelection(fields, keys) })
        .from(companies)
        .where(and(matching, compiled.after))
        .orderBy(...compiled.orderBy)
        .limit(compiled.fetch)) as Array<Record<string, unknown> & { id: string; position: Array<string | null> }>;
      const counted = cursor ? undefined : (await tx.select({ total: sql<number>`count(*)::int` }).from(companies).where(matching))[0];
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
    const fields = await companyQueryFields(tx, actor.workspaceId);
    const asked = parseQuery(fields, body);
    // A saved view is checked again here, and joined with AND inside the scope below (BR-CFG-011).
    const resolved = asked.viewId ? await this.savedViews.resolve(tx, actor, "COMPANY", asked.viewId, describeFields(fields)) : undefined;
    const query = resolved ? withView(asked, resolved) : asked;
    const scope = await recordScope(tx, actor, "companies.read");
    const { timezone } = await workspaceSettings(tx, actor.workspaceId);
    const compiled = compileQuery(fields, sql`${companies.id}`, query, {
      workspaceId: actor.workspaceId,
      timeZone: timezone,
      defaultSort: [{ field: "name", direction: "asc" }],
    });
    const matching = and(
      eq(companies.workspaceId, actor.workspaceId),
      inScope(scope),
      query.archived === "false" ? isNull(companies.archivedAt) : query.archived === "true" ? isNotNull(companies.archivedAt) : undefined,
      query.q ? textSearch(query.q) : undefined,
      compiled.where,
    );
    return { query, fields, compiled, matching, applied: resolved?.applied };
  }

  /**
   * At most `limit` visible active companies matching the text: those where it starts a field first, then the most
   * recently updated. No count, so a member never learns that there are others.
   */
  async search(actor: ActorContext, text: string, limit: number): Promise<SearchHit[]> {
    const match = textMatch(text, searched);
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "companies.read");
      return tx
        .select({ id: companies.id, title: companies.name, detail: companies.domain })
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), inScope(scope), isNull(companies.archivedAt), match.contains))
        .orderBy(desc(match.starts), desc(companies.updatedAt), asc(companies.id))
        .limit(limit);
    });
    return rows;
  }

  async get(actor: Caller, companyId: string) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await principalScope(tx, actor, "companies.read");
      const [found] = (await tx
        .select(columns)
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), eq(companies.id, companyId), inScope(scope)))) as CompanyRow[];
      if (!found) throw notFound();
      return found;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async create(actor: Caller, input: CreateCompanyInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => this.createIn(tx, actor, input));
    return { data: (await this.views(actor, [row]))[0] };
  }

  /**
   * `createCompany`'s rules and audit in the caller's transaction, which must carry the workspace's context. An import
   * passes its job ID, kept on the company and in the audit entry (Data transfer BR-DAT-009).
   */
  async createIn(tx: Transaction, actor: Caller, input: CreateCompanyInput, importJobId?: string): Promise<CompanyRow> {
    const caller = await currentCaller(tx, actor);
    // BR-CFG-013: a stage from the workspace's list, active for a new value.
    await assertOption(tx, actor.workspaceId, "LIFECYCLE_STAGE", input.lifecycleStage, "lifecycleStage");
    const fieldSet = await customFieldSet(tx, actor.workspaceId, "COMPANY");
    const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "create", enforceRequired: true });
    const newTags = (input.tagIds ?? []).map((id) => id.toLowerCase());
    await assertTags(tx, actor.workspaceId, newTags);
    const phone = await storedPhone(tx, actor.workspaceId, input.phone, input.phoneRegion);
    const owner = await chooseOwner(
      tx,
      caller,
      input.ownerMembershipId === undefined ? (isDelegated(caller) ? null : caller.membershipId) : input.ownerMembershipId,
      false,
      "company",
    );
    const [created] = (await tx
      .insert(companies)
      .values({
        workspaceId: actor.workspaceId,
        name: input.name,
        domain: input.domain ?? null,
        website: input.website ?? null,
        industry: input.industry ?? null,
        phone: phone === undefined ? null : phone,
        address: input.address ?? null,
        lifecycleStage: input.lifecycleStage ?? null,
        customValues: custom.stored,
        tagIds: newTags,
        ownerMembershipId: owner,
        importJobId: importJobId ?? null,
      })
      .returning(columns)) as CompanyRow[];
    if (!created) throw new Error("Insert returned no row.");
    const changes: Record<string, unknown> = { name: created.name, ownerMembershipId: created.ownerMembershipId };
    for (const field of ["domain", "website", "industry", "phone", "lifecycleStage"] as const) {
      if (created[field] !== null) changes[field] = created[field];
    }
    if (created.address !== null) changes.address = { changed: true };
    // Keys only, never values (TM-105).
    if (custom.changed.length) changes.customFields = custom.changed;
    if (newTags.length) changes.tagIds = newTags;
    if (importJobId) changes.importJobId = importJobId;
    await append(tx, auditActorOf(caller), { action: "company.created", entityType: "company", entityId: created.id, changes });
    if (!importJobId) await companyCreated(tx, { companyId: created.id, ownerMembershipId: created.ownerMembershipId }, eventActorOf(caller));
    return created;
  }

  async update(actor: Caller, companyId: string, input: UpdateCompanyInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      const current = await this.lockVisible(tx, caller, companyId);
      if (current.version !== input.expectedVersion) throw versionConflict();

      const next: Partial<Pick<typeof companies.$inferInsert, EditableField>> = {};
      if (input.name !== undefined && input.name !== current.name) next.name = input.name;
      for (const field of ["domain", "website", "industry", "address"] as const) {
        const value = input[field];
        if (value !== undefined && value !== current[field]) next[field] = value;
      }
      if (input.phone !== undefined) {
        const phone = await storedPhone(tx, actor.workspaceId, input.phone, input.phoneRegion);
        if (phone !== undefined && phone !== current.phone) next.phone = phone;
      }
      if (input.lifecycleStage !== undefined && input.lifecycleStage !== current.lifecycleStage) {
        // An archived stage the company already holds stays; a new one must be active (BR-CFG-013).
        await assertOption(tx, actor.workspaceId, "LIFECYCLE_STAGE", input.lifecycleStage, "lifecycleStage", current.lifecycleStage);
        next.lifecycleStage = input.lifecycleStage;
      }
      let customChanged: string[] = [];
      let customValues: Record<string, unknown> | undefined;
      if (input.customFields !== undefined) {
        const fieldSet = await customFieldSet(tx, actor.workspaceId, "COMPANY");
        const custom = await writeCustomValues(tx, actor.workspaceId, fieldSet, input.customFields, { mode: "update", stored: current.customValues, enforceRequired: true });
        if (custom.changed.length) {
          customChanged = custom.changed;
          customValues = custom.stored;
        }
      }
      let owner: string | null | undefined;
      if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== current.ownerMembershipId) {
        if (!(await principalScope(tx, caller, "companies.reassign")).allows(current.ownerMembershipId)) throw forbidden();
        owner = await chooseOwner(tx, caller, input.ownerMembershipId, current.ownerMembershipId === null, "company");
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
      if (fields.length === 0 && owner === undefined && customValues === undefined && tagIds === undefined) return current;

      const [updated] = (await tx
        .update(companies)
        .set({
          ...next,
          ...(customValues !== undefined ? { customValues } : {}),
          ...(tagIds !== undefined ? { tagIds } : {}),
          ...(owner !== undefined ? { ownerMembershipId: owner } : {}),
          version: current.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(companies.id, current.id))
        .returning(columns)) as CompanyRow[];
      if (!updated) throw notFound();
      if (fields.length || customChanged.length || tagIds !== undefined) {
        const changes: Record<string, unknown> = {};
        for (const field of fields) {
          changes[field] = field === "address" ? { changed: true } : { old: current[field], new: updated[field] };
        }
        if (customChanged.length) changes.customFields = customChanged;
        if (tagIds !== undefined) changes.tagIds = { old: current.tagIds, new: tagIds };
        await append(tx, auditActorOf(caller), { action: "company.updated", entityType: "company", entityId: current.id, changes });
      }
      if (owner !== undefined) {
        // BR-TEN-037: a share ends when the record changes owner.
        if (owner !== current.ownerMembershipId) await recordShareEnded(tx, caller.workspaceId, "COMPANY", [current.id]);
        await append(tx, auditActorOf(caller), {
          action: "company.reassigned",
          entityType: "company",
          entityId: current.id,
          changes: { ownerMembershipId: { old: current.ownerMembershipId, new: owner } },
        });
      }
      return updated;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async archive(actor: ActorContext, companyId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      if (!can(caller, "companies.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, companyId, "companies.archive");
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This company is already archived.");
      await tx
        .update(companies)
        .set({ archivedAt: sql`statement_timestamp()`, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(companies.id, current.id));
      await recordShareEnded(tx, caller.workspaceId, "COMPANY", [current.id]);
      await append(tx, member(caller), {
        action: "company.archived",
        entityType: "company",
        entityId: current.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  async restore(actor: ActorContext, companyId: string, expectedVersion: number) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await currentCaller(tx, actor);
      if (!can(caller, "companies.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, companyId, "companies.archive");
      if (current.version !== expectedVersion) throw versionConflict();
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This company is not archived.");
      // BR-CUS-025: a merged company comes back only through undo, which also returns what moved.
      if (current.mergedIntoId) throw apiError(409, "MERGED", "This company was merged into another. Undo the merge to bring it back.");
      const [restored] = (await tx
        .update(companies)
        .set({ archivedAt: null, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(companies.id, current.id))
        .returning(columns)) as CompanyRow[];
      if (!restored) throw notFound();
      await append(tx, member(caller), {
        action: "company.restored",
        entityType: "company",
        entityId: current.id,
        changes: { archived: { old: true, new: false } },
      });
      return restored;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  /**
   * Up to five visible, active companies whose domain equals the typed one or whose name starts with the typed name.
   * Hidden, archived and excluded companies are filtered in the query itself, so the answer is the same whether there
   * are no matches or only ones the viewer cannot see.
   */
  async duplicates(actor: ActorContext, query: FindDuplicateCompaniesQuery) {
    const name = query.name;
    const domain = query.domain === undefined ? null : hintDomain(query.domain);
    if (name === undefined && domain === null) return { data: [] };
    const nameMatch = name === undefined ? sql`false` : sql`${companies.name} ilike ${prefixPattern(name)}`;
    // `is true`, not `=` alone: a company without a domain compares as null, which would sort first under DESC.
    const domainMatch = domain === null ? sql`false` : sql`(${companies.domain} = ${domain}) is true`;
    // Domain matches, then exact names, then the most recently updated. Only real conditions are sorted on, because
    // PostgreSQL refuses a constant such as `false` in ORDER BY.
    const ranking = [
      ...(domain === null ? [] : [desc(domainMatch)]),
      ...(name === undefined ? [] : [desc(sql`lower(${companies.name}) = lower(${name})`)]),
    ];
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "companies.read");
      return tx
        .select({
          id: companies.id,
          name: companies.name,
          domain: companies.domain,
          byName: sql<boolean>`${nameMatch}`,
          byDomain: sql<boolean>`${domainMatch}`,
        })
        .from(companies)
        .where(
          and(
            eq(companies.workspaceId, actor.workspaceId),
            isNull(companies.archivedAt),
            inScope(scope),
            query.excludeId ? ne(companies.id, query.excludeId) : undefined,
            or(nameMatch, domainMatch),
          ),
        )
        .orderBy(...ranking, desc(companies.updatedAt), asc(companies.id))
        .limit(duplicateHintLimit);
    });
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        domain: row.domain,
        matchedOn: [...(row.byName ? (["name"] as const) : []), ...(row.byDomain ? (["domain"] as const) : [])],
      })),
    };
  }

  /** Locks a company the caller may see (and so edit, archive within role rights), or 404. */
  private async lockVisible(tx: Transaction, caller: Caller, companyId: string, permission: Permission = "companies.update"): Promise<CompanyRow> {
    const scope = await principalScope(tx, caller, permission);
    const [row] = (await tx
      .select(columns)
      .from(companies)
      .where(and(eq(companies.workspaceId, caller.workspaceId), eq(companies.id, companyId), inScope(scope)))
      .for("update")) as CompanyRow[];
    if (!row) {
      // BR-TEN-037: a company the caller can open (a share, say) but this permission does not reach is refused, not hidden.
      const readable = await principalScope(tx, caller, "companies.read");
      const [seen] = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(and(eq(companies.workspaceId, caller.workspaceId), eq(companies.id, companyId), inScope(readable)));
      throw seen ? forbidden() : notFound();
    }
    return row;
  }

  private async views(actor: Caller, rows: CompanyRow[]): Promise<CompanyView[]> {
    const fieldSet = rows.length ? await this.database.run({ workspaceId: actor.workspaceId }, (tx) => customFieldSet(tx, actor.workspaceId, "COMPANY")) : null;
    const owners = isDelegated(actor)
      ? undefined
      : await this.members.describeMembers(
          actor,
          rows.flatMap((row) => (row.ownerMembershipId ? [row.ownerMembershipId] : [])),
        );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      domain: row.domain,
      website: row.website,
      industry: row.industry,
      phone: row.phone,
      address: row.address,
      lifecycleStage: row.lifecycleStage,
      customFields: fieldSet ? readCustomValues(fieldSet, row.customValues) : {},
      tagIds: row.tagIds,
      ownerMembershipId: row.ownerMembershipId,
      ownerName: row.ownerMembershipId && owners ? (owners.get(row.ownerMembershipId)?.name ?? "Unknown member") : null,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      mergedIntoId: row.mergedIntoId,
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
