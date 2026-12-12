import type { FilterLeaf } from "@folio/contracts/analytics";

/** A list's owner filter (a member, "unassigned" or empty) as a condition. */
export const ownerConditions = (owner: string): FilterLeaf[] =>
  owner === "unassigned" ? [{ field: "owner", operator: "isNull", value: true }] : owner ? [{ field: "owner", operator: "eq", value: owner }] : [];
