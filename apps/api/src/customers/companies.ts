import { Inject, Injectable } from "@nestjs/common";
import {
  normalizePhone,
  type CompanySort,
  type CreateCompanyInput,
  type ListCompaniesQuery,
  type UpdateCompanyInput,
} from "@folio/contracts/customers";
import { companies } from "@folio/database/schema/customers";
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import {
  MemberDirectory,
  assertActiveMember,
  can,
  resolveActor,
  visibilityScope,
  workspaceSettings,
  type ActorContext,
  type VisibilityScope,
} from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";

const DEFAULT_PAGE = 25;

/** A company as the API returns it (docs/openapi/modules/customers/schemas.yaml#/Company). */
export interface CompanyView {
  id: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  phone: string | null;
  address: string | null;
  ownerMembershipId: string | null;
  ownerName: string | null;
  archivedAt: string | null;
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
  ownerMembershipId: string | null;
  archivedAt: Date | null;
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
  ownerMembershipId: companies.ownerMembershipId,
  archivedAt: companies.archivedAt,
  version: companies.version,
  createdAt: companies.createdAt,
  updatedAt: companies.updatedAt,
};

/** Fields whose old and new values may be audited (BR-AUD-003). The address is free text: changed, never its value. */
const STRUCTURED = ["name", "domain", "website", "industry", "phone"] as const;
type EditableField = (typeof STRUCTURED)[number] | "address";

const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This company changed since you loaded it. Reload and try again.");

/** Rows the actor may see: Owner and Admin everything; others only owners in their scope (domain model §4). */
const inScope = (scope: VisibilityScope): SQL | undefined =>
  scope.all ? undefined : inArray(companies.ownerMembershipId, scope.membershipIds);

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

/** `%`, `_` and `\` match literally (AC-CUS-024 rule, BR-ANL-006). */
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Companies (Customers REQ-CUS-001, 004, 005, 007, 008). Every statement runs in the workspace's unit of work, so RLS
 * confines it to that workspace; visibility follows the actor's scope, and a company outside it looks missing (404).
 * Every change writes its audit entries in the same transaction (REQ-CUS-008).
 */
