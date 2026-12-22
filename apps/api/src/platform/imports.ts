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

/**
 * The B2 `import` kind (Data transfer §H). Owners register one per entity they let members import, so Data transfer
 * never reads or writes their tables. Defined here, not in Data transfer, so owners do not depend on it.
 */
export interface ImportParticipant {
  entity: ImportEntity;
  /** Importable fields for the workspace now: built-in ones first, then active custom fields. */
  fields(tx: Transaction, workspaceId: string): Promise<ImportField[]>;
  groups: readonly ImportGroup[];
}
export const ImportParticipants = defineKind<ImportParticipant>("import", { owner: "platform" });
