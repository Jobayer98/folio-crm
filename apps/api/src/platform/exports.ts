import type { FieldDescriptor } from "@folio/contracts/analytics";
import { sql, type SQL } from "drizzle-orm";
import { defineKind } from "./participants.js";
import type { QueryField } from "./query.js";

export type ExportEntity = "COMPANY" | "CONTACT" | "DEAL" | "LEAD" | "TEAM_REPORT";

/** The exporting member, as Tenancy resolves it. */
export interface ExportActor {
  workspaceId: string;
  membershipId: string;
  userId: string;
  role: "OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM";
  /** A custom role's grants, carried through unchanged so the owning module's scope sees them. */
  grants?: ReadonlyMap<string, "OWN" | "TEAM" | "DEPARTMENT" | "ALL" | null> | undefined;
}

/** One page of an export: each row's raw values in the order of the requested keys. */
export interface ExportPage {
  rows: unknown[][];
  /** Names of the referenced records the member may see (companies, pipelines, stages); any other ID exports empty. */
  references: ReadonlyMap<string, string>;
  nextCursor: string | null;
  /** Visible matches; only on the first page. */
  total?: number;
}

/**
 * The B2 `export` kind (Data transfer §H). Owners register one per list, or report, members may export, so Data transfer never
 * reads their tables. Defined here, not in Data transfer, so owners do not depend on it.
 */
export interface ExportParticipant {
  entity: ExportEntity;
  /** The fields a member may show, as the list's metadata publishes them. */
  fields(actor: ExportActor): Promise<FieldDescriptor[]>;
  /**
   * One page of the list's own query as `actor`: the body's filter or saved view, text search, archived rule and sort,
   * joined with AND to the workspace and visibility conditions (BR-DAT-011). `keys` are fields from `fields`. Throws the
   * owner's 400 for a body its query refuses.
   */
  page(actor: ExportActor, body: Record<string, unknown>, keys: readonly string[], cursor: string | null): Promise<ExportPage>;
}
export const ExportParticipants = defineKind<ExportParticipant>("export", { owner: "platform" });

/**
 * The SQL that selects each requested field as `c0`, `c1`…, from the owner's own trusted expressions. A date comes as
 * its ISO text, so no driver turns it into a local midnight.
 */
export function exportSelection(fields: readonly QueryField[], keys: readonly string[]): Record<string, SQL> {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  return Object.fromEntries(
    keys.map((key, index) => {
      const field = byKey.get(key);
      if (!field) throw new Error(`Unknown export field: ${key}`);
      return [`c${index}`, field.type === "date" ? sql`(${field.column})::text` : field.column];
    }),
  );
}

/** A selected row's values in key order. */
export const exportValues = (row: Record<string, unknown>, count: number): unknown[] => Array.from({ length: count }, (_, index) => row[`c${index}`] ?? null);
