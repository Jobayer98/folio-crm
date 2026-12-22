import { companies, contacts } from "@folio/database/schema/customers";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { ConditionTarget, QueryField, Transaction } from "../platform/public.js";
import { principalScope, workspaceSettings, type Caller } from "../tenancy/public.js";
import { companyQueryFields, contactQueryFields } from "./fields.js";

async function target(
  tx: Transaction,
  principal: Caller,
  table: typeof contacts | typeof companies,
  permission: "contacts.read" | "companies.read",
  fields: QueryField[],
): Promise<ConditionTarget> {
  const scope = await principalScope(tx, principal, permission);
  const { timezone } = await workspaceSettings(tx, principal.workspaceId);
  const visible = scope.condition(table.ownerMembershipId, table.id) ?? sql`true`;
  return {
    table,
    id: sql`${table.id}`,
    fields,
    workspaceId: principal.workspaceId,
    timeZone: timezone,
    mandatory: and(eq(table.workspaceId, principal.workspaceId), visible, isNull(table.archivedAt)) ?? sql`false`,
  };
}

/** Contacts as a condition target for a principal: this workspace, the principal's visibility, and active contacts only. */
export const contactConditionTarget = async (tx: Transaction, principal: Caller) =>
  target(tx, principal, contacts, "contacts.read", await contactQueryFields(tx, principal.workspaceId));

/** As `contactConditionTarget`, for companies. */
export const companyConditionTarget = async (tx: Transaction, principal: Caller) =>
  target(tx, principal, companies, "companies.read", await companyQueryFields(tx, principal.workspaceId));
