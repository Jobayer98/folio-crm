import { defineKind, type Transaction } from "../platform/public.js";

/**
 * B2 kind `lead-conversion`: what a higher module carries over from a lead to its contact, which may be a new one or one
 * that existed. Runs in the unit of work that converts the lead, so both are kept or neither.
 */
export interface LeadConversionParticipant {
  onConverted(tx: Transaction, conversion: { workspaceId: string; leadId: string; contactId: string; membershipId: string }): Promise<void>;
}

export const LeadConversions = defineKind<LeadConversionParticipant>("lead-conversion", { owner: "leads" });
