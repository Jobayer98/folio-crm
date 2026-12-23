import { Inject, Injectable } from "@nestjs/common";
import { FilterProblem, checkFilter, isGroup, type FieldDescriptor, type FilterGroup, type FilterNode, type RecordQuery, type SortKey } from "@folio/contracts/analytics";
import {
  viewsPerMember,
  type CreateSavedViewInput,
  type CustomFieldEntity,
  type UpdateSavedViewInput,
  type ViewVisibility,
} from "@folio/contracts/customization";
import { customFieldDefinitions, memberViewDefaults, savedViews } from "@folio/database/schema/customization";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, Participants, apiError, defineKind, notFound, type Transaction } from "../platform/public.js";
import { can, isAdministrator, resolveActor, teamNames, teamsOf, type ActorContext } from "../tenancy/public.js";
import type { AppliedView, SavedViewView, ViewProblem } from "./types.js";

type ViewRow = typeof savedViews.$inferSelect;
type Caller = ActorContext;

/**
 * The fields a list offers for one entity, as its owner publishes them (Platform §11). Owners register one per entity
 * (leads, contacts, companies, deals) so Customization can check a view against what the list accepts today.
 */
export interface ViewEntity {
  entity: CustomFieldEntity;
  fields(tx: Transaction, workspaceId: string): Promise<FieldDescriptor[]>;
}
export const ViewEntities = defineKind<ViewEntity>("view-entity", { owner: "customization" });

const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This view changed since you loaded it. Reload and try again.");
const nameTaken = () => apiError(409, "VIEW_EXISTS", "You already have a view with this name for this list.", { name: "Use a name none of your views for this list has." });

/** What a stored view still means against today's fields (BR-CFG-011). */
interface Checked {
  filter: FilterGroup | undefined;
  columns: string[];
  sort: SortKey | null;
  problems: ViewProblem[];
}

/**
 * Saved views and default views (BR-CFG-010 to BR-CFG-012). A view stores a filter tree, never SQL, and is checked
 * again every time it is listed or applied; a list applies it inside the owner's own scope, so a view never widens
 * what the viewer may see.
 */
