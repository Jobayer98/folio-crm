/**
 * Product catalog: modules, the entitlements a plan version can grant, add-ons and plans.
 * Only the modules marked `mvp` exist in the CRM today; the rest are sample platform data.
 */

export const AVAILABILITY = {
  ga: "Generally available",
  beta: "Beta",
  preview: "Private preview",
  planned: "Planned",
};

export const MODULES = [
  { key: "contacts", name: "Contacts", icon: "contact", mvp: true, availability: "ga", deps: [], description: "People and companies, with ownership, duplicate suggestions and history.", permissions: ["contacts.view", "contacts.edit", "companies.edit"] },
  { key: "leads", name: "Leads", icon: "user-round-plus", mvp: true, availability: "ga", deps: ["contacts"], description: "Capture, assign, qualify and convert leads.", permissions: ["leads.view", "leads.edit", "leads.convert"] },
  { key: "pipelines", name: "Pipelines", icon: "kanban", mvp: true, availability: "ga", deps: [], description: "Workspace-defined stages with win probability.", permissions: ["pipelines.manage"] },
  { key: "deals", name: "Deals", icon: "handshake", mvp: true, availability: "ga", deps: ["contacts", "pipelines"], description: "Open, move, win and lose deals on a pipeline.", permissions: ["deals.view", "deals.move", "deals.edit"] },
  { key: "activities", name: "Activities", icon: "activity", mvp: true, availability: "ga", deps: ["contacts"], description: "Logged calls, meetings, emails and notes on a timeline.", permissions: ["activities.view", "activities.create"] },
  { key: "tasks", name: "Tasks", icon: "list-checks", mvp: true, availability: "ga", deps: [], description: "Assigned tasks with due dates and reminders.", permissions: ["tasks.view", "tasks.edit"] },
  { key: "analytics", name: "Analytics", icon: "chart-column", mvp: true, availability: "ga", deps: ["deals"], description: "Sales, lead and activity reports within a member’s visibility.", permissions: ["reports.view", "reports.export"] },
  { key: "communication", name: "Communication", icon: "messages-square", mvp: false, availability: "beta", deps: ["contacts", "activities"], description: "Connected mailboxes and a shared inbox.", permissions: ["inbox.view", "inbox.reply"] },
  { key: "automation", name: "Automation", icon: "workflow", mvp: false, availability: "beta", deps: ["leads", "tasks"], description: "Trigger-based rules that create tasks, assign records and send email.", permissions: ["automations.manage"] },
  { key: "lead_capture", name: "Lead Capture", icon: "inbox", mvp: false, availability: "beta", deps: ["leads"], description: "Embeddable forms and ad lead intake.", permissions: ["forms.manage"] },
  { key: "website_builder", name: "Website Builder", icon: "panels-top-left", mvp: false, availability: "preview", deps: ["lead_capture"], description: "Landing pages that feed leads into the CRM.", permissions: ["sites.manage"] },
  { key: "ai_agent", name: "AI Agent", icon: "bot", mvp: false, availability: "planned", deps: ["communication", "automation"], description: "Drafts replies and follow-ups for a person to approve.", permissions: ["agents.manage"] },
];

/**
 * Entitlement types: `boolean` on or off, `number` a fixed value, `limit` a ceiling that may be
 * unlimited, `quota` an allowance that resets every month and may be unlimited.
 */
