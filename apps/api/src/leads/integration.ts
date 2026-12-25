import { HttpException } from "@nestjs/common";
import { normalizePhone } from "@folio/contracts/customers";
import { createLeadInput } from "@folio/contracts/leads";
import { leads } from "@folio/database/schema/leads";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { leadAssigned, leadCreated } from "./events.js";
import { customFieldSet, isActiveOption, writeCustomValues } from "../customization/public.js";
import { WorkRefused, type ApiError, type Transaction } from "../platform/public.js";
import type { LeadRouting, RoutedOwner } from "./routing.js";
import { eventActorOf, isActiveMember, principalCan, workspaceSettings, type DelegatedPrincipal } from "../tenancy/public.js";

/** A field the lead cannot be created with, named as the Leads form names it. */
export class LeadInputInvalid extends WorkRefused {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** The integration may not do this: its ceiling lacks the permission (BR-LEA-016, Platform §12). */
export class LeadPermissionMissing extends WorkRefused {
  constructor(readonly permission: "leads.create" | "leads.assign") {
    super(`The integration may not use ${permission}.`);
  }
}

export interface IntegrationLeadInput {
  firstName?: string | undefined;
  lastName?: string | undefined;
  companyName?: string | undefined;
  email?: string | undefined;
  phone?: string | undefined;
  source?: string | undefined;
  /** Values of the workspace's own fields, by field key. */
  customFields?: Record<string, unknown> | undefined;
}

/** The most IDs a duplicate lookup returns (D121). */
const DUPLICATE_LIMIT = 5;

/**
 * `createFromIntegration`: a lead created for a delivering integration, in the caller's unit of work, under every
 * rule `createLead` applies (BR-LEA-010 to 012). The owner is the one the capture source names, an active member, whoever
 * the workspace's routing rules choose, or none; the integration never owns the lead and the self-claim rule does not
 * apply (BR-LEA-016). Audited as the integration. Returns the new lead's ID and, when routed, the choice; throws `LeadInputInvalid` or `LeadPermissionMissing`, which leave the unit
 * of work usable for recording the outcome.
 */
export async function createFromIntegration(
  tx: Transaction,
  principal: DelegatedPrincipal,
  input: IntegrationLeadInput,
  owner: string | null | LeadRouting,
): Promise<{ leadId: string; routed: RoutedOwner | null }> {
  if (!principalCan(principal, "leads.create")) throw new LeadPermissionMissing("leads.create");
  // Routing chooses as well, so it needs the same permission whether or not it then finds someone.
  if (owner !== null && !principalCan(principal, "leads.assign")) throw new LeadPermissionMissing("leads.assign");
  const parsed = createLeadInput.safeParse(withoutEmpty(input));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LeadInputInvalid(String(issue?.path[0] ?? "body"), issue?.message ?? "Check the details.");
  }
  const fields = parsed.data;
  // The capture source's lead source must still be an active option (BR-CFG-014); a refusal names the field.
  if (fields.source && !(await isActiveOption(tx, principal.workspaceId, "LEAD_SOURCE", fields.source))) {
    throw new LeadInputInvalid("source", "The capture source's lead source is no longer in the list.");
  }
  let phone: string | null = null;
  if (fields.phone) {
    const region = fields.phone.trim().startsWith("+") ? null : (await workspaceSettings(tx, principal.workspaceId)).defaultPhoneRegion;
    const result = normalizePhone(fields.phone, region);
    if (!result.ok) throw new LeadInputInvalid("phone", result.message);
    phone = result.e164;
  }
  const named = typeof owner === "string" ? owner : null;
  if (named !== null && !(await isActiveMember(tx, principal, named))) {
    throw new LeadInputInvalid("ownerMembershipId", "The capture source's owner is no longer an active member.");
  }
  const custom = await customValuesFor(tx, principal.workspaceId, fields.customFields);
  const [created] = await tx
    .insert(leads)
    .values({
      workspaceId: principal.workspaceId,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      companyName: fields.companyName ?? null,
      email: fields.email ?? null,
      phone,
      source: fields.source ?? null,
      ownerMembershipId: named,
      ...(custom ? { customValues: custom.stored } : {}),
    })
    .returning({
      id: leads.id,
      status: leads.status,
      firstName: leads.firstName,
      lastName: leads.lastName,
      companyName: leads.companyName,
      email: leads.email,
      phone: leads.phone,
      source: leads.source,
    });
  if (!created) throw new Error("Insert returned no row.");
  const routed = owner !== null && typeof owner !== "string" ? await owner.assignNew(tx, principal.workspaceId, created.id) : null;
  const ownerMembershipId = routed ? routed.ownerMembershipId : named;
  const changes: Record<string, unknown> = { status: created.status, ownerMembershipId };
  if (routed?.ruleId) changes.routingRuleId = routed.ruleId;
  for (const field of ["firstName", "lastName", "companyName", "email", "phone", "source"] as const) {
    if (created[field] !== null) changes[field] = created[field];
  }
  if (custom?.changed.length) changes.customFields = custom.changed;
  await append(tx, { type: "INTEGRATION", workspaceId: principal.workspaceId, id: principal.id, label: principal.label }, {
    action: "lead.created",
    entityType: "lead",
    entityId: created.id,
    changes,
  });
  await leadCreated(tx, { leadId: created.id, ownerMembershipId, source: created.source }, eventActorOf(principal));
  await leadAssigned(tx, { leadId: created.id, from: null, to: ownerMembershipId, ...eventActorOf(principal) });
  return { leadId: created.id, routed };
}

