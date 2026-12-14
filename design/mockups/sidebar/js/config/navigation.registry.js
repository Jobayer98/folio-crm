// Navigation registry: every destination the product knows about, as data. Adding a module means adding rows here;
// the sidebar renderer, search, breadcrumb and management page pick them up without changes.
//
// id            stable, never reused (preferences and workspace overrides point at it)
// path          route identifier; workspaces can never change it
// permissions   what the signed-in user must hold ("all" by default, "any" with permissionMode)
// requiredModules / featureFlag   what the workspace must have
// essential     cannot be hidden by a workspace or a user
// customizable  false = a workspace cannot rename, move or hide it
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});

  let order = 0;
  const item = (id, groupId, label, extra = {}) =>
    Object.freeze({
      id, groupId, label, type: "link", order: (order += 10),
      pinnable: true, customizable: true, permissionMode: "all", ...extra,
    });
  const child = (id, parentId, groupId, label, extra = {}) => item(id, groupId, label, { parentId, ...extra });
  const submenu = (id, groupId, label, extra = {}) => item(id, groupId, label, { type: "submenu", pinnable: false, ...extra });
  const need = (permission, module, extra = {}) => ({ permissions: [permission], requiredModules: [module], ...extra });

  FolioNav.registry = Object.freeze([
    // Overview
    item("dashboard", "overview", "Dashboard", { icon: "layout-dashboard", path: "/dashboard", essential: true, page: "dashboard", keywords: ["home", "overview"], ...need("dashboard.view", "core") }),
    item("tasks", "overview", "My Tasks", { icon: "list-checks", path: "/tasks", badge: { type: "count", value: 7 }, page: "tasks", keywords: ["todo", "follow-up"], ...need("tasks.view", "core") }),
    item("inbox", "overview", "Inbox", { icon: "inbox", path: "/inbox", badge: { type: "count", value: 12 }, page: "inbox", keywords: ["notifications", "mentions"], ...need("inbox.view", "core") }),

    // CRM
    item("contacts", "crm", "Contacts", { icon: "users-round", path: "/contacts", page: "list", keywords: ["people"], ...need("contacts.view", "crm") }),
    item("companies", "crm", "Companies", { icon: "building-2", path: "/companies", page: "list", keywords: ["accounts", "organisations"], ...need("companies.view", "crm") }),
    item("leads", "crm", "Leads", { icon: "user-round-search", path: "/leads", badge: { type: "count", value: 3 }, page: "list", keywords: ["prospects", "enquiries"], ...need("leads.view", "crm") }),
    item("deals", "crm", "Deals", { icon: "handshake", path: "/deals", page: "board", keywords: ["opportunities", "sales"], ...need("deals.view", "crm") }),
    item("pipelines", "crm", "Pipelines", { icon: "kanban", path: "/pipelines", page: "settings", keywords: ["stages"], ...need("pipelines.view", "crm") }),

    // Communication
    item("conversations", "communication", "Conversations", { icon: "messages-square", path: "/conversations", badge: { type: "dot", value: "Unread messages" }, page: "inbox", keywords: ["chat"], ...need("conversations.view", "communication") }),
    submenu("email", "communication", "Email", { icon: "mail", ...need("email.view", "communication") }),
    child("email-inbox", "email", "communication", "Shared inbox", { path: "/email/inbox", page: "inbox", ...need("email.view", "communication") }),
    child("email-sent", "email", "communication", "Sent", { path: "/email/sent", page: "inbox", ...need("email.view", "communication") }),
    child("email-templates", "email", "communication", "Templates and saved snippets for the whole team", { path: "/email/templates", page: "list", keywords: ["snippets"], ...need("email.templates.manage", "communication") }),
    item("calls", "communication", "Calls", { icon: "phone", path: "/calls", page: "list", keywords: ["phone", "dialer"], ...need("calls.view", "communication") }),

    // Marketing (up to three levels: Campaigns > Email campaigns > Journeys)
    submenu("campaigns", "marketing", "Campaigns", { icon: "megaphone", ...need("campaigns.view", "marketing") }),
    child("campaigns-all", "campaigns", "marketing", "All campaigns", { path: "/campaigns", page: "list", ...need("campaigns.view", "marketing") }),
    child("campaigns-email", "campaigns", "marketing", "Email campaigns", { type: "submenu", pinnable: false, ...need("campaigns.view", "marketing") }),
    child("newsletters", "campaigns-email", "marketing", "Newsletters", { path: "/campaigns/email/newsletters", page: "list", ...need("campaigns.view", "marketing") }),
    child("journeys", "campaigns-email", "marketing", "Journeys", { path: "/campaigns/email/journeys", page: "list", featureFlag: "marketingAutomation", badge: { type: "label", value: "New" }, keywords: ["drip", "sequences"], ...need("campaigns.view", "marketing") }),
    item("forms", "marketing", "Forms", { icon: "file-text", path: "/forms", page: "list", keywords: ["lead capture"], ...need("forms.view", "marketing") }),
    item("ads", "marketing", "Ads", { icon: "badge-dollar-sign", path: "/ads", page: "list", disabled: true, disabledReason: "Connect an ad account first", ...need("ads.view", "marketing") }),
    submenu("websites", "marketing", "Websites", { icon: "globe", featureFlag: "websiteBuilder", ...need("websites.view", "sites") }),
    child("site-pages", "websites", "marketing", "Pages", { path: "/websites/pages", page: "list", featureFlag: "websiteBuilder", ...need("websites.view", "sites") }),
    child("site-domains", "websites", "marketing", "Domains", { path: "/websites/domains", page: "list", featureFlag: "websiteBuilder", ...need("websites.view", "sites") }),

    // Automation
    item("workflows", "automation", "Workflows", { icon: "workflow", path: "/workflows", page: "list", keywords: ["automations", "rules"], ...need("workflows.view", "automation") }),
    item("ai-agents", "automation", "AI Agents", { icon: "bot", path: "/ai-agents", page: "list", featureFlag: "aiAgents", badge: { type: "label", value: "Beta" }, keywords: ["assistant"], ...need("agents.view", "ai") }),

    // Analytics
    submenu("reports", "analytics", "Reports", { icon: "chart-column", ...need("reports.view", "analytics") }),
    child("reports-sales", "reports", "analytics", "Sales reports", { type: "submenu", pinnable: false, ...need("reports.view", "analytics") }),
    child("report-velocity", "reports-sales", "analytics", "Pipeline velocity", { path: "/reports/sales/velocity", page: "report", ...need("reports.view", "analytics") }),
    child("report-winrate", "reports-sales", "analytics", "Win rate", { path: "/reports/sales/win-rate", page: "report", ...need("reports.view", "analytics") }),
    child("report-activity", "reports", "analytics", "Team activity", { path: "/reports/activity", page: "report", ...need("reports.view", "analytics") }),
    child("report-forecast", "reports", "analytics", "Forecast", { path: "/reports/forecast", page: "report", featureFlag: "advancedAnalytics", ...need("reports.view", "analytics") }),
    item("dashboards", "analytics", "Dashboards", { icon: "gauge", path: "/dashboards", page: "dashboard", featureFlag: "advancedAnalytics", ...need("dashboards.view", "analytics") }),

    // Fixed footer
    item("integrations", "system", "Integrations", { icon: "plug", path: "/integrations", page: "list", customizable: false, ...need("integrations.view", "integrations") }),
    submenu("settings", "system", "Settings", { icon: "settings", essential: true, customizable: false }),
    child("settings-preferences", "settings", "system", "My preferences", { path: "/settings/preferences", page: "settings", essential: true, customizable: false }),
    child("settings-general", "settings", "system", "Workspace", { path: "/settings/general", page: "settings", customizable: false, permissions: ["settings.view"] }),
    child("settings-members", "settings", "system", "Members", { path: "/settings/members", page: "list", customizable: false, permissions: ["members.manage"] }),
    child("settings-billing", "settings", "system", "Plan and billing", { path: "/settings/billing", page: "settings", customizable: false, permissions: ["billing.view"] }),
    child("settings-divider", "settings", "system", "", { type: "divider", pinnable: false, customizable: false }),
    child("settings-customization", "settings", "system", "Customization", { type: "submenu", pinnable: false, customizable: false }),
    child("settings-navigation", "settings-customization", "system", "Navigation", { path: "/settings/customization/navigation", page: "manage", customizable: false, permissions: ["navigation.manage"], featureFlag: "customNavigation", keywords: ["sidebar", "menu"] }),
    item("help", "system", "Help & Support", { icon: "life-buoy", path: "/help", page: "help", essential: true, customizable: false }),
  ]);

  // "Quick create" actions obey the same visibility rules as destinations.
  FolioNav.createActions = Object.freeze([
    { id: "new-contact", label: "Contact", icon: "users-round", ...need("contacts.create", "crm") },
    { id: "new-company", label: "Company", icon: "building-2", ...need("companies.create", "crm") },
    { id: "new-lead", label: "Lead", icon: "user-round-search", ...need("leads.create", "crm") },
    { id: "new-deal", label: "Deal", icon: "handshake", ...need("deals.create", "crm") },
    { id: "new-task", label: "Task", icon: "list-checks", ...need("tasks.create", "core") },
    { id: "new-campaign", label: "Campaign", icon: "megaphone", ...need("campaigns.create", "marketing") },
  ]);
})(globalThis);