export const ENTITLEMENTS = [
  { key: "members", label: "Team members", type: "limit", group: "limits", unit: "members" },
  { key: "workspaces", label: "Workspaces", type: "limit", group: "limits", unit: "workspaces" },
  { key: "contacts", label: "Contacts stored", type: "limit", group: "limits", unit: "contacts", module: "contacts" },
  { key: "pipelines", label: "Pipelines", type: "limit", group: "limits", unit: "pipelines", module: "pipelines" },
  { key: "storage_gb", label: "File storage (GB)", type: "limit", group: "limits", unit: "GB" },
  { key: "email_sends", label: "Email sends", type: "quota", group: "limits", unit: "per month", module: "communication" },
  { key: "automation_runs", label: "Automation runs", type: "quota", group: "limits", unit: "per month", module: "automation" },
  { key: "ai_credits", label: "AI credits", type: "quota", group: "limits", unit: "per month", module: "ai_agent" },
  { key: "custom_fields", label: "Custom fields", type: "boolean", group: "features", module: "contacts" },
  { key: "duplicate_detection", label: "Duplicate detection", type: "boolean", group: "features", module: "contacts" },
  { key: "advanced_reports", label: "Advanced reports", type: "boolean", group: "features", module: "analytics" },
  { key: "data_export", label: "Data export", type: "boolean", group: "features" },
  { key: "api_access", label: "API access", type: "boolean", group: "features" },
  { key: "sso", label: "Single sign-on", type: "boolean", group: "features" },
  { key: "priority_support", label: "Priority support", type: "boolean", group: "features" },
  { key: "audit_retention_days", label: "Audit history (days)", type: "number", group: "features", unit: "days" },
];

export const ADDONS = [
  { id: "addon_members", name: "Extra members (pack of 5)", monthly: 25, grants: { members: 5 } },
  { id: "addon_storage", name: "Extra storage (50 GB)", monthly: 10, grants: { storage_gb: 50 } },
  { id: "addon_email", name: "Email pack (10,000 a month)", monthly: 15, grants: { email_sends: 10000 } },
  { id: "addon_ai", name: "AI credit pack (1,000 a month)", monthly: 30, grants: { ai_credits: 1000 } },
  { id: "addon_support", name: "Priority support", monthly: 49, grants: { priority_support: true } },
];

const CORE = ["contacts", "leads", "pipelines", "deals", "activities", "tasks"];

const entitlements = (values) => ({
  members: 5, workspaces: 1, contacts: 2000, pipelines: 2, storage_gb: 5,
  email_sends: 0, automation_runs: 0, ai_credits: 0,
  custom_fields: false, duplicate_detection: true, advanced_reports: false, data_export: true,
  api_access: false, sso: false, priority_support: false, audit_retention_days: 90,
  ...values,
});

const version = (v, status, publishedAt, monthly, annual, trialDays, modules, values, note, addons = ["addon_members", "addon_storage"]) => ({
  version: v, status, publishedAt, publishedBy: publishedAt ? "adm_amara" : null,
  pricing: { monthly, annual }, trialDays, modules, entitlements: entitlements(values), addons, note,
});

const GROWTH_MODULES = [...CORE, "analytics", "communication", "automation"];