@Injectable()
export class SavedViews {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /** `listSavedViews`: the views of one entity the caller may use, by name, each checked against today's fields. */
  async list(actor: ActorContext, entity: CustomFieldEntity): Promise<SavedViewView[]> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const teams = await teamsOf(tx, caller);
      const rows = await tx
        .select()
        .from(savedViews)
        .where(and(eq(savedViews.workspaceId, caller.workspaceId), eq(savedViews.entity, entity), visibleTo(caller, teams.map((team) => team.id))))
        .orderBy(asc(sql`lower(${savedViews.name})`), asc(savedViews.id));
      const [preferred] = await tx
        .select({ id: memberViewDefaults.savedViewId })
        .from(memberViewDefaults)
        .where(
          and(
            eq(memberViewDefaults.workspaceId, caller.workspaceId),
            eq(memberViewDefaults.membershipId, caller.membershipId),
            eq(memberViewDefaults.entity, entity),
          ),
        );
      const fields = await this.fields(tx, caller.workspaceId, entity);
      const names = await teamNames(tx, caller.workspaceId, rows.flatMap((row) => (row.teamId ? [row.teamId] : [])));
      const out: SavedViewView[] = [];
      for (const row of rows) {
        const checked = await check(tx, caller.workspaceId, entity, fields, row);
        out.push(view(row, caller, checked, names, row.id === preferred?.id));
      }
      return out;
    });
  }

  /** `createSavedView`: checked against today's fields; at most 50 per member; names unique per member and list. */
  async create(actor: ActorContext, input: CreateSavedViewInput): Promise<SavedViewView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      await mayShare(tx, caller, input.visibility, input.teamId);
      const fields = await this.fields(tx, caller.workspaceId, input.entity);
      const saved = valid(fields, input.filter, input.columns ?? [], input.sort ?? null);
      // One writer per member, so the limit and the name check hold under concurrency.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`customization:views:${caller.membershipId}`}, 0))`);
      const [counted] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(savedViews)
        .where(and(eq(savedViews.workspaceId, caller.workspaceId), eq(savedViews.createdByMembershipId, caller.membershipId)));
      if ((counted?.total ?? 0) >= viewsPerMember) {
        throw apiError(409, "VIEW_LIMIT", `You can have at most ${viewsPerMember} views. Delete one you no longer use.`);
      }
      if (await this.named(tx, caller, input.entity, input.name)) throw nameTaken();
      const [created] = await tx
        .insert(savedViews)
        .values({
          workspaceId: caller.workspaceId,
          entity: input.entity,
          name: input.name,
          filter: saved.filter ?? null,
          columns: saved.columns,
          sort: saved.sort,
          visibility: input.visibility,
          teamId: input.visibility === "TEAM" ? (input.teamId ?? null) : null,
          createdByMembershipId: caller.membershipId,
        })
        .returning();
      if (!created) throw new Error("The view was not created.");
      if (created.visibility !== "PRIVATE") {
        await audit(tx, caller, "saved-view.created", created, { name: created.name, entity: created.entity, visibility: created.visibility, teamId: created.teamId });
      }
      const names = await teamNames(tx, caller.workspaceId, created.teamId ? [created.teamId] : []);
      return view(created, caller, { ...saved, problems: [] }, names, false);
    });
  }

  /**
   * `updateSavedView`: by its creator, or by an Owner or Admin when it is shared. A new filter, columns or sort is
   * checked like a new view; unchanged values write nothing. Shared views are audited, with changed keys only.
   */
  async update(actor: ActorContext, viewId: string, input: UpdateSavedViewInput): Promise<SavedViewView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const row = await this.editable(tx, caller, viewId, input.expectedVersion);
      const visibility = input.visibility ?? row.visibility;
      const teamId = visibility === "TEAM" ? (input.teamId === undefined ? row.teamId : input.teamId) : null;
      if (visibility === "TEAM" && !teamId) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { teamId: "Choose a team for a team view, and only then." });
      }
      // Owners and Admins keep any shared view in order; its creator changes it only while they could still share it so.
      const sameAudience = visibility === row.visibility && teamId === row.teamId;
      if (!sameAudience || !can(caller, "customization.manage")) await mayShare(tx, caller, visibility, teamId ?? undefined);
      const fields = await this.fields(tx, caller.workspaceId, row.entity);
      const values: Partial<typeof savedViews.$inferInsert> = {};
      const changed: string[] = [];
      if (input.name !== undefined && input.name !== row.name) {
        const other = await this.named(tx, { ...caller, membershipId: row.createdByMembershipId }, row.entity, input.name);
        if (other && other.id !== row.id) throw nameTaken();
        values.name = input.name;
        changed.push("name");
      }
      if (input.filter !== undefined || input.columns !== undefined || input.sort !== undefined) {
        const saved = valid(
          fields,
          input.filter === undefined ? (row.filter ?? undefined) : input.filter,
          input.columns ?? row.columns,
          input.sort === undefined ? row.sort : input.sort,
        );
        if (JSON.stringify(saved.filter ?? null) !== JSON.stringify(row.filter ?? null)) {
          values.filter = saved.filter ?? null;
          changed.push("filter");
        }
        if (JSON.stringify(saved.columns) !== JSON.stringify(row.columns)) {
          values.columns = saved.columns;
          changed.push("columns");
        }
        if (JSON.stringify(saved.sort) !== JSON.stringify(row.sort)) {
          values.sort = saved.sort;
          changed.push("sort");
        }
      }
      if (visibility !== row.visibility) {
        values.visibility = visibility;
        changed.push("visibility");
      }
      if (teamId !== row.teamId) {
        values.teamId = teamId;
        changed.push("teamId");
      }
      let updated = row;
      if (changed.length > 0) {
        const [written] = await tx
          .update(savedViews)
          .set({ ...values, version: sql`${savedViews.version} + 1`, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(savedViews.workspaceId, row.workspaceId), eq(savedViews.id, row.id)))
          .returning();
        if (!written) throw notFound();
        updated = written;
        if (row.visibility !== "PRIVATE" || updated.visibility !== "PRIVATE") {
          await audit(tx, caller, "saved-view.updated", updated, {
            changed,
            ...(changed.includes("name") ? { name: { old: row.name, new: updated.name } } : {}),
            ...(changed.includes("visibility") ? { visibility: { old: row.visibility, new: updated.visibility } } : {}),
            ...(changed.includes("teamId") ? { teamId: { old: row.teamId, new: updated.teamId } } : {}),
          });
        }
      }
      const checked = await check(tx, caller.workspaceId, updated.entity, fields, updated);
      const names = await teamNames(tx, caller.workspaceId, updated.teamId ? [updated.teamId] : []);
      return view(updated, caller, checked, names, await this.isDefault(tx, caller, updated));
    });
  }

  /** `deleteSavedView`: members who chose it as their default fall back to the built-in list. Shared views are audited. */
  async delete(actor: ActorContext, viewId: string, expectedVersion: number): Promise<void> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const row = await this.editable(tx, caller, viewId, expectedVersion);
      await tx.delete(savedViews).where(and(eq(savedViews.workspaceId, row.workspaceId), eq(savedViews.id, row.id)));
      if (row.visibility !== "PRIVATE") {
        await audit(tx, caller, "saved-view.deleted", row, { name: row.name, entity: row.entity, visibility: row.visibility });
      }
    });
  }

  /** `setDefaultView`: one of the views the caller may use for the entity, or null for the built-in list. */
  async setDefault(actor: ActorContext, entity: CustomFieldEntity, savedViewId: string | null): Promise<{ entity: CustomFieldEntity; savedViewId: string | null }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const key = and(
        eq(memberViewDefaults.workspaceId, caller.workspaceId),
        eq(memberViewDefaults.membershipId, caller.membershipId),
        eq(memberViewDefaults.entity, entity),
      );
      if (savedViewId === null) {
        await tx.delete(memberViewDefaults).where(key);
        return { entity, savedViewId: null };
      }
      const row = await this.visible(tx, caller, savedViewId);
      if (row.entity !== entity) throw notFound();
      await tx
        .insert(memberViewDefaults)
        .values({ workspaceId: caller.workspaceId, membershipId: caller.membershipId, entity, savedViewId: row.id })
        .onConflictDoUpdate({
          target: [memberViewDefaults.workspaceId, memberViewDefaults.membershipId, memberViewDefaults.entity],
          set: { savedViewId: row.id, updatedAt: sql`statement_timestamp()` },
        });
      return { entity, savedViewId: row.id };
    });
  }

  /**
   * `SavedViews.resolve` for the owners' list operations (Customization §H): a view the actor may use for this entity,
   * checked against `fields`, the owner's fields in this unit of work. A view that needs attention brings no filter and
   * no sort, so the list shows the default list rather than part of the view. 404 for a view the actor may not use.
   */
  async resolve(tx: Transaction, actor: ActorContext, entity: CustomFieldEntity, viewId: string, fields: readonly FieldDescriptor[]) {
    const row = await this.visible(tx, actor, viewId);
    if (row.entity !== entity) throw notFound();
    const checked = await check(tx, actor.workspaceId, entity, fields, row);
    const applied: AppliedView = { id: row.id, name: row.name, needsAttention: checked.problems.length > 0, problems: checked.problems };
    return applied.needsAttention ? { applied, filter: undefined, sort: null } : { applied, filter: checked.filter, sort: checked.sort };
  }

  private async fields(tx: Transaction, workspaceId: string, entity: CustomFieldEntity) {
    const registration = this.participants.list(ViewEntities).find((entry) => entry.impl.entity === entity);
    if (!registration) throw new Error(`No list fields for ${entity}.`);
    return registration.impl.fields(tx, workspaceId);
  }

  private async named(tx: Transaction, creator: Pick<Caller, "workspaceId" | "membershipId">, entity: CustomFieldEntity, name: string) {
    const [found] = await tx
      .select({ id: savedViews.id })
      .from(savedViews)
      .where(
        and(
          eq(savedViews.workspaceId, creator.workspaceId),
          eq(savedViews.createdByMembershipId, creator.membershipId),
          eq(savedViews.entity, entity),
          sql`lower(${savedViews.name}) = lower(${name})`,
        ),
      );
    return found;
  }

  private async visible(tx: Transaction, actor: ActorContext, viewId: string): Promise<ViewRow> {
    const teams = await teamsOf(tx, actor);
    const [row] = await tx
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.workspaceId, actor.workspaceId), eq(savedViews.id, viewId), visibleTo(actor, teams.map((team) => team.id))));
    if (!row) throw notFound();
    return row;
  }

  /** The creator's view, or a shared one for an Owner or Admin; anything else looks missing unless the caller can see it. */
  private async editable(tx: Transaction, caller: Caller, viewId: string, expectedVersion: number): Promise<ViewRow> {
    const [row] = await tx
      .select()
      .from(savedViews)
      .where(and(eq(savedViews.workspaceId, caller.workspaceId), eq(savedViews.id, viewId)))
      .for("update");
    if (!row) throw notFound();
    const mine = row.createdByMembershipId === caller.membershipId;
    const admin = row.visibility !== "PRIVATE" && isAdministrator(caller);
    if (!mine && !admin) {
      // A private view of someone else stays hidden; a shared one the caller can see is refused plainly.
      const teams = await teamsOf(tx, caller);
      const seen = row.visibility === "WORKSPACE" || (row.visibility === "TEAM" && teams.some((team) => team.id === row.teamId));
      if (!seen) throw notFound();
      throw apiError(403, "FORBIDDEN", "Only the person who created this view, or an owner or admin, can change it.");
    }
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private async isDefault(tx: Transaction, caller: Caller, row: ViewRow) {
    const [found] = await tx
      .select({ id: memberViewDefaults.savedViewId })
      .from(memberViewDefaults)
      .where(
        and(
          eq(memberViewDefaults.workspaceId, caller.workspaceId),
          eq(memberViewDefaults.membershipId, caller.membershipId),
          eq(memberViewDefaults.entity, row.entity),
        ),
      );
    return found?.id === row.id;
  }
}

