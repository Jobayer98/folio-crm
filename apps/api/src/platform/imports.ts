import type { Transaction } from "./database.js";
import { defineKind } from "./participants.js";

export type ImportEntity = "COMPANY" | "CONTACT" | "LEAD";

/** A field a CSV column may fill. `aliases` are other header names that suggest it, compared without case or spaces. */
export interface ImportField {
  key: string;
  label: string;
  required: boolean;
  aliases: readonly string[];
}

/** At least one of `fields` must be mapped, such as email or phone (D62). */
export interface ImportGroup {
  fields: readonly string[];
  message: string;
}

/** One staged row, as the mapping reads it. */
export interface ImportRow {
  /** Cell text by field key (`custom.<key>` for custom fields); a column that is not mapped is absent. */
  values: Readonly<Record<string, string>>;
  /** The Owner column's member, or the mapping's default owner (BR-DAT-005). */
  ownerMembershipId: string;
  createMissingCompanies: boolean;
  importJobId: string;
  /** Shared by the rows of one batch, for lookups an owner reads once per batch. */
  batch: Map<string, unknown>;
}

/**
 * Where a row went. `keys` are the record's normalized duplicate keys (BR-DAT-007), such as `email:ada@example.com`,
 * so the importer can find two rows of one file that are the same record. A duplicate names the existing record only
 * when the importer may see it.
 */
export type ImportPlacement =
  | { kind: "CREATED"; id: string; keys: string[]; warnings: string[] }
  | { kind: "DUPLICATE"; field: string; duplicateOfId: string | null; keys: string[]; warnings: string[] };

/**
 * The B2 `import` kind (Data transfer §H). Owners register one per entity they let members import, so Data transfer
 * never reads or writes their tables. Defined here, not in Data transfer, so owners do not depend on it.
 */
export interface ImportParticipant {
  entity: ImportEntity;
  /** Importable fields for the workspace now: built-in ones first, then active custom fields. */
  fields(tx: Transaction, workspaceId: string): Promise<ImportField[]>;
  groups: readonly ImportGroup[];
  /**
   * Creates the row's record as `actor` through the owner's own create rules and audit, unless it duplicates an
   * existing active record (BR-DAT-007: duplicates are skipped, never updated). Runs in `tx`, which the importer may
   * roll back (a dry run). Throws the owner's API error for a row its rules refuse.
   */
  place(tx: Transaction, actor: ImportActor, row: ImportRow): Promise<ImportPlacement>;
}
export const ImportParticipants = defineKind<ImportParticipant>("import", { owner: "platform" });

/** The importing member, as Tenancy resolves it. */
export interface ImportActor {
  workspaceId: string;
  membershipId: string;
  userId: string;
  role: "OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM";
  /** A custom role's grants, carried through unchanged so the owning module's scope sees them. */
  grants?: ReadonlyMap<string, "OWN" | "TEAM" | "DEPARTMENT" | "ALL" | null> | undefined;
}

class Undo extends Error {
  constructor(readonly placement: ImportPlacement) {
    super("undo");
  }
}

/**
 * For owners whose duplicate keys are known only once the record is normalized (a phone in E.164): creates in a
 * savepoint, then rolls it back when `match` finds an existing record sharing a key.
 */
export async function createUnlessDuplicate(
  tx: Transaction,
  create: (sp: Transaction) => Promise<{ id: string; warnings: string[] }>,
  match: (sp: Transaction, id: string) => Promise<{ keys: string[]; duplicate: { field: string; id: string | null } | null }>,
): Promise<ImportPlacement> {
  try {
    return await tx.transaction(async (sp) => {
      const made = await create(sp);
      const found = await match(sp, made.id);
      if (found.duplicate) {
        throw new Undo({ kind: "DUPLICATE", field: found.duplicate.field, duplicateOfId: found.duplicate.id, keys: found.keys, warnings: made.warnings });
      }
      return { kind: "CREATED" as const, id: made.id, keys: found.keys, warnings: made.warnings };
    });
  } catch (error) {
    if (error instanceof Undo) return error.placement;
    throw error;
  }
}

/** A value an owner reads once per batch. */
export async function oncePerBatch<T>(batch: Map<string, unknown>, key: string, load: () => Promise<T>): Promise<T> {
  if (!batch.has(key)) batch.set(key, await load());
  return batch.get(key) as T;
}

/** Cell text as an optional field: blank cells are absent. */
export function cell(values: Readonly<Record<string, string>>, key: string): string | undefined {
  const text = values[key]?.trim();
  return text ? text : undefined;
}

/** The custom-field cells of a row, keyed by the field's own key. */
export function customCells(values: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => (key.startsWith("custom.") ? [[key.slice(7), value]] : [])));
}
