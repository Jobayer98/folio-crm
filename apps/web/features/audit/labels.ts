// Words for what the audit log holds. Every action the API writes has a sentence here; a test compares the two.

export const actionLabel: Record<string, string> = {
  "activity.archived": "Archived an activity",
  "activity.logged": "Logged an activity",
  "activity.updated": "Changed an activity",
  "company.archived": "Archived a company",
  "company.created": "Created a company",
  "company.reassigned": "Changed a company's owner",
  "company.restored": "Restored a company",
  "company.updated": "Changed a company",
  "contact.archived": "Archived a contact",
  "contact.created": "Created a contact",
  "contact.reassigned": "Changed a contact's owner",
  "contact.restored": "Restored a contact",
  "contact.updated": "Changed a contact",
  "deal.archived": "Archived a deal",
  "deal.contact-added": "Added a contact to a deal",
  "deal.contact-removed": "Removed a contact from a deal",
  "deal.created": "Created a deal",
  "deal.lost": "Marked a deal as lost",
  "deal.moved": "Moved a deal to another stage",
  "deal.reassigned": "Changed a deal's owner",
  "deal.reopened": "Reopened a deal",
  "deal.restored": "Restored a deal",
  "deal.updated": "Changed a deal",
  "deal.won": "Marked a deal as won",
  "event.replayed": "Ran a failed background step again",
  "integration.connected": "Connected an integration",
  "integration.renamed": "Renamed an integration",
  "integration.secret-rotated": "Issued a new signing secret",
  "integration.reauthorized": "Reauthorized a connection",
  "integration.disconnected": "Disconnected a connection",
  "integration.status-changed": "Connection status changed",
  "integration.delivery-replayed": "Retried a failed delivery",
  "invitation.accepted": "Accepted an invitation",
  "invitation.issued": "Sent an invitation",
  "invitation.resent": "Sent an invitation again",
  "invitation.revoked": "Withdrew an invitation",
  "lead.archived": "Archived a lead",
  "lead.converted": "Converted a lead",
  "lead.created": "Created a lead",
  "lead.disqualified": "Disqualified a lead",
  "lead.reassigned": "Changed a lead's owner",
  "lead.restored": "Restored a lead",
  "lead.status-changed": "Changed a lead's status",
  "lead.updated": "Changed a lead",
  "membership.deactivated": "Deactivated a member",
  "membership.role-changed": "Changed a member's role",
  "pipeline.archived": "Archived a pipeline",
  "pipeline.created": "Created a pipeline",
  "pipeline.restored": "Restored a pipeline",
  "pipeline.updated": "Renamed a pipeline",
  "reminder.cancelled": "Cancelled a reminder",
  "reminder.rescheduled": "Moved a reminder",
  "reminder.scheduled": "Set a reminder",
  "stage.archived": "Archived a stage",
  "stage.created": "Created a stage",
  "stage.restored": "Restored a stage",
  "stage.updated": "Changed a stage",
  "task.cancelled": "Cancelled a task",
  "task.completed": "Completed a task",
  "task.created": "Created a task",
  "task.reassigned": "Changed who a task is assigned to",
  "task.reopened": "Reopened a task",
  "task.updated": "Changed a task",
  "team.created": "Created a team",
  "team.deleted": "Deleted a team",
  "team.manager-changed": "Changed a team's manager",
  "team.member-added": "Added a member to a team",
  "team.member-removed": "Removed a member from a team",
  "team.renamed": "Renamed a team",
  "workspace.created": "Created the workspace",
  "workspace.updated": "Changed the workspace settings",
  "workspace.erasure-requested": "Requested erasure of the workspace",
  "workspace.erasure-cancelled": "Cancelled erasure of the workspace",
};

export const entityLabel: Record<string, string> = {
  activity: "Activity",
  company: "Company",
  contact: "Contact",
  deal: "Deal",
  event: "Background step",
  integration: "Integration",
  invitation: "Invitation",
  lead: "Lead",
  membership: "Member",
  pipeline: "Pipeline",
  reminder: "Reminder",
  stage: "Stage",
  task: "Task",
  team: "Team",
  workspace: "Workspace",
};

/** Names for fields that their key, split into words, would not name well. */
const fieldLabel: Record<string, string> = {
  ownerMembershipId: "Owner",
  assigneeMembershipId: "Assignee",
  membershipId: "Member",
  stageId: "Stage",
  pipelineId: "Pipeline",
  companyId: "Company",
  contactId: "Contact",
  contactIds: "Contacts",
  dealId: "Deal",
  taskId: "Task",
  dueAt: "Due",
  remindAt: "Reminder time",
  occurredAt: "Happened at",
  expiresAt: "Expires",
  isPrimary: "Primary contact",
  isManager: "Team manager",
  lostReason: "Reason for losing",
  stageCount: "Number of stages",
  target: "Record",
  replaced: "Replaced an earlier invitation",
  reactivated: "Returning member",
  managerFlagsCleared: "No longer manager of",
};

/** "WALK_IN" as "Walk in". */
export function sentence(text: string) {
  const words = text.replaceAll(/[_-]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
/** "expectedCloseDate" as "Expected close date". */
export const fieldName = (key: string) =>
  Object.hasOwn(fieldLabel, key) ? (fieldLabel[key] as string) : sentence(key.replace(/([a-z])([A-Z])/g, "$1 $2"));
export const entityName = (type: string) => (Object.hasOwn(entityLabel, type) ? (entityLabel[type] as string) : sentence(type));
/** What was done; an action without a sentence here reads as "Deal: contact added". */
export function actionName(action: string) {
  if (Object.hasOwn(actionLabel, action)) return actionLabel[action] as string;
  const [record = "", verb = ""] = action.split(".");
  return `${sentence(record)}: ${sentence(verb).toLowerCase()}`;
}
