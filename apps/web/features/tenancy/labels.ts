import type { GrantScope, WorkspaceRole } from "@folio/contracts/tenancy";

export const roleLabel: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Rep",
  CUSTOM: "Custom role",
};

/** A member's role as people read it: a custom role by its name. */
export const memberRoleLabel = (member: { role: WorkspaceRole; customRoleName?: string | null }) =>
  member.role === "CUSTOM" && member.customRoleName ? member.customRoleName : roleLabel[member.role];

export const scopeLabel: Record<GrantScope, string> = {
  OWN: "Their own",
  TEAM: "Their teams'",
  DEPARTMENT: "Their department's",
  ALL: "Everyone's",
};

/** Plain names of the permissions, grouped by area, for the roles screens. Unknown keys show as written. */
export const permissionAreas: ReadonlyArray<{ area: string; permissions: ReadonlyArray<readonly [string, string]> }> = [
  {
    area: "Leads",
    permissions: [
      ["leads.read", "See leads"],
      ["leads.create", "Create leads"],
      ["leads.update", "Edit leads"],
      ["leads.assign", "Assign leads to others"],
      ["leads.archive", "Archive and restore leads"],
      ["leads.convert", "Convert leads"],
      ["scoring.manage", "Set up lead scoring"],
    ],
  },
  {
    area: "Automation",
    permissions: [
      ["automation.read", "See automation rules and their runs"],
      ["automation.manage", "Set up automation rules"],
      ["routing.manage", "Set up lead routing"],
    ],
  },
  {
    area: "Contacts",
    permissions: [
      ["contacts.read", "See contacts"],
      ["contacts.create", "Create contacts"],
      ["contacts.update", "Edit contacts"],
      ["contacts.reassign", "Give contacts to others"],
      ["contacts.archive", "Archive and restore contacts"],
      ["contacts.merge", "Merge contacts"],
    ],
  },
  {
    area: "Companies",
    permissions: [
      ["companies.read", "See companies"],
      ["companies.create", "Create companies"],
      ["companies.update", "Edit companies"],
      ["companies.reassign", "Give companies to others"],
      ["companies.archive", "Archive and restore companies"],
      ["companies.merge", "Merge companies"],
    ],
  },
  {
    area: "Deals",
    permissions: [
      ["deals.read", "See deals"],
      ["deals.create", "Create deals"],
      ["deals.update", "Edit and move deals"],
      ["deals.reassign", "Give deals to others"],
      ["deals.archive", "Archive and restore deals"],
      ["pipelines.read", "See pipelines"],
      ["pipelines.manage", "Set up pipelines"],
    ],
  },
  {
    area: "Activities and tasks",
    permissions: [
      ["activities.read", "See activities"],
      ["activities.log", "Log calls, emails and notes"],
      ["activities.update", "Edit activities"],
      ["activities.archive", "Archive activities"],
      ["tasks.read", "See tasks"],
      ["tasks.create", "Create tasks"],
      ["tasks.update", "Edit, complete and assign tasks"],
    ],
  },
  {
    area: "Calendar",
    permissions: [
      ["meetings.read", "See meetings"],
      ["meetings.write", "Schedule and change meetings"],
      ["booking-pages.manage", "Publish booking pages"],
    ],
  },
  {
    area: "Conversations",
    permissions: [
      ["conversations.read", "See conversations"],
      ["conversations.reply", "Reply and send emails"],
      ["mailbox.connect", "Connect their own mailbox"],
      ["inboxes.manage", "Manage inboxes and shared mailboxes"],
      ["templates.manage", "Manage shared email templates"],
      ["consent.write", "Record consent to messages"],
    ],
  },
  {
    area: "Marketing",
    permissions: [["segments.manage", "Build segments of contacts and leads"]],
  },
  {
    area: "Support tickets",
    permissions: [
      ["tickets.read", "See tickets"],
      ["tickets.write", "Create and change tickets"],
      ["sla.manage", "Set support targets and business hours"],
    ],
  },
  {
    area: "Data",
    permissions: [
      ["data.import", "Import CSV files"],
      ["data.export", "Export CSV files"],
      ["tags.manage", "Manage tags"],
      ["views.share", "Share saved views"],
      ["customization.manage", "Customize fields and pick lists"],
    ],
  },
  {
    area: "People",
    permissions: [
      ["members.read", "See members"],
      ["members.email.read", "See email addresses"],
      ["members.role.update", "Change roles"],
      ["members.deactivate", "Deactivate members"],
      ["members.reassign", "Reassign a member's records"],
      ["invitations.manage", "Invite people"],
      ["teams.read", "See teams and departments"],
      ["teams.manage", "Manage teams"],
      ["departments.manage", "Manage departments"],
      ["roles.manage", "Manage custom roles"],
    ],
  },
  {
    area: "Workspace",
    permissions: [
      ["workspace.settings.read", "See workspace settings"],
      ["workspace.settings.update", "Change workspace settings"],
      ["integrations.read", "See integrations"],
      ["integrations.manage", "Manage integrations"],
      ["audit.read", "Read the audit log"],
      ["billing.read", "See the plan and invoices"],
      ["billing.manage", "Change the plan and payment"],
      ["workspace.mfa.manage", "Require two-step sign-in"],
      ["support.access.decide", "Decide on support access"],
      ["workspace.erase", "Erase the workspace"],
    ],
  },
];

const names = new Map(permissionAreas.flatMap((group) => group.permissions));
export const permissionLabel = (permission: string) => names.get(permission) ?? permission;

/** BR-TEN-022: a user may be the active Owner of at most this many workspaces. The server enforces it (403). */
export const ownedWorkspaceCap = 10;