export function seedPlans() {
  return [
    {
      id: "plan_starter", name: "Starter", description: "For a small team running its first pipeline.", status: "active", createdAt: "2025-01-06T10:00:00Z",
      versions: [
        version(1, "superseded", "2025-01-06T10:00:00Z", 24, 240, 14, CORE, { members: 3, contacts: 1000 }, "Launch pricing"),
        version(2, "published", "2025-12-01T09:00:00Z", 29, 290, 14, CORE, {}, "Raised member and contact limits"),
      ],
    },
    {
      id: "plan_growth", name: "Growth", description: "Reporting, shared inbox and automation for growing teams.", status: "active", createdAt: "2025-01-06T10:00:00Z",
      versions: [
        version(1, "superseded", "2025-01-06T10:00:00Z", 59, 590, 14, [...CORE, "analytics"], { members: 10, workspaces: 2, contacts: 10000, pipelines: 5, storage_gb: 20, custom_fields: true, audit_retention_days: 180 }, "Launch pricing"),
        version(2, "superseded", "2025-06-02T09:00:00Z", 69, 690, 14, [...CORE, "analytics", "communication"], { members: 15, workspaces: 3, contacts: 20000, pipelines: 10, storage_gb: 40, email_sends: 5000, custom_fields: true, advanced_reports: true, audit_retention_days: 365 }, "Added Communication (beta)", ["addon_members", "addon_storage", "addon_email"]),
        version(3, "published", "2026-04-07T09:00:00Z", 79, 790, 14, [...GROWTH_MODULES, "lead_capture"], { members: 20, workspaces: 3, contacts: 25000, pipelines: 10, storage_gb: 50, email_sends: 10000, automation_runs: 5000, custom_fields: true, advanced_reports: true, api_access: true, audit_retention_days: 365 }, "Added Automation and Lead Capture", ["addon_members", "addon_storage", "addon_email", "addon_support"]),
        version(4, "draft", null, 89, 890, 14, [...GROWTH_MODULES, "lead_capture", "website_builder"], { members: 25, workspaces: 3, contacts: 30000, pipelines: 10, storage_gb: 50, email_sends: 10000, automation_runs: 5000, custom_fields: true, advanced_reports: true, api_access: true, audit_retention_days: 365 }, "Proposed: Website Builder and five more members", ["addon_members", "addon_storage", "addon_email", "addon_support"]),
      ],
    },
    {
      id: "plan_scale", name: "Scale", description: "Multiple workspaces and higher limits for established teams.", status: "active", createdAt: "2025-01-06T10:00:00Z",
      versions: [
        version(1, "superseded", "2025-01-06T10:00:00Z", 179, 1790, 14, GROWTH_MODULES, { members: 60, workspaces: 10, contacts: 75000, pipelines: "unlimited", storage_gb: 200, email_sends: 40000, automation_runs: 30000, custom_fields: true, advanced_reports: true, api_access: true, audit_retention_days: 730 }, "Launch pricing"),
        version(2, "published", "2025-09-15T09:00:00Z", 199, 1990, 14, [...GROWTH_MODULES, "lead_capture", "website_builder"], { members: 75, workspaces: 10, contacts: 100000, pipelines: "unlimited", storage_gb: 250, email_sends: 50000, automation_runs: 50000, custom_fields: true, advanced_reports: true, api_access: true, priority_support: true, audit_retention_days: 730 }, "Priority support included", ["addon_members", "addon_storage", "addon_email"]),
      ],
    },
    {
      id: "plan_enterprise", name: "Enterprise", description: "Unlimited members, single sign-on and long audit history.", status: "active", createdAt: "2025-01-06T10:00:00Z",
      versions: [
        version(1, "published", "2025-01-06T10:00:00Z", 599, 5990, 30, [...GROWTH_MODULES, "lead_capture", "website_builder"], { members: "unlimited", workspaces: 25, contacts: "unlimited", pipelines: "unlimited", storage_gb: 1000, email_sends: 250000, automation_runs: "unlimited", custom_fields: true, advanced_reports: true, api_access: true, sso: true, priority_support: true, audit_retention_days: 1095 }, "Launch pricing", ["addon_storage", "addon_email"]),
      ],
    },
    {
      id: "plan_agency", name: "Agency Partner", description: "Client workspaces for agencies. Not yet on sale.", status: "draft", createdAt: "2026-11-20T11:00:00Z",
      versions: [
        version(1, "draft", null, 349, 3490, 14, [...GROWTH_MODULES, "lead_capture"], { members: 60, workspaces: 30, contacts: 150000, pipelines: "unlimited", storage_gb: 300, email_sends: 60000, automation_runs: 60000, custom_fields: true, advanced_reports: true, api_access: true, priority_support: true, audit_retention_days: 730 }, "First draft"),
      ],
    },
    {
      id: "plan_early", name: "Early Access", description: "Pre-launch plan kept for its original subscribers.", status: "archived", createdAt: "2025-01-02T10:00:00Z", archivedAt: "2025-03-01T10:00:00Z",
      versions: [version(1, "published", "2025-01-02T10:00:00Z", 19, 190, 14, CORE, {}, "Pre-launch", [])],
    },
  ];
}
