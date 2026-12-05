import type { ActorContext } from "./pipeline.js";

/** Which records' owners an actor may see (Tenancy §H, BR-TEN-010). */
export type VisibilityScope = { all: true } | { all: false; membershipIds: string[] };

/**
 * Owner and Admin: everything. Rep: their own records. Manager: their own plus every member (any status) of the
 * teams they manage; teams arrive in M03-C04, so until then a Manager's scope is their own records only, which is
 * the narrower, safe side (AC-TEN-018 is completed in M03-C04). Never cached across requests.
 */
export function visibilityScope(actor: ActorContext): VisibilityScope {
  if (actor.role === "OWNER" || actor.role === "ADMIN") return { all: true };
  return { all: false, membershipIds: [actor.membershipId] };
}