/** Own views, workspace views, and team views of the caller's teams (BR-CFG-010). */
function visibleTo(actor: Pick<ActorContext, "membershipId">, teamIds: string[]) {
  return or(
    eq(savedViews.createdByMembershipId, actor.membershipId),
    eq(savedViews.visibility, "WORKSPACE"),
    teamIds.length > 0 ? and(eq(savedViews.visibility, "TEAM"), inArray(savedViews.teamId, teamIds)) : undefined,
  );
}

/** Team views need `views.share` and one of the caller's own teams; workspace views need `customization.manage`. */
async function mayShare(tx: Transaction, caller: Caller, visibility: ViewVisibility, teamId: string | undefined) {
  if (visibility === "WORKSPACE" && !can(caller, "customization.manage")) {
    throw apiError(403, "FORBIDDEN", "Only owners and admins can share a view with the whole workspace.");
  }
  if (visibility === "TEAM") {
    if (!can(caller, "views.share")) throw apiError(403, "FORBIDDEN", "Only owners, admins and managers can share a view with a team.");
    const teams = await teamsOf(tx, caller);
    if (!teams.some((team) => team.id === teamId?.toLowerCase())) throw apiError(403, "FORBIDDEN", "Share a view only with a team you belong to.");
  }
}

const invalidFilter = (path: string, message: string) =>
  apiError(400, "INVALID_FILTER", "This view can't be saved. Check its filter, columns and sort.", { [path]: message });

