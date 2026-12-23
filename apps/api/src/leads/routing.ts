import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { leads } from "@folio/database/schema/leads";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Participants, conditionOutcomes, defineKind, type Transaction } from "../platform/public.js";
import { workloadOf, workspaceSettings } from "../tenancy/public.js";
import { leadQueryFields } from "./fields.js";

/** Who routing chose for a lead, and the rule that did; no rule when the workspace's fallback was used. */
export interface RoutedOwner {
  ownerMembershipId: string | null;
  ruleId: string | null;
}

/**
 * Chooses the owner of a new lead in the unit of work that creates it (BR-AUT-013). The lead is already there, without
 * an owner; Leads assigns the answer itself. A chosen member is active and stays so until that work ends.
 */
export interface AssignmentPolicy {
  choose(tx: Transaction, lead: { workspaceId: string; leadId: string }): Promise<RoutedOwner>;
}
export const AssignmentPolicies = defineKind<AssignmentPolicy>("assignment-policy", { owner: "leads" });
/** The one policy; start-up stops without it. */
export const ROUTING_POLICY = "automation.routing";

const OPEN = ["NEW", "CONTACTED", "QUALIFIED"] as const;

@Injectable()
export class LeadRouting implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.expect(AssignmentPolicies, [ROUTING_POLICY]);
  }

  /** Gives a lead that was just inserted its owner. Part of its creation: the version stays, and the caller audits it. */
  async assignNew(tx: Transaction, workspaceId: string, leadId: string): Promise<RoutedOwner> {
    const policy = this.participants.find(AssignmentPolicies, ROUTING_POLICY);
    if (!policy) throw new Error("The routing policy is registered at start-up.");
    const routed = await policy.choose(tx, { workspaceId, leadId });
    if (routed.ownerMembershipId) {
      await tx
        .update(leads)
        .set({ ownerMembershipId: routed.ownerMembershipId })
        .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, leadId)));
    }
    return routed;
  }
}

/**
 * Which conditions a lead meets, for the workspace's routing: whoever can see the lead does not matter, because it has
 * no owner yet. A condition that no longer fits the lead's fields is not met. Never for answering a member.
 */
export async function leadMeets(tx: Transaction, workspaceId: string, leadId: string, conditions: readonly unknown[]): Promise<boolean[]> {
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const target = {
    table: leads,
    id: sql`${leads.id}`,
    fields: await leadQueryFields(tx, workspaceId),
    workspaceId,
    timeZone: timezone,
    mandatory: eq(leads.workspaceId, workspaceId),
  };
  return (await conditionOutcomes(tx, target, leadId, conditions)).map((outcome) => outcome === true);
}

/** How many open leads each member owns; one without any is absent. */
export async function openLeadCounts(tx: Transaction, workspaceId: string, owners: readonly string[]): Promise<Map<string, number>> {
  if (owners.length === 0) return new Map();
  const rows = await tx
    .select({ owner: leads.ownerMembershipId, open: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), isNull(leads.archivedAt), inArray(leads.status, [...OPEN]), workloadOf(owners, leads.ownerMembershipId)))
    .groupBy(leads.ownerMembershipId);
  return new Map(rows.flatMap((row) => (row.owner ? [[row.owner, row.open] as const] : [])));
}
