import type { CustomFieldEntity, OptionSetPurpose } from "@folio/contracts/customization";
import { customFieldDefinitions as fields, optionSetOptions as options } from "@folio/database/schema/customization";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { systemSet } from "./option-sets.js";

/** Reads an import's cell text as the values the record's own rules expect (Data transfer BR-DAT-004). */
export interface ImportTextReader {
  /**
   * The option key a cell names, by key or by label, ignoring case: an active option first. Text that names none is
   * returned as it is, so the record's own check refuses it and names the field.
   */
  option(purpose: OptionSetPurpose, text: string): string;
  /**
   * Custom values from cell text, keyed by the field's key: yes/no words for a checkbox, option labels or keys for a
   * pick list, `;` or `,` between the options of a multi-select. Anything else passes as text for the field's check.
   */
  custom(values: Readonly<Record<string, string>>): Record<string, unknown>;
}

const fold = (value: string) => value.trim().toLowerCase();
const yes = new Set(["yes", "y", "true", "1", "x"]);
const no = new Set(["no", "n", "false", "0"]);

/** Loads the workspace's pick lists and the entity's custom fields once, for every row of a batch. */
export async function importTextReader(tx: Transaction, workspaceId: string, entity: CustomFieldEntity): Promise<ImportTextReader> {
  const pickLists = new Map<OptionSetPurpose, Array<{ key: string; label: string; archived: boolean }>>();
  for (const purpose of ["LEAD_SOURCE", "LIFECYCLE_STAGE"] as const) {
    const set = await systemSet(tx, workspaceId, purpose);
    const rows = await tx
      .select({ key: options.key, label: options.label, archivedAt: options.archivedAt })
      .from(options)
      .where(and(eq(options.workspaceId, workspaceId), eq(options.optionSetId, set.id)));
    pickLists.set(
      purpose,
      rows.map((row) => ({ key: row.key, label: row.label, archived: row.archivedAt !== null })).sort((a, b) => Number(a.archived) - Number(b.archived)),
    );
  }
  const defined = await tx
    .select({ key: fields.key, type: fields.type, optionSetId: fields.optionSetId })
    .from(fields)
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.entity, entity), isNull(fields.archivedAt)))
    .orderBy(asc(fields.position));
  const setIds = defined.flatMap((field) => (field.optionSetId ? [field.optionSetId] : []));
  const fieldOptions = setIds.length
    ? await tx
        .select({ optionSetId: options.optionSetId, key: options.key, label: options.label, archivedAt: options.archivedAt })
        .from(options)
        .where(and(eq(options.workspaceId, workspaceId), inArray(options.optionSetId, setIds)))
    : [];
  const match = (choices: ReadonlyArray<{ key: string; label: string }>, text: string) => {
    const wanted = fold(text);
    return choices.find((choice) => choice.key.toLowerCase() === wanted || fold(choice.label) === wanted)?.key ?? text.trim();
  };
  return {
    option: (purpose, text) => match(pickLists.get(purpose) ?? [], text),
    custom: (values) => {
      const out: Record<string, unknown> = {};
      for (const field of defined) {
        const text = values[field.key];
        if (text === undefined) continue;
        const choices = fieldOptions
          .filter((option) => option.optionSetId === field.optionSetId)
          .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
        if (field.type === "BOOLEAN") {
          const word = fold(text);
          out[field.key] = yes.has(word) ? true : no.has(word) ? false : word === "" ? null : text;
        } else if (field.type === "SELECT") {
          out[field.key] = text.trim() === "" ? null : match(choices, text);
        } else if (field.type === "MULTI_SELECT") {
          const parts = text.split(/[;,]/).map((part) => part.trim()).filter(Boolean);
          out[field.key] = parts.map((part) => match(choices, part));
        } else {
          out[field.key] = text;
        }
      }
      return out;
    },
  };
}