/** A new filter, columns and sort, or 400 `INVALID_FILTER` naming the first part that today's fields refuse. */
function valid(fields: readonly FieldDescriptor[], filter: unknown, columns: readonly string[], sort: { field: string; direction: "asc" | "desc" } | null) {
  let checked: FilterGroup | undefined;
  if (filter !== undefined && filter !== null) {
    try {
      checked = checkFilter(filter, fields);
    } catch (error) {
      if (!(error instanceof FilterProblem)) throw error;
      throw invalidFilter(error.path, error.message);
    }
  }
  const keys = new Set(fields.map((field) => field.key));
  columns.forEach((key, index) => {
    if (!keys.has(key)) throw invalidFilter(`columns[${index}]`, "This column is not available.");
  });
  if (sort && !fields.some((field) => field.key === sort.field && field.sortable)) throw invalidFilter("sort.field", "This field can't be sorted.");
  return { filter: checked, columns: [...columns], sort: sort ? { field: sort.field, direction: sort.direction } : null };
}

/**
 * A stored view against today's fields: the parts that no longer hold, each with its path, and for a field that is
 * gone, its label when Customization still knows it (an archived custom field). Nothing is repaired.
 */
async function check(tx: Transaction, workspaceId: string, entity: CustomFieldEntity, fields: readonly FieldDescriptor[], row: ViewRow): Promise<Checked> {
  const problems: ViewProblem[] = [];
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const missing = new Set<string>();
  const walk = (node: FilterNode) => {
    if (isGroup(node)) {
      for (const child of node.children ?? []) walk(child);
    } else if (typeof node?.field === "string" && !byKey.get(node.field)?.filterable) {
      missing.add(node.field);
    }
  };
  if (row.filter && typeof row.filter === "object") walk(row.filter as FilterNode);
  row.columns.forEach((key) => {
    if (!byKey.has(key)) missing.add(key);
  });
  if (row.sort && !byKey.get(row.sort.field)?.sortable) missing.add(row.sort.field);
  const labels = await goneLabels(tx, workspaceId, entity, [...missing]);
  const named = (key: string) => labels.get(key) ?? key;

  let filter: FilterGroup | undefined;
  if (row.filter) {
    try {
      filter = checkFilter(row.filter, fields);
    } catch (error) {
      if (!(error instanceof FilterProblem)) throw error;
      const gone = [...missing].find((key) => !byKey.has(key) || !byKey.get(key)?.filterable);
      problems.push(
        gone
          ? { path: error.path, field: gone, message: `The field ${named(gone)} is no longer available.` }
          : { path: error.path, message: error.message },
      );
    }
  }
  row.columns.forEach((key, index) => {
    if (!byKey.has(key)) problems.push({ path: `columns[${index}]`, field: key, message: `The column ${named(key)} is no longer available.` });
  });
  let sort: SortKey | null = row.sort;
  if (row.sort && !byKey.get(row.sort.field)?.sortable) {
    problems.push({ path: "sort.field", field: row.sort.field, message: `The field ${named(row.sort.field)} can no longer be sorted.` });
    sort = null;
  }
  return { filter, columns: row.columns.filter((key) => byKey.has(key)), sort, problems };
}