/**
 * `duplicateLeadIds`: active leads of the workspace with an equal normalized email or E.164 phone, newest change
 * first, at most 5. IDs only and regardless of visibility: a caller filters before showing any (BR-ACQ-007).
 */
export async function duplicateLeadIds(
  tx: Transaction,
  workspaceId: string,
  match: { normalizedEmail?: string | undefined; e164Phone?: string | undefined },
  limit = DUPLICATE_LIMIT,
): Promise<string[]> {
  const conditions = [
    ...(match.normalizedEmail ? [eq(leads.normalizedEmail, sql`lower(${match.normalizedEmail})`)] : []),
    ...(match.e164Phone ? [eq(leads.phone, match.e164Phone)] : []),
  ];
  if (conditions.length === 0) return [];
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), isNull(leads.archivedAt), or(...conditions)))
    .orderBy(desc(leads.updatedAt), desc(leads.id))
    .limit(Math.min(Math.max(1, limit), DUPLICATE_LIMIT));
  return rows.map((row) => row.id);
}

/**
 * `findActiveLeadIdsByEmail`: active leads whose normalized email is one of `emails`, with that email. IDs only and
 * regardless of visibility: a caller links or filters, never shows them as they are (BR-COM-003).
 */
export async function findActiveLeadIdsByEmail(tx: Transaction, workspaceId: string, emails: readonly string[]): Promise<Array<{ id: string; email: string }>> {
  const wanted = [...new Set(emails.map((email) => email.toLowerCase()))];
  if (wanted.length === 0) return [];
  if (wanted.length > 500) throw new Error("Look up at most 500 addresses at once.");
  const rows = await tx
    .select({ id: leads.id, email: leads.normalizedEmail })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), isNull(leads.archivedAt), inArray(leads.normalizedEmail, wanted)));
  return rows.flatMap((row) => (row.email ? [{ id: row.id, email: row.email }] : []));
}

/** Custom values to store, or the first one that cannot be, named. Required ones may be missing: nobody is there to ask. */
async function customValuesFor(tx: Transaction, workspaceId: string, input: Record<string, unknown> | undefined) {
  if (!input || Object.keys(input).length === 0) return undefined;
  try {
    return await writeCustomValues(tx, workspaceId, await customFieldSet(tx, workspaceId, "LEAD"), input, { mode: "create", enforceRequired: false });
  } catch (error) {
    if (error instanceof HttpException && error.getStatus() === 400) {
      const [field, message] = Object.entries((error.getResponse() as ApiError).error.details ?? {})[0] ?? ["customFields", error.message];
      throw new LeadInputInvalid(field, message);
    }
    throw error;
  }
}

/** Blank values from a mapping count as absent, as an empty form field does. */
function withoutEmpty(input: IntegrationLeadInput) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => (typeof value === "string" ? value.trim() !== "" : value !== undefined)));
}

/** `leadCount`: how many active leads the workspace has, for the platform's daily statistics. */
export const leadCount = (tx: Transaction, workspaceId: string): Promise<number> => tx.$count(leads, and(eq(leads.workspaceId, workspaceId), isNull(leads.archivedAt)));
