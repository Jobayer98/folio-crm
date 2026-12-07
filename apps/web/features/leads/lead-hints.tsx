"use client";
import { DuplicateHintPanel, hintsApi, matchReason, useDuplicateHints, type PersonHintInput } from "../customers/public";
import { leadHints } from "./api";
import { statusLabel } from "./labels";

/**
 * Possible duplicates for the lead form (REQ-LEA-006, US-LEA-005, wireframe C04): look-alike leads and contacts by
 * email or phone in one panel. Lead emails and phones need not be unique, so the panel only informs (AC-LEA-004).
 * The edited lead is excluded from the lead matches.
 */
export function LeadHints({
  workspaceId,
  input,
  leadId,
}: {
  workspaceId: string;
  input: PersonHintInput | null;
  leadId?: string | undefined;
}) {
  const leads = useDuplicateHints(workspaceId, "leads", input && { ...input, excludeId: leadId }, leadHints);
  const contacts = useDuplicateHints(workspaceId, "contacts", input && { ...input, excludeId: undefined }, hintsApi.contacts);
  return (
    <DuplicateHintPanel
      id="lead-duplicates"
      title="Possible duplicates"
      note="Lead emails and phone numbers don't have to be unique. You can still save."
      hints={[
        ...leads.map((match) => ({
          id: match.id,
          href: `/w/${workspaceId}/leads/${match.id}`,
          name: match.name || "Unnamed lead",
          detail: `Lead · ${statusLabel[match.status]}`,
          reason: matchReason(match.matchedOn),
        })),
        ...contacts.map((match) => ({
          id: match.id,
          href: `/w/${workspaceId}/contacts/${match.id}`,
          name: match.name || "Unnamed contact",
          detail: match.companyName ? `Contact · ${match.companyName}` : "Contact",
          reason: matchReason(match.matchedOn),
        })),
      ]}
    />
  );
}
