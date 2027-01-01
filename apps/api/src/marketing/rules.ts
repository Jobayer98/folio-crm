import { isDeepStrictEqual } from "node:util";
import { type SegmentEntity, segmentEntities, segmentLimits } from "@folio/contracts/marketing";
import type { Permission } from "../tenancy/public.js";

// Decisions about segments, without a database.

/** The permission that lets a member see the people of a segment. */
export const readPermission: Record<SegmentEntity, Permission> = { CONTACT: "contacts.read", LEAD: "leads.read" };

/** The kinds of record whose segments a member works with: those they can read at all. */
export const readableEntities = (holds: (permission: Permission) => boolean): SegmentEntity[] => segmentEntities.filter((entity) => holds(readPermission[entity]));

/** BR-MKT-001: whether another segment fits beside those the workspace has. */
export const hasRoom = (kept: number) => kept < segmentLimits.segments;

interface Editable {
  name: string;
  filter: unknown;
}
export interface SegmentChange<T extends Editable> {
  /** What to write. */
  values: Partial<Pick<T, "name" | "filter">>;
  /** For the audit log: a condition can hold names and addresses, so only that it changed. */
  audit: Record<string, unknown>;
}

/** What a save changes, or null for nothing. Key order is ignored: the database keeps a condition's keys in its own. */
export function segmentChange<T extends Editable>(kept: T, asked: Partial<Pick<T, "name" | "filter">>): SegmentChange<T> | null {
  const values: SegmentChange<T>["values"] = {};
  if (asked.name !== undefined && asked.name !== kept.name) values.name = asked.name;
  if (asked.filter !== undefined && !isDeepStrictEqual(asked.filter, kept.filter)) values.filter = asked.filter;
  if (Object.keys(values).length === 0) return null;
  return { values, audit: { ...(values.name === undefined ? {} : { name: { old: kept.name, new: values.name } }), ...(values.filter === undefined ? {} : { condition: { changed: true } }) } };
}
