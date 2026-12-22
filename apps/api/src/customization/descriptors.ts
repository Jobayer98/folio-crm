import type { CustomFieldEntity, CustomFieldType, OptionSetPurpose } from "@folio/contracts/customization";
import { customFieldDefinitions as fields, optionSetOptions as options } from "@folio/database/schema/customization";
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { QueryField, Transaction } from "../platform/public.js";
import { systemSet } from "./option-sets.js";

type Choice = { value: string; label: string };
const choice = (option: { key: string; label: string; archivedAt: Date | null }): Choice => ({
  value: option.key,
  label: option.archivedAt ? `${option.label} (archived)` : option.label,
});

/**
 * A system pick list's options as filter choices, archived ones last and marked, so a filter that names an option
 * archived since it was saved still reads (BR-CFG-002).
 */
export async function pickListChoices(tx: Transaction, workspaceId: string, purpose: OptionSetPurpose): Promise<Choice[]> {
  const set = await systemSet(tx, workspaceId, purpose);
  const rows = await tx
    .select({ key: options.key, label: options.label, archivedAt: options.archivedAt })
    .from(options)
    .where(and(eq(options.workspaceId, workspaceId), eq(options.optionSetId, set.id)))
    .orderBy(sql`${options.archivedAt} is not null`, asc(options.position));
  return rows.map(choice);
}

/** Phones are stored in E.164, so spaces and punctuation typed into a filter are dropped. */
const compactPhone = (value: string) => value.replace(/[\s().-]/g, "");
const yesNo: Choice[] = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
];

/**
 * `CustomFields.describe` (Customization §H): the entity's active custom fields as query descriptors with keys
 * `custom.<key>`. `column` is the owner's `custom_values` column. Each expression is built here from the field's ID
 * and validated type, never from a request; the ID and every value are bound parameters (TM-100). Pick lists and
 * yes/no match by containment, which the owner's GIN index serves. Archived fields are not offered.
 */
export async function customDescriptors(tx: Transaction, workspaceId: string, entity: CustomFieldEntity, column: SQL): Promise<QueryField[]> {
  const rows = await tx
    .select({ id: fields.id, key: fields.key, label: fields.label, type: fields.type, optionSetId: fields.optionSetId })
    .from(fields)
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity), isNull(fields.archivedAt)))
    .orderBy(asc(fields.position));
  const setIds = rows.flatMap((row) => (row.optionSetId ? [row.optionSetId] : []));
  const optionRows = setIds.length
    ? await tx
        .select({ optionSetId: options.optionSetId, key: options.key, label: options.label, archivedAt: options.archivedAt })
        .from(options)
        .where(and(eq(options.workspaceId, workspaceId), inArray(options.optionSetId, setIds)))
        .orderBy(sql`${options.archivedAt} is not null`, asc(options.position))
    : [];
  return rows.map((row) => describe(row, column, optionRows.filter((option) => option.optionSetId === row.optionSetId).map(choice)));
}

function describe(row: { id: string; key: string; label: string; type: CustomFieldType }, column: SQL, choices: Choice[]): QueryField {
  const base = { key: `custom.${row.key}`, label: row.label, source: "CUSTOM", filterable: true } as const;
  const text = sql`(${column} ->> ${row.id}::text)`;
  // Containment of `{id: value}`, one parameter per value, joined with OR.
  const contains = (wrap: (value: string) => unknown) => (values: string[]) =>
    or(...values.map((value) => sql`${column} @> ${JSON.stringify({ [row.id]: wrap(value) })}::jsonb`)) ?? sql`false`;
  switch (row.type) {
    case "TEXT":
    case "URL":
    case "EMAIL":
      return { ...base, type: "text", operators: ["contains", "eq", "isNull"], sortable: true, column: text };
    case "LONG_TEXT":
      return { ...base, type: "text", operators: ["contains", "isNull"], sortable: false, column: text };
    case "PHONE":
      return { ...base, type: "text", operators: ["eq", "isNull"], sortable: false, column: text, normalize: compactPhone };
    case "NUMBER":
      return { ...base, type: "number", operators: ["eq", "gte", "lte", "isNull"], sortable: true, column: sql`(${text})::numeric` };
    case "MONEY":
      return { ...base, type: "money", operators: ["gte", "lte", "isNull"], sortable: true, column: sql`(${text})::numeric` };
    case "DATE":
      return { ...base, type: "date", operators: ["gte", "lte", "isNull"], sortable: true, column: sql`(${text})::date` };
    case "BOOLEAN":
      return { ...base, type: "enum", operators: ["eq", "isNull"], sortable: false, options: yesNo, column: text, matchAny: contains((value) => value === "true") };
    case "SELECT":
      return { ...base, type: "enum", operators: ["eq", "in", "isNull"], sortable: true, options: choices, column: text, matchAny: contains((value) => value) };
    case "MULTI_SELECT":
      // "Is any of": the record holds at least one of the chosen options.
      return { ...base, type: "enum", operators: ["in", "isNull"], sortable: false, options: choices, column: sql`(${column} -> ${row.id}::text)`, matchAny: contains((value) => [value]) };
  }
}

/** The entity's active custom fields as import targets (`custom.<key>`), in definition order, with their labels. */
export async function importableCustomFields(tx: Transaction, workspaceId: string, entity: CustomFieldEntity) {
  const rows = await tx
    .select({ key: fields.key, label: fields.label, required: fields.required })
    .from(fields)
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity), isNull(fields.archivedAt)))
    .orderBy(asc(fields.position));
  return rows.map((row) => ({ key: `custom.${row.key}`, label: row.label, required: row.required, aliases: [row.key] }));
}

/** An active custom field with what a public form needs to ask for it; only options that can still be chosen. */
export interface FormCustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  numberScale: number | null;
  options: { key: string; label: string }[] | null;
}

/** The entity's active custom fields as questions a form may ask, in definition order. */
export async function formCustomFields(tx: Transaction, workspaceId: string, entity: CustomFieldEntity): Promise<FormCustomField[]> {
  const rows = await tx
    .select({ key: fields.key, label: fields.label, type: fields.type, numberScale: fields.numberScale, optionSetId: fields.optionSetId })
    .from(fields)
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity), isNull(fields.archivedAt)))
    .orderBy(asc(fields.position));
  const setIds = rows.flatMap((row) => (row.optionSetId ? [row.optionSetId] : []));
  const optionRows = setIds.length
    ? await tx
        .select({ optionSetId: options.optionSetId, key: options.key, label: options.label })
        .from(options)
        .where(and(eq(options.workspaceId, workspaceId), inArray(options.optionSetId, setIds), isNull(options.archivedAt)))
        .orderBy(asc(options.position))
    : [];
  return rows.map(({ optionSetId, ...row }) => ({
    ...row,
    options: optionSetId ? optionRows.filter((option) => option.optionSetId === optionSetId).map(({ key, label }) => ({ key, label })) : null,
  }));
}
