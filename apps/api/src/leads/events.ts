import type { LeadStatus } from "@folio/contracts/leads";
import { leadAssignments } from "@folio/database/schema/leads";
import { sql } from "drizzle-orm";
import { outbox, type EventActor, type Transaction } from "../platform/public.js";

/** EVT-leads.lead-assigned.v1: a lead got an owner other than the one it had. */
export const leadAssignedEvent = { type: "leads.lead-assigned", version: 1 } as const;
export interface LeadAssignedPayloadV1 {
  leadId: string;
  fromMembershipId: string | null;
  toMembershipId: string;
  /** The bulk reassignment or import that moved it, so its notifications collapse (BR-NTF-002). */
  jobId: string | null;
}

/**
 * Records whose lead it became and adds the event, both in the caller's unit of work; nothing when the lead has no owner
 * now or kept its owner. Every change of a lead's owner calls it, because reports count assignments from these records.
 */
export async function leadAssigned(
  tx: Transaction,
  { leadId, from, to, jobId, ...actor }: { leadId: string; from: string | null; to: string | null; jobId?: string | null } & EventActor,
) {
  if (!to || to === from) return;
  await tx.insert(leadAssignments).values({
    // From the tenant context, as the event's, so neither can name another workspace.
    workspaceId: sql`nullif(current_setting('app.workspace_id', true), '')::uuid`,
    leadId,
    ownerMembershipId: to,
  });
  const payload: LeadAssignedPayloadV1 = { leadId, fromMembershipId: from, toMembershipId: to, jobId: jobId ?? null };
  await outbox.add(tx, { ...leadAssignedEvent, payload: { ...payload }, ...actor });
}

/** EVT-leads.lead-created.v1: one new lead, by a member, an integration or a rule. An import's leads emit none. */
export const leadCreatedEvent = { type: "leads.lead-created", version: 1 } as const;
export interface LeadCreatedPayloadV1 {
  leadId: string;
  ownerMembershipId: string | null;
  source: string | null;
}
export async function leadCreated(tx: Transaction, payload: LeadCreatedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...leadCreatedEvent, payload: { ...payload }, ...actor });
}

/** EVT-leads.lead-status-changed.v1: a lead moved to another status, except by conversion. */
export const leadStatusChangedEvent = { type: "leads.lead-status-changed", version: 1 } as const;
export interface LeadStatusChangedPayloadV1 {
  leadId: string;
  from: LeadStatus;
  to: LeadStatus;
}
export async function leadStatusChanged(tx: Transaction, payload: LeadStatusChangedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...leadStatusChangedEvent, payload: { ...payload }, ...actor });
}

/** EVT-leads.lead-converted.v1: a lead became a contact, and maybe a company and a deal. */
export const leadConvertedEvent = { type: "leads.lead-converted", version: 1 } as const;
export interface LeadConvertedPayloadV1 {
  leadId: string;
  contactId: string;
  companyId: string | null;
  dealId: string | null;
}
export async function leadConverted(tx: Transaction, payload: LeadConvertedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...leadConvertedEvent, payload: { ...payload }, ...actor });
}
