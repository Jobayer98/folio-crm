import { Inject, Injectable } from "@nestjs/common";
import {
  builtInFieldLabels,
  customFieldLimit,
  type CreateCustomFieldInput,
  type CustomFieldEntity,
  type ListCustomFieldsQuery,
  type UpdateCustomFieldInput,
} from "@folio/contracts/customization";
import { customFieldDefinitions as fields, optionSetOptions as options, optionSets as sets } from "@folio/database/schema/customization";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import type { CustomFieldView } from "./types.js";

type FieldRow = typeof fields.$inferSelect;
type Caller = { workspaceId: string; membershipId: string };

const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can change fields.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This field changed since you loaded it. Reload and try again.");
const labelTaken = () =>
  apiError(409, "FIELD_LABEL_EXISTS", "Another active field on this record type already has this label.", { label: "Use a label no other active field has." });

/** Custom field definitions (Customization §G). Every change re-reads the caller's role and writes one audit entry. */
@Injectable()
export class CustomFields {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** `listCustomFields`: one entity's fields in form order, archived ones last. Any member may read them. */
  async list(actor: ActorContext, query: ListCustomFieldsQuery): Promise<CustomFieldView[]> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await this.rows(tx, actor.workspaceId, query.entity);
      return this.views(tx, rows.filter((row) => query.includeArchived || row.archivedAt === null));
    });
  }

  /**
   * `createCustomField`, idempotent: a new field at the end of the entity's form. A pick list field gets its own
   * option set with the given options (BR-CFG-001). Keys are unique per entity for ever, archived fields included.
   */
  async create(actor: ActorContext, input: CreateCustomFieldInput, key: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      return idempotent(tx, { scope, operation: "createCustomField", key, input }, async () => {
        await lockEntity(tx, caller.workspaceId, input.entity);
        const rows = await this.rows(tx, caller.workspaceId, input.entity);
        if (rows.some((row) => row.key === input.key)) {
          throw apiError(409, "FIELD_KEY_EXISTS", "This key is in use, or was used before, on this record type.", { key: "Use a key this record type has never had." });
        }
        if (rows.length >= customFieldLimit) {
          throw apiError(409, "FIELD_LIMIT", `A record type holds at most ${customFieldLimit} fields, archived ones included.`);
        }
        if (rows.some((row) => row.archivedAt === null && row.label.toLowerCase() === input.label.toLowerCase())) throw labelTaken();
        let optionSetId: string | null = null;
        if (input.options) {
          const [set] = await tx.insert(sets).values({ workspaceId: caller.workspaceId, kind: "FIELD" }).returning({ id: sets.id });
          if (!set) throw new Error("The option set was not created.");
          optionSetId = set.id;
          await tx
            .insert(options)
            .values(input.options.map((option, position) => ({ workspaceId: caller.workspaceId, optionSetId: set.id, key: option.key, label: option.label, position })));
        }
        const [created] = await tx
          .insert(fields)
          .values({
            workspaceId: caller.workspaceId,
            entity: input.entity,
            key: input.key,
            label: input.label,
            helpText: input.helpText ?? null,
            type: input.type,
            numberScale: input.numberScale ?? null,
            optionSetId,
            required: input.required,
            position: nextPosition(rows),
            createdByMembershipId: caller.membershipId,
          })
          .returning();
        if (!created) throw new Error("The field was not created.");
        await audit(tx, caller, "custom-field.created", created, { type: created.type, label: created.label, required: created.required });
        const [view] = await this.views(tx, [created]);
        return { status: 201, body: { data: view as CustomFieldView } };
      });
    });
  }

  /** `updateCustomField`: label, help text and required only (BR-CFG-004); an unchanged request writes nothing. */
  async update(actor: ActorContext, fieldId: string, input: UpdateCustomFieldInput): Promise<CustomFieldView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const field = await this.field(tx, caller.workspaceId, fieldId, input.expectedVersion, true);
      const changes: Record<string, { old: unknown; new: unknown }> = {};
      const values: { label?: string; helpText?: string | null; required?: boolean } = {};
      if (input.label !== undefined && input.label !== field.label) {
        const label = input.label.toLowerCase();
        if (builtInFieldLabels[field.entity].some((builtIn) => builtIn.toLowerCase() === label)) {
          throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { label: "A built-in field already has this label." });
        }
        const rows = await this.rows(tx, caller.workspaceId, field.entity);
        const taken = rows.some((row) => row.id !== field.id && row.archivedAt === null && row.label.toLowerCase() === input.label?.toLowerCase());
        if (taken && field.archivedAt === null) throw labelTaken();
        values.label = input.label;
        changes.label = { old: field.label, new: input.label };
      }
      if (input.helpText !== undefined && input.helpText !== field.helpText) {
        values.helpText = input.helpText;
        changes.helpText = { old: field.helpText, new: input.helpText };
      }
      if (input.required !== undefined && input.required !== field.required) {
        values.required = input.required;
        changes.required = { old: field.required, new: input.required };
      }
      if (Object.keys(values).length === 0) return (await this.views(tx, [field]))[0] as CustomFieldView;
      const updated = await write(tx, field, values);
      await audit(tx, caller, "custom-field.updated", updated, changes);
      return (await this.views(tx, [updated]))[0] as CustomFieldView;
    });
  }

  /**
   * `reorderCustomFields`: every active field of the entity exactly once; archived fields keep their places after them.
   * Not audited: the audited field actions are created, updated, archived and restored.
   */
  async reorder(actor: ActorContext, entity: CustomFieldEntity, fieldIds: readonly string[]): Promise<CustomFieldView[]> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      await lockEntity(tx, caller.workspaceId, entity);
      const rows = await this.rows(tx, caller.workspaceId, entity);
      const active = rows.filter((row) => row.archivedAt === null).map((row) => row.id);
      if (fieldIds.length !== active.length || !active.every((id) => fieldIds.includes(id))) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { fieldIds: "List every active field once." });
      }
      const order = [...fieldIds, ...rows.filter((row) => row.archivedAt !== null).map((row) => row.id)];
      const changed = order.some((id, index) => rows.find((row) => row.id === id)?.position !== index);
      if (changed) {
        for (const [position, id] of order.entries()) {
          await tx
            .update(fields)
            .set({ position, updatedAt: sql`statement_timestamp()` })
            .where(and(eq(fields.workspaceId, caller.workspaceId), eq(fields.id, id)));
        }
      }
      const reordered = await this.rows(tx, caller.workspaceId, entity);
      return this.views(tx, reordered.filter((row) => row.archivedAt === null));
    });
  }

  /**
   * `archiveCustomField` and `restoreCustomField`: an archived field keeps its values, read-only (BR-CFG-006). A
   * restored field goes to the end of the form unless its label is now taken. Repeating either changes nothing.
   */
  async move(actor: ActorContext, fieldId: string, action: "archive" | "restore", expectedVersion: number): Promise<CustomFieldView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const field = await this.field(tx, caller.workspaceId, fieldId, expectedVersion, true);
      const archived = field.archivedAt !== null;
      if (action === "archive" && !archived) {
        const updated = await write(tx, field, { archivedAt: sql`statement_timestamp()` });
        await audit(tx, caller, "custom-field.archived", updated, {});
        return (await this.views(tx, [updated]))[0] as CustomFieldView;
      }
      if (action === "restore" && archived) {
        const rows = await this.rows(tx, caller.workspaceId, field.entity);
        if (rows.some((row) => row.archivedAt === null && row.label.toLowerCase() === field.label.toLowerCase())) throw labelTaken();
        const updated = await write(tx, field, { archivedAt: null, position: nextPosition(rows) });
        await audit(tx, caller, "custom-field.restored", updated, {});
        return (await this.views(tx, [updated]))[0] as CustomFieldView;
      }
      return (await this.views(tx, [field]))[0] as CustomFieldView;
    });
  }

  /** The field, with its entity's writers serialised when `lock` is set. Unknown fields are 404. */
  private async field(tx: Transaction, workspaceId: string, fieldId: string, expectedVersion: number, lock: boolean): Promise<FieldRow> {
    const [row] = await tx.select().from(fields).where(and(eq(fields.workspaceId, workspaceId), eq(fields.id, fieldId)));
    if (!row) throw notFound();
    if (lock) await lockEntity(tx, workspaceId, row.entity);
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private rows(tx: Transaction, workspaceId: string, entity: CustomFieldEntity) {
    return tx
      .select()
      .from(fields)
      .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity)))
      .orderBy(sql`${fields.archivedAt} is not null`, asc(fields.position), asc(fields.key));
  }

  private async views(tx: Transaction, rows: FieldRow[]): Promise<CustomFieldView[]> {
    const setIds = rows.flatMap((row) => (row.optionSetId ? [row.optionSetId] : []));
    const workspaceId = rows[0]?.workspaceId;
    const optionRows =
      setIds.length && workspaceId
        ? await tx
            .select()
            .from(options)
            .where(and(eq(options.workspaceId, workspaceId), inArray(options.optionSetId, setIds)))
            .orderBy(asc(options.position), asc(options.key))
        : [];
    return rows.map((row) => ({
      id: row.id,
      entity: row.entity,
      key: row.key,
      label: row.label,
      helpText: row.helpText,
      type: row.type,
      numberScale: row.numberScale,
      required: row.required,
      position: row.position,
      archived: row.archivedAt !== null,
      version: row.version,
      optionSetId: row.optionSetId,
      options: row.optionSetId
        ? optionRows
            .filter((option) => option.optionSetId === row.optionSetId)
            .map((option) => ({ key: option.key, label: option.label, position: option.position, archived: option.archivedAt !== null, version: option.version }))
        : null,
    }));
  }
}

const nextPosition = (rows: readonly FieldRow[]) => rows.reduce((max, row) => Math.max(max, row.position + 1), 0);

/** Serialises writers of one entity's fields, so limits, labels and positions hold under concurrent changes. */
async function lockEntity(tx: Transaction, workspaceId: string, entity: CustomFieldEntity) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`customization:fields:${workspaceId}:${entity}`}, 0))`);
}

async function write(tx: Transaction, field: FieldRow, values: { label?: string; helpText?: string | null; required?: boolean; archivedAt?: SQL | null; position?: number }) {
  const [row] = await tx
    .update(fields)
    .set({ ...values, version: sql`${fields.version} + 1`, updatedAt: sql`statement_timestamp()` })
    .where(and(eq(fields.workspaceId, field.workspaceId), eq(fields.id, field.id)))
    .returning();
  if (!row) throw notFound();
  return row;
}

async function audit(tx: Transaction, caller: Caller, action: string, field: FieldRow, changes: Record<string, unknown>) {
  await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
    action,
    entityType: "custom-field",
    entityId: field.id,
    changes: { entity: field.entity, key: field.key, ...changes },
  });
}

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller.role, "customization.manage")) throw forbidden();
  return caller;
}
