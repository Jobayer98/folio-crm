import { teamMembers, workspaceMemberships } from "@folio/database/schema/tenancy";
import { and, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { apiError, type Transaction } from "../platform/public.js";
import type { ActorContext } from "./pipeline.js";

/** Which records' owners an actor may see (BR-TEN-010). */
export type VisibilityScope = { all: true } | { all: false; membershipIds: string[] };

const managed = alias(teamMembers, "managed");

/**
 * Owner and Admin: everything. Rep: their own records. Manager: their own plus every member, in any status, of the
 * teams where they hold the team-manager flag. Read inside the caller's unit of work, which carries the workspace
 * context, and never cached across requests, so a team change or a cleared flag applies on the next request. One query
 * on the `team_members_scope` index.
 */
export async function visibilityScope(tx: Transaction, actor: ActorContext): Promise<VisibilityScope> {
  if (actor.role === "OWNER" || actor.role === "ADMIN") return { all: true };
  if (actor.role !== "MANAGER") return { all: false, membershipIds: [actor.membershipId] };
  const teams = tx
    .select({ teamId: managed.teamId })
    .from(managed)
    .where(
      and(
        eq(managed.workspaceId, actor.workspaceId),
        eq(managed.membershipId, actor.membershipId),
        eq(managed.isManager, true),
      ),
    );
  const rows = await tx
    .selectDistinct({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), inArray(teamMembers.teamId, teams)));
  const ids = new Set([actor.membershipId, ...rows.map((row) => row.membershipId)]);
  return { all: false, membershipIds: [...ids].sort() };
}

/**
 * The scope of a report (BR-ANL-009): the actor's own, or only one member's records. A member outside the actor's scope,
 * or one who is not in the workspace, is 403. The member may be deactivated: their records still count.
 */
export async function reportScope(tx: Transaction, actor: ActorContext, ownerMembershipId: string | undefined): Promise<VisibilityScope> {
  const scope = await visibilityScope(tx, actor);
  if (!ownerMembershipId) return scope;
  const allowed = scope.all
    ? (
        await tx
          .select({ id: workspaceMemberships.id })
          .from(workspaceMemberships)
          .where(and(eq(workspaceMemberships.workspaceId, actor.workspaceId), eq(workspaceMemberships.id, ownerMembershipId)))
      ).length > 0
    : scope.membershipIds.includes(ownerMembershipId);
  if (!allowed) throw apiError(403, "FORBIDDEN", "You can only report on members whose records you can see.");
  return { all: false, membershipIds: [ownerMembershipId] };
}
