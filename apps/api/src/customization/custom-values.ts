import { applyCustomValues, customValuesLimit, type CustomFieldRule, type CustomValue, type CustomValues } from "@folio/contracts/custom-values";
import type { CustomFieldEntity } from "@folio/contracts/customization";
import { customFieldDefinitions as fields, optionSetOptions as options } from "@folio/database/schema/customization";
import { and, asc, eq, inArray } from "drizzle-orm";
import { apiError, type Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";

/** One record type's fields as owners need them in one unit of work: rules by key, and keys by stored field ID. */
export interface CustomFieldSet {
  rules: CustomFieldRule[];
  idByKey: ReadonlyMap<string, string>;
  keyById: ReadonlyMap<string, string>;
}

/** Reads the entity's field definitions and their options once (Customization §K: no cache across requests). */
export async function customFieldSet(tx: Transaction, workspaceId: string, entity: CustomFieldEntity): Promise<CustomFieldSet> {
  const rows = await tx
    .select()
    .from(fields)
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity)))
    .orderBy(asc(fields.position));
  const setIds = rows.flatMap((row) => (row.optionSetId ? [row.optionSetId] : []));
  const optionRows = setIds.length
    ? await tx
        .select({ optionSetId: options.optionSetId, key: options.key, archivedAt: options.archivedAt })
        .from(options)
        .where(and(eq(options.workspaceId, workspaceId), inArray(options.optionSetId, setIds)))
    : [];
  return {
    rules: rows.map((row) => ({
      key: row.key,
      label: row.label,
      type: row.type,
      numberScale: row.numberScale,
      required: row.required,
      archived: row.archivedAt !== null,
      options: row.optionSetId
        ? optionRows.filter((option) => option.optionSetId === row.optionSetId).map((option) => ({ key: option.key, archived: option.archivedAt !== null }))
        : null,
    })),
    idByKey: new Map(rows.map((row) => [row.key, row.id])),
    keyById: new Map(rows.map((row) => [row.id, row.key])),
  };
}

/** A record's stored values (by field ID) as the API shows them (by field key). Values of unknown IDs are dropped. */
export function readCustomValues(set: CustomFieldSet, stored: unknown): CustomValues {
  const values: CustomValues = {};
  if (!stored || typeof stored !== "object") return values;
  for (const [id, value] of Object.entries(stored as Record<string, CustomValue>)) {
    const key = set.keyById.get(id);
    if (key !== undefined) values[key] = value;
  }
  return values;
}

/**
 * `CustomFields.validate` for owners (Customization §H): applies `input` to the record's stored values and returns
 * what to store (by field ID) and the changed keys for the owner's audit entry, which lists keys, never values.
 * Throws 400 `CUSTOM_FIELD_UNKNOWN`, `CUSTOM_FIELD_ARCHIVED` or `INVALID_INPUT` with `customFields.<key>` details.
 * `enforceRequired` is false for records the system creates (conversion, integrations), which cannot supply values.
 */
export async function writeCustomValues(
  tx: Transaction,
  workspaceId: string,
  set: CustomFieldSet,
  input: Record<string, unknown> | undefined,
  options: { mode: "create" | "update"; stored?: unknown; enforceRequired: boolean },
): Promise<{ stored: Record<string, CustomValue>; changed: string[] }> {
  const phones = set.rules.filter((rule) => rule.type === "PHONE").map((rule) => rule.key);
  const needsRegion = Object.entries(input ?? {}).some(([key, value]) => phones.includes(key) && typeof value === "string" && !value.trim().startsWith("+"));
  const region = needsRegion ? (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion : null;
  const result = applyCustomValues(set.rules, input, { mode: options.mode, current: readCustomValues(set, options.stored), region, enforceRequired: options.enforceRequired });
  if (!result.ok) {
    const message =
      result.code === "CUSTOM_FIELD_UNKNOWN"
        ? "This record type has no field with that key."
        : result.code === "CUSTOM_FIELD_ARCHIVED"
          ? "An archived field's value is read-only."
          : "Check the details and try again.";
    throw apiError(400, result.code, message, result.errors);
  }
  const stored: Record<string, CustomValue> = {};
  for (const [key, value] of Object.entries(result.values)) {
    const id = set.idByKey.get(key);
    if (id) stored[id] = value;
  }
  // Stored by field ID, which may be longer than the key: the limit holds for what is stored too.
  if (new TextEncoder().encode(JSON.stringify(stored)).length > customValuesLimit) {
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { customFields: "These values are too long together. Shorten some of them." });
  }
  return { stored, changed: result.changed };
}
