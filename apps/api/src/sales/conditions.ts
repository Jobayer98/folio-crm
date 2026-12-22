import { deals } from "@folio/database/schema/sales";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { ConditionTarget, Transaction } from "../platform/public.js";
import { principalScope, workspaceSettings, type Caller } from "../tenancy/public.js";
import { dealQueryFields } from "./fields.js";

/** Deals as a condition target for a principal: this workspace, the principal's visibility, and active deals only. */
export async function dealConditionTarget(tx: Transaction, principal: Caller): Promise<ConditionTarget> {
  const scope = await principalScope(tx, principal, "deals.read");
  const { timezone } = await workspaceSettings(tx, principal.workspaceId);
  const visible = scope.condition(deals.ownerMembershipId, deals.id) ?? sql`true`;
  return {
    table: deals,
    id: sql`${deals.id}`,
    fields: await dealQueryFields(tx, principal.workspaceId),
    workspaceId: principal.workspaceId,
    timeZone: timezone,
    mandatory: and(eq(deals.workspaceId, principal.workspaceId), visible, isNull(deals.archivedAt)) ?? sql`false`,
  };
}
