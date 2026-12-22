import type { FilterLeaf } from "@folio/contracts/analytics";

/** A list's owner filter (a member, "unassigned" or empty) as a condition. */
export const ownerConditions = (owner: string): FilterLeaf[] =>
  owner === "unassigned" ? [{ field: "owner", operator: "isNull", value: true }] : owner ? [{ field: "owner", operator: "eq", value: owner }] : [];

/** A list's quick filters as one filter, for a list the query operation answers (sorted by a custom field). */
export const quickFilter = (conditions: FilterLeaf[]): string => (conditions.length ? JSON.stringify({ op: "and", children: conditions }) : "");
