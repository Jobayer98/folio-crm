import { Inject, Injectable } from "@nestjs/common";
import { tagsPerWorkspace, type CreateTagInput, type ListTagsQuery, type UpdateTagInput } from "@folio/contracts/customization";
import { tags } from "@folio/database/schema/customization";
import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, Participants, apiError, defineKind, notFound, type QueryField, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import type { TagView } from "./types.js";

type TagRow = typeof tags.$inferSelect;
type Caller = { workspaceId: string; membershipId: string };

/**
 * How many of an owner's records carry each tag, for the Tags settings (Customization §J). Owners register one each
 * (leads, contacts, companies, deals); the counts span the workspace, not one member's scope.
 */
export interface TagUsage {
  count(tx: Transaction, workspaceId: string, tagIds: readonly string[]): Promise<Map<string, number>>;
}
export const TagUsages = defineKind<TagUsage>("tag-usage", { owner: "customization" });

const forbidden = () => apiError(403, "FORBIDDEN", "Only owners, admins and managers can change tags.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This tag changed since you loaded it. Reload and try again.");
const nameTaken = () => apiError(409, "TAG_EXISTS", "An active tag already has this name.", { name: "Use a name no other active tag has." });

/** Tags (BR-CFG-009). Any member reads them; creating, renaming, recolouring and archiving need `tags.manage`. */
@Injectable()
export class Tags {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /**
   * `listTags`: active tags by name, archived ones after them when asked for. `q` matches names containing it. Members
   * who manage tags also get how many records carry each; for others `records` is null.
   */
  async list(actor: ActorContext, query: ListTagsQuery): Promise<TagView[]> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conditions: SQL[] = [eq(tags.workspaceId, actor.workspaceId)];
      if (!query.includeArchived) conditions.push(isNull(tags.archivedAt));
      if (query.q) conditions.push(sql`${tags.name} ilike ${`%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`);
      const rows = await tx
        .select()
        .from(tags)
        .where(and(...conditions))
        .orderBy(sql`${tags.archivedAt} is not null`, asc(sql`lower(${tags.name})`), asc(tags.id));
      const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
      const counts = can(caller.role, "tags.manage") ? await this.usage(tx, actor.workspaceId, rows.map((row) => row.id)) : null;
      return rows.map((row) => view(row, counts ? (counts.get(row.id) ?? 0) : null));
    });
  }

  /** `createTag`: a new active tag. The name is unique among active tags, case-insensitive. Audited. */
  async create(actor: ActorContext, input: CreateTagInput): Promise<TagView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      // One writer at a time per workspace, so the limit and the name check hold under concurrency.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`customization:tags:${caller.workspaceId}`}, 0))`);
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(tags).where(eq(tags.workspaceId, caller.workspaceId));
      if ((counted?.total ?? 0) >= tagsPerWorkspace) {
        throw apiError(409, "TAG_LIMIT", `A workspace holds at most ${tagsPerWorkspace} tags, archived ones included.`);
      }
      if (await this.activeNamed(tx, caller.workspaceId, input.name)) throw nameTaken();
      const [created] = await tx
        .insert(tags)
        .values({ workspaceId: caller.workspaceId, name: input.name, color: input.color, createdByMembershipId: caller.membershipId })
        .returning();
      if (!created) throw new Error("The tag was not created.");
      await audit(tx, caller, "tag.created", created, { name: created.name, color: created.color });
      return view(created, 0);
    });
  }

  /** `updateTag`: a new name or colour. Unchanged values write nothing. Audited with old and new values. */
  async update(actor: ActorContext, tagId: string, input: UpdateTagInput): Promise<TagView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`customization:tags:${caller.workspaceId}`}, 0))`);
      const tag = await this.tag(tx, caller.workspaceId, tagId, input.expectedVersion);
      const changes: Record<string, { old: unknown; new: unknown }> = {};
      const values: { name?: string; color?: TagRow["color"] } = {};
      if (input.name !== undefined && input.name !== tag.name) {
        const other = await this.activeNamed(tx, caller.workspaceId, input.name);
        if (other && other.id !== tag.id && tag.archivedAt === null) throw nameTaken();
        values.name = input.name;
        changes.name = { old: tag.name, new: input.name };
      }
      if (input.color !== undefined && input.color !== tag.color) {
        values.color = input.color;
        changes.color = { old: tag.color, new: input.color };
      }
      const counts = await this.usage(tx, caller.workspaceId, [tag.id]);
      if (Object.keys(values).length === 0) return view(tag, counts.get(tag.id) ?? 0);
      const updated = await write(tx, tag, values);
      await audit(tx, caller, "tag.updated", updated, changes);
      return view(updated, counts.get(tag.id) ?? 0);
    });
  }

  /**
   * `archiveTag`: the tag leaves pickers and filters' new choices; records keep it (BR-CFG-009). Archiving an archived
   * tag changes nothing. Audited.
   */
  async archive(actor: ActorContext, tagId: string, expectedVersion: number): Promise<TagView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const tag = await this.tag(tx, caller.workspaceId, tagId, expectedVersion);
      const counts = await this.usage(tx, caller.workspaceId, [tag.id]);
      if (tag.archivedAt !== null) return view(tag, counts.get(tag.id) ?? 0);
      const updated = await write(tx, tag, { archivedAt: sql`statement_timestamp()` });
      await audit(tx, caller, "tag.archived", updated, { name: updated.name });
      return view(updated, counts.get(tag.id) ?? 0);
    });
  }

  private async activeNamed(tx: Transaction, workspaceId: string, name: string) {
    const [found] = await tx
      .select()
      .from(tags)
      .where(and(eq(tags.workspaceId, workspaceId), isNull(tags.archivedAt), sql`lower(${tags.name}) = lower(${name})`));
    return found;
  }

  private async tag(tx: Transaction, workspaceId: string, tagId: string, expectedVersion: number): Promise<TagRow> {
    const [found] = await tx
      .select()
      .from(tags)
      .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, tagId)))
      .for("update");
    if (!found) throw notFound();
    if (found.version !== expectedVersion) throw versionConflict();
    return found;
  }

  private async usage(tx: Transaction, workspaceId: string, tagIds: string[]): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    if (tagIds.length === 0) return totals;
    for (const registration of this.participants.list(TagUsages)) {
      for (const [id, count] of await registration.impl.count(tx, workspaceId, tagIds)) totals.set(id, (totals.get(id) ?? 0) + count);
    }
    return totals;
  }
}

/**
 * `Tags.assertActive` for owners (Customization §H): checks a record's new set of tags. A tag the record already has
 * may stay even if archived since; any other must be an active tag of the workspace. Throws 400 `INVALID_INPUT` on
 * `tagIds` otherwise, so another workspace's tag reads as unknown.
 */
export async function assertTags(tx: Transaction, workspaceId: string, next: readonly string[], current: readonly string[] = []) {
  const added = [...new Set(next.map((id) => id.toLowerCase()))].filter((id) => !current.includes(id));
  if (added.length === 0) return;
  const found = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.workspaceId, workspaceId), inArray(tags.id, added), isNull(tags.archivedAt)));
  if (found.length !== added.length) {
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { tagIds: "Choose active tags from the list." });
  }
}

/**
 * The "Tags" filter for an owner's list (REQ-CFG-005): "has any of" matches by array overlap, which the owner's GIN
 * index serves, and "has none" by an empty array. Every tag is a choice, archived ones last and marked, so a saved
 * filter that names one still reads. `column` is the owner's `tag_ids`.
 */
export async function tagDescriptor(tx: Transaction, workspaceId: string, column: SQL): Promise<QueryField> {
  const rows = await tx
    .select({ id: tags.id, name: tags.name, archivedAt: tags.archivedAt })
    .from(tags)
    .where(eq(tags.workspaceId, workspaceId))
    .orderBy(sql`${tags.archivedAt} is not null`, asc(sql`lower(${tags.name})`));
  return {
    key: "tags",
    label: "Tags",
    type: "enum",
    source: "COLUMN",
    filterable: true,
    sortable: false,
    operators: ["in", "isNull"],
    options: rows.map((row) => ({ value: row.id, label: row.archivedAt ? `${row.name} (archived)` : row.name })),
    column: sql`nullif(${column}, '{}'::uuid[])`,
    matchAny: (values) => sql`${column} && ${`{${values.join(",")}}`}::uuid[]`,
  };
}

const view = (row: TagRow, records: number | null): TagView => ({
  id: row.id,
  name: row.name,
  color: row.color,
  archived: row.archivedAt !== null,
  records,
  version: row.version,
});

async function write(tx: Transaction, tag: TagRow, values: { name?: string; color?: TagRow["color"]; archivedAt?: SQL }) {
  const [row] = await tx
    .update(tags)
    .set({ ...values, version: sql`${tags.version} + 1`, updatedAt: sql`statement_timestamp()` })
    .where(and(eq(tags.workspaceId, tag.workspaceId), eq(tags.id, tag.id)))
    .returning();
  if (!row) throw notFound();
  return row;
}

async function audit(tx: Transaction, caller: Caller, action: string, tag: TagRow, changes: Record<string, unknown>) {
  await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
    action,
    entityType: "tag",
    entityId: tag.id,
    changes,
  });
}

async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller.role, "tags.manage")) throw forbidden();
  return caller;
}