@Injectable()
export class Companies {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext, query: ListCompaniesQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "name";
    const direction = query.direction ?? "asc";
    const status = query.status ?? "active";
    const filter = fingerprint({ sort, direction, status, owner: query.owner, q: query.q });
    const position = query.cursor
      ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) =>
          sort === "name" ? value.length <= 1000 : isInstant(value),
        )
      : undefined;
    const { rows, total } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await visibilityScope(tx, actor);
      // Unassigned companies are visible to Owner and Admin only (AC-CUS-015); for others the filter matches nothing.
      if (query.owner === "unassigned" && !scope.all) return { rows: [], total: 0 };
      const key = sortColumn[sort];
      // The same conditions bound the page and the total, so the total counts only companies the viewer may see
      // (D57, AC-CUS-032).
      const matching = and(
        eq(companies.workspaceId, actor.workspaceId),
        inScope(scope),
        query.owner === "unassigned"
          ? isNull(companies.ownerMembershipId)
          : query.owner
            ? eq(companies.ownerMembershipId, query.owner)
            : undefined,
        status === "active" ? isNull(companies.archivedAt) : status === "archived" ? isNotNull(companies.archivedAt) : undefined,
        query.q
          ? or(sql`${companies.name} ilike ${likePattern(query.q)}`, sql`${companies.domain} ilike ${likePattern(query.q)}`)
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

  async get(actor: ActorContext, companyId: string) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await visibilityScope(tx, actor);
      const [found] = (await tx
        .select(columns)
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), eq(companies.id, companyId), inScope(scope)))) as CompanyRow[];
      if (!found) throw notFound();
      return found;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async create(actor: ActorContext, input: CreateCompanyInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const phone = await this.phone(tx, actor.workspaceId, input.phone, input.phoneRegion);
      const owner = await this.chooseOwner(tx, caller, input.ownerMembershipId === undefined ? caller.membershipId : input.ownerMembershipId, false);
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
          ownerMembershipId: owner,
        })
        .returning(columns)) as CompanyRow[];
      if (!created) throw new Error("Insert returned no row.");
      const changes: Record<string, unknown> = { name: created.name, ownerMembershipId: created.ownerMembershipId };
      for (const field of ["domain", "website", "industry", "phone"] as const) {
        if (created[field] !== null) changes[field] = created[field];
      }
      if (created.address !== null) changes.address = { changed: true };
      await append(tx, member(caller), { action: "company.created", entityType: "company", entityId: created.id, changes });
      return created;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async update(actor: ActorContext, companyId: string, input: UpdateCompanyInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockVisible(tx, caller, companyId);
      if (current.version !== input.expectedVersion) throw versionConflict();

      const next: Partial<Pick<typeof companies.$inferInsert, EditableField>> = {};
      if (input.name !== undefined && input.name !== current.name) next.name = input.name;
      for (const field of ["domain", "website", "industry", "address"] as const) {
        const value = input[field];
        if (value !== undefined && value !== current[field]) next[field] = value;
      }
      if (input.phone !== undefined) {
        const phone = await this.phone(tx, actor.workspaceId, input.phone, input.phoneRegion);
        if (phone !== undefined && phone !== current.phone) next.phone = phone;
      }
      let owner: string | null | undefined;
      if (input.ownerMembershipId !== undefined && input.ownerMembershipId !== current.ownerMembershipId) {
        if (!can(caller.role, "companies.reassign")) throw forbidden();
        owner = await this.chooseOwner(tx, caller, input.ownerMembershipId, current.ownerMembershipId === null);
      }
      const fields = Object.keys(next) as EditableField[];
      if (fields.length === 0 && owner === undefined) return current;

      const [updated] = (await tx
        .update(companies)
        .set({
          ...next,
          ...(owner !== undefined ? { ownerMembershipId: owner } : {}),
          version: current.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(companies.id, current.id))
        .returning(columns)) as CompanyRow[];
      if (!updated) throw notFound();
      if (fields.length) {
        const changes: Record<string, unknown> = {};
        for (const field of fields) {
          changes[field] = field === "address" ? { changed: true } : { old: current[field], new: updated[field] };
        }
        await append(tx, member(caller), { action: "company.updated", entityType: "company", entityId: current.id, changes });
      }
      if (owner !== undefined) {
        await append(tx, member(caller), {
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
      const caller = await this.caller(tx, actor);
      if (!can(caller.role, "companies.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, companyId);
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This company is already archived.");
      await tx
        .update(companies)
        .set({ archivedAt: sql`statement_timestamp()`, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(companies.id, current.id));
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
      const caller = await this.caller(tx, actor);
      if (!can(caller.role, "companies.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, companyId);
      if (current.version !== expectedVersion) throw versionConflict();
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This company is not archived.");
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

  /** Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const current = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** Locks a company the caller may see (and so edit, archive within role rights), or 404. */
  private async lockVisible(tx: Transaction, caller: ActorContext, companyId: string): Promise<CompanyRow> {
    const scope = await visibilityScope(tx, caller);
    const [row] = (await tx
      .select(columns)
      .from(companies)
      .where(and(eq(companies.workspaceId, caller.workspaceId), eq(companies.id, companyId), inScope(scope)))
      .for("update")) as CompanyRow[];
    if (!row) throw notFound();
    return row;
  }

  /**
   * BR-CUS-015 and REQ-CUS-004: who may own a company the caller creates or reassigns. `null` unassigns (Owner and
   * Admin only). Nobody assigns an unassigned company to themselves (AC-CUS-017). A Rep only names themselves; a
   * Manager chooses members in scope (403 otherwise); every chosen member must be active (400).
   */
  private async chooseOwner(tx: Transaction, caller: ActorContext, owner: string | null, wasUnassigned: boolean) {
    const ownerAdmin = caller.role === "OWNER" || caller.role === "ADMIN";
    if (owner === null) {
      if (!ownerAdmin) throw forbidden("Only Owners and Admins can leave a company unassigned.");
      return null;
    }
    if (owner === caller.membershipId) {
      if (wasUnassigned) throw forbidden("You can't assign an unassigned company to yourself. Ask another Owner or Admin.");
      return owner;
    }
    if (caller.role === "REP") throw forbidden("You can only create companies that you own.");
    await assertActiveMember(tx, caller, owner, caller.role === "MANAGER" ? { inScopeOf: caller } : {});
    return owner;
  }

  /**
   * BR-CUS-013: E.164 or null; `undefined` when the input is absent. A number without a leading + is read in the
   * region chosen in the input, else the workspace's default phone region; otherwise it is rejected (400).
   */
  private async phone(tx: Transaction, workspaceId: string, input: string | null | undefined, region: string | undefined) {
    if (input === undefined) return undefined;
    const fallback = region ?? (input?.trim().startsWith("+") ? null : (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion);
    const result = normalizePhone(input, fallback);
    if (!result.ok) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { phone: result.message });
    return result.e164;
  }

  private async views(actor: ActorContext, rows: CompanyRow[]): Promise<CompanyView[]> {
    const owners = await this.members.describeMembers(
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
      ownerMembershipId: row.ownerMembershipId,
      ownerName: row.ownerMembershipId ? (owners.get(row.ownerMembershipId)?.name ?? "Unknown member") : null,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
