// Leads' public interface. Other contexts import only from here.
// Engagement checks that an activity's lead is visible through `assertVisible`, and adds converted lead history to
// contact and deal timelines through `convertedLeadsFor`.
export { assertVisible, convertedLeadsFor, type ConvertedInto } from "./references.js";
// Engagement names a task's lead through `summaries`.
export { summaries, type LeadSummary } from "./references.js";
// Analytics runs filters over visible leads through `LeadQueries`, and answers with the list's own response shape.
export { LeadQueries } from "./queries.js";
export { LeadListResponse } from "./types.js";
/** Lead conversion for the dashboard, and each member's leads for the team report. */
export { LeadReports, type MemberLeads } from "./reports.js";
// Automation and saved views evaluate stored conditions over leads through `leadConditionTarget`.
export { leadConditionTarget } from "./conditions.js";
// Acquisition creates leads for integrations and records which leads a submission matches.
export { LeadInputInvalid, LeadPermissionMissing, createFromIntegration, duplicateLeadIds, type IntegrationLeadInput } from "./integration.js";
// Automation registers the workspace's lead routing (`AssignmentPolicies`) and reads what it needs of a lead.
export { AssignmentPolicies, LeadRouting, ROUTING_POLICY, leadMeets, openLeadCounts, type AssignmentPolicy, type RoutedOwner } from "./routing.js";
// Conversations links email to leads by address (IDs only, regardless of visibility), applies its scope through the
// leads a member can see, and creates a lead from a conversation through `Leads.createIn`, as that member.
export { findActiveLeadIdsByEmail } from "./integration.js";
// Acquisition counts what became of captured leads through `visibleActiveLeads`.
export { mergeValues, visibleActiveLeads, visibleLeadIds } from "./references.js";
export { Leads, type LeadView } from "./leads.js";
export { CreateLeadInput } from "./types.js";
export {
  leadAssignedEvent,
  leadConvertedEvent,
  leadCreatedEvent,
  leadStatusChangedEvent,
  type LeadAssignedPayloadV1,
  type LeadConvertedPayloadV1,
  type LeadCreatedPayloadV1,
  type LeadStatusChangedPayloadV1,
} from "./events.js";
export { leadFacts } from "./references.js";
// Calendar emails a lead the invitation to a meeting.
export { leadAddress } from "./references.js";
// Files lets a member attach a file to a lead as they may change it.
export { leadAccess } from "./references.js";
// Conversations keeps consent with the person: with the contact once the lead is converted.
export { LeadConversions, type LeadConversionParticipant } from "./conversion-kind.js";
export { convertedContacts, lockLead } from "./references.js";
// The platform's console counts what a business has, never what it is.
export { leadCount } from "./integration.js";