/** Labels of custom fields (`custom.<key>`) that lists no longer offer, such as archived ones. */
async function goneLabels(tx: Transaction, workspaceId: string, entity: CustomFieldEntity, keys: string[]) {
  const custom = keys.filter((key) => key.startsWith("custom.")).map((key) => key.slice("custom.".length));
  if (custom.length === 0) return new Map<string, string>();
  const rows = await tx
    .select({ key: customFieldDefinitions.key, label: customFieldDefinitions.label })
    .from(customFieldDefinitions)
    .where(
      and(eq(customFieldDefinitions.workspaceId, workspaceId), eq(customFieldDefinitions.entity, entity), inArray(customFieldDefinitions.key, custom)),
    );
  return new Map(rows.map((row) => [`custom.${row.key}`, row.label]));
}

function view(row: ViewRow, caller: Caller, checked: Checked, names: Map<string, string>, isDefault: boolean): SavedViewView {
  const mine = row.createdByMembershipId === caller.membershipId;
  return {
    id: row.id,
    entity: row.entity,
    name: row.name,
    ...(row.filter ? { filter: row.filter } : {}),
    columns: row.columns,
    ...(row.sort ? { sort: row.sort } : {}),
    visibility: row.visibility,
    teamId: row.teamId,
    teamName: row.teamId ? (names.get(row.teamId) ?? null) : null,
    mine,
    canEdit: mine || (row.visibility !== "PRIVATE" && isAdministrator(caller)),
    isDefault,
    needsAttention: checked.problems.length > 0,
    problems: checked.problems,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function audit(tx: Transaction, caller: Caller, action: string, row: ViewRow, changes: Record<string, unknown>) {
  await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
    action,
    entityType: "saved-view",
    entityId: row.id,
    changes,
  });
}

async function member(tx: Transaction, actor: ActorContext): Promise<Caller> {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  return caller;
}

/**
 * A list query with a resolved view applied: the view's filter joined with AND to the request's, and the view's sort
 * when the request names none. A view that needs attention adds nothing.
 */
export function withView(query: RecordQuery, resolved: { filter: FilterGroup | undefined; sort: SortKey | null }): RecordQuery {
  const filter = resolved.filter ? (query.filter ? { op: "and" as const, children: [resolved.filter, query.filter] } : resolved.filter) : query.filter;
  const sort = query.sort.length > 0 ? query.sort : resolved.sort ? [resolved.sort] : [];
  return { ...query, filter, sort };
}
