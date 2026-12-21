import { leads } from "@folio/database/schema/leads";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { ConditionTarget, Transaction } from "../platform/public.js";
import { principalScope, workspaceSettings, type Principal } from "../tenancy/public.js";
import { leadFields } from "./fields.js";

/**
 * Leads as a condition target for a principal, read in the caller's unit of work. The mandatory rules are the list's
 * own: this workspace, the principal's visibility, and active leads only.
 */
export async function leadConditionTarget(tx: Transaction, principal: Principal): Promise<ConditionTarget> {
  const scope = await principalScope(tx, principal);
  const { timezone } = await workspaceSettings(tx, principal.workspaceId);
  const visible = scope.all ? sql`true` : scope.membershipIds.length ? inArray(leads.ownerMembershipId, scope.membershipIds) : sql`false`;
  return {
    table: leads,
    id: sql`${leads.id}`,
    fields: leadFields,
    workspaceId: principal.workspaceId,
    timeZone: timezone,
    mandatory: and(eq(leads.workspaceId, principal.workspaceId), visible, isNull(leads.archivedAt)) ?? sql`false`,
  };
}
