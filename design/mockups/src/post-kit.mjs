// Shell for the post-MVP mockups (D128): the full navigation (Inbox, Products, Targets), the notification bell and
// the complete Settings tab list. MVP pages keep their own shell, so their approved mockups do not change.
import { ic, appPage } from "./kit.mjs";

export const NAV_FULL = [
  ["Workspace", [["home", "Home", "home.html"], ["inbox", "Inbox", "inbox.html", 4], ["calendar", "Calendar", "calendar.html"], ["chart", "Dashboard", "dashboard.html"], ["tasks", "My tasks", "tasks.html", 7]]],
  ["Customers", [["user-plus", "Leads", "leads-views.html"], ["users", "Contacts", "contacts.html"], ["building", "Companies", "companies.html"], ["alert-circle", "Tickets", "tickets.html", 5]]],
  ["Sales", [["kanban", "Deals", "deals.html"], ["briefcase", "Products", "products.html"], ["flag", "Targets", "targets.html"], ["history", "Reports", "reports-sources.html"]]],
  ["Marketing", [["mail", "Campaigns", "campaigns.html"], ["globe", "Sites", "sites.html"]]],
  ["Administration", [["sliders", "Settings", "settings-customization.html"]]],
];

export const bell = (count = 3) => `<a class="btn btn-ghost btn-icon btn-sm" href="notifications.html" aria-label="Notifications, ${count} unread" style="position:relative">${ic("bell")}${count ? `<span class="count" aria-hidden="true" style="position:absolute;top:-2px;right:-4px;min-width:1.1rem;height:1.1rem;padding:0 4px;border-radius:999px;background:var(--accent);color:var(--ink-inverse);font-size:10px;display:grid;place-items:center">${count}</span>` : ""}</a>`;

/** A signed-in post-MVP page with the full navigation and the bell. */
export const fullPage = (opts) => appPage({ ...opts, navItems: NAV_FULL, headerActions: `${opts.headerActions || ""}${bell(opts.unread ?? 3)}` });

const SNAV = [
  ["sliders", "General", "settings-general.html"], ["users", "Members", "settings-members.html"], ["lock", "Roles", "settings-roles.html"],
  ["user-plus", "Teams", "settings-departments.html"], ["kanban", "Pipelines", "settings-pipelines.html"], ["list", "Customization", "settings-customization.html"],
  ["globe", "Integrations", "settings-integrations.html"], ["inbox", "Inboxes", "settings-inboxes.html"], ["refresh", "Automation", "settings-automation.html"],
  ["note", "Templates", "settings-templates.html"], ["lock", "API keys", "settings-api-keys.html"], ["external", "Webhooks", "settings-webhooks.html"], ["briefcase", "Billing", "settings-billing.html"], ["shield", "Audit log", "settings-audit.html"],
];

/** Settings page with every post-MVP tab. `tab` names the file whose tab is current. */
export const postSettings = ({ title, tab, crumbs, body, dialogs = "", desc, states = true }) => fullPage({
  title: `Settings: ${title}`, nav: "Settings", crumbs: [["Settings", "settings-customization.html"], ...(crumbs || [[title]])], wide: "page-work", states,
  body: `
<div class="page-head" style="margin-bottom:var(--s-3)"><div><h1>Settings</h1><p>${desc}</p></div></div>
<nav class="tabs settings-tabs" aria-label="Settings sections">
  ${SNAV.map(([i, l, h]) => `<a class="tab" href="${h}"${h === tab ? ' aria-current="page"' : ""}>${ic(i)}${l}</a>`).join("")}
</nav>
<div class="settings-body">
${body}
</div>`, dialogs });

export const proposedNote = (decision) => `<div class="banner banner-info" style="margin-bottom:var(--s-5)">${ic("info")}<div class="banner-body"><span class="muted">Post-MVP design, proposed in ${decision}. Not built yet.</span></div></div>`;

export const th = (cols) => `<thead><tr>${cols.map((c) => c ? `<th scope="col">${c}</th>` : `<th scope="col"><span class="sr-only">Actions</span></th>`).join("")}</tr></thead>`;
export const sw = (on, label) => `<span class="switch"><button type="button" role="switch" aria-checked="${on}" aria-label="${label}"></button></span>`;
