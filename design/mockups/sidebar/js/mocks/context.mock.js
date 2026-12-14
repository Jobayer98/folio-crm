// Mock data that a real backend would own: roles, plans, flags, workspaces, people. Nothing here is a security rule
// the browser may be trusted to enforce; see README "Visibility is not authorization".
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});

  const PERMISSION_AREAS = [
    ["Everyday", ["dashboard.view", "tasks.view", "tasks.create", "inbox.view"]],
    ["CRM", ["contacts.view", "contacts.create", "companies.view", "companies.create", "leads.view", "leads.create", "deals.view", "deals.create", "pipelines.view"]],
    ["Communication", ["conversations.view", "email.view", "email.templates.manage", "calls.view"]],
    ["Marketing", ["campaigns.view", "campaigns.create", "forms.view", "ads.view", "websites.view"]],
    ["Automation and analytics", ["workflows.view", "agents.view", "reports.view", "dashboards.view"]],
    ["Administration", ["integrations.view", "settings.view", "members.manage", "billing.view", "navigation.manage"]],
  ];
  const ALL = PERMISSION_AREAS.flatMap(([, list]) => list);
  const without = (...drop) => ALL.filter((p) => !drop.includes(p));

  const EVERYDAY = ["dashboard.view", "tasks.view", "tasks.create", "inbox.view"];
  const RECORDS = ["contacts.view", "contacts.create", "companies.view", "companies.create", "leads.view", "leads.create", "deals.view", "deals.create"];

  // Visibility is decided by permissions only; a role is just a named bundle of them.
  const ROLES = {
    owner: { label: "Workspace Owner", permissions: ALL },
    admin: { label: "Administrator", permissions: without("billing.view") },
    salesManager: { label: "Sales Manager", permissions: [...EVERYDAY, ...RECORDS, "pipelines.view", "conversations.view", "email.view", "email.templates.manage", "calls.view", "reports.view", "dashboards.view", "workflows.view", "settings.view"] },
    salesRep: { label: "Sales Representative", permissions: [...EVERYDAY, ...RECORDS, "email.view", "calls.view"] },
    marketing: { label: "Marketing Manager", permissions: [...EVERYDAY, "contacts.view", "leads.view", "leads.create", "email.view", "email.templates.manage", "campaigns.view", "campaigns.create", "forms.view", "ads.view", "websites.view", "workflows.view", "reports.view", "dashboards.view"] },
    support: { label: "Support Agent", permissions: ["tasks.view", "tasks.create", "inbox.view", "contacts.view", "companies.view", "conversations.view", "email.view", "calls.view"] },
    custom: { label: "Custom Role", permissions: ["dashboard.view", "tasks.view", "contacts.view", "deals.view", "reports.view"] },
  };

  const PEOPLE = {
    owner: { id: "u-amara", name: "Amara Okafor", initials: "AO", email: "amara@example.com" },
    admin: { id: "u-daniel", name: "Daniel Reyes", initials: "DR", email: "daniel@example.com" },
    salesManager: { id: "u-priya", name: "Priya Nair", initials: "PN", email: "priya@example.com" },
    salesRep: { id: "u-tomas", name: "Tomás Lindqvist", initials: "TL", email: "tomas@example.com" },
    marketing: { id: "u-hana", name: "Hana Kobayashi", initials: "HK", email: "hana@example.com" },
    support: { id: "u-marcus", name: "Marcus Bell", initials: "MB", email: "marcus@example.com" },
    custom: { id: "u-lena", name: "Lena Fischer", initials: "LF", email: "lena@example.com" },
  };

  const PLANS = {
    starter: { label: "Starter", modules: ["core", "crm", "communication"] },
    professional: { label: "Professional", modules: ["core", "crm", "communication", "marketing", "automation", "analytics", "integrations"] },
    enterprise: { label: "Enterprise", modules: ["core", "crm", "communication", "marketing", "automation", "analytics", "integrations", "sites", "ai"] },
  };

  const MODULES = { core: "Core", crm: "CRM", communication: "Communication", marketing: "Marketing", automation: "Automation", analytics: "Analytics", integrations: "Integrations", sites: "Sites", ai: "AI" };

  const FLAGS = { aiAgents: "AI Agents", advancedAnalytics: "Advanced Analytics", websiteBuilder: "Website Builder", marketingAutomation: "Marketing Automation", customNavigation: "Custom Navigation" };
  const flags = (on) => Object.fromEntries(Object.keys(FLAGS).map((k) => [k, on.includes(k)]));

  const WORKSPACES = {
    folio: {
      name: "Folio Technologies", initials: "FT", plan: "enterprise", role: "admin",
      modules: Object.keys(MODULES), flags: flags(Object.keys(FLAGS)),
      roleAdjustments: {}, overrides: {},
    },
    acme: {
      name: "Acme Corporation", initials: "AC", plan: "professional", role: "owner",
      modules: ["core", "crm", "communication", "marketing", "automation", "analytics", "integrations"],
      flags: flags(["advancedAnalytics", "marketingAutomation", "customNavigation"]),
      roleAdjustments: {},
      overrides: { groups: { crm: { label: "Customers" } }, items: {} },
    },
    realty: {
      name: "Real Estate Agency", initials: "RE", plan: "professional", role: "salesManager",
      modules: ["core", "crm", "communication", "marketing", "analytics", "integrations", "sites"],
      flags: flags(["websiteBuilder", "customNavigation"]),
      roleAdjustments: { salesRep: { remove: ["companies.view", "companies.create"] } },
      overrides: { groups: { crm: { label: "Property sales" } }, items: { contacts: { label: "Clients" }, deals: { label: "Listings", order: 1 }, calls: { groupId: "crm" } } },
    },
    edu: {
      name: "Education Agency", initials: "EA", plan: "starter", role: "owner",
      modules: ["core", "crm", "communication", "marketing", "automation", "integrations", "ai"],
      flags: flags(["aiAgents", "marketingAutomation", "customNavigation"]),
      roleAdjustments: { support: { add: ["leads.view"] } },
      overrides: { groups: { crm: { label: "Admissions" } }, items: { leads: { label: "Applicants" }, contacts: { label: "Students" }, deals: { label: "Enrolments" } } },
    },
  };

  FolioNav.mocks = { ROLES, PEOPLE, PLANS, MODULES, FLAGS, WORKSPACES, PERMISSION_AREAS };
})(globalThis);
