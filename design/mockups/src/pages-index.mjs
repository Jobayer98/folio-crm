// The index of every mockup: 27 pages and 22 dialogs, grouped the way the product is.
import { plainPage, ic } from "./kit.mjs";

const groups = [
  ["Account", "Signed-out pages", [["Welcome", "welcome.html"], ["Register", "register.html"], ["Verify email", "verify.html"], ["Sign in", "sign-in.html"], ["Forgot password", "forgot-password.html"], ["Reset password", "reset-password.html"]]],
  ["Workspace access", "Before you are inside a workspace", [["Choose workspace", "workspaces.html"], ["Create workspace", "onboarding.html"], ["Accept invitation", "accept-invitation.html"]]],
  ["Workspace", "Where the day starts", [["Home", "home.html"], ["Dashboard", "dashboard.html"], ["Reports", "reports.html"], ["My tasks", "tasks.html"]]],
  ["Customers", "Lists and record pages", [["Leads", "leads.html"], ["Lead detail", "lead-detail.html"], ["Contacts", "contacts.html"], ["Contact detail", "contact-detail.html"], ["Companies", "companies.html"], ["Company detail", "company-detail.html"]]],
  ["Sales", "The pipeline", [["Deals board and list", "deals.html"], ["Deal detail", "deal-detail.html"]]],
  ["Settings", "Owners and Admins change these", [["General", "settings-general.html"], ["Members and invitations", "settings-members.html"], ["Teams", "settings-teams.html"], ["Pipelines and stages", "settings-pipelines.html"], ["Audit log", "settings-audit.html"], ["Erase workspace", "settings-erase.html"]]],
];
const dialogs = [
  ["New lead", "leads.html#dlg-new-lead"], ["New contact", "contacts.html#dlg-new-contact"], ["New company", "companies.html#dlg-new-company"], ["New deal", "deals.html#dlg-new-deal"],
  ["Edit forms", "lead-detail.html#dlg-edit"], ["Convert lead", "lead-detail.html#dlg-convert"], ["Disqualify lead", "lead-detail.html#dlg-disqualify"],
  ["Mark as won", "deal-detail.html#dlg-won"], ["Mark as lost", "deal-detail.html#dlg-lost"], ["Reopen deal", "deals.html#dlg-reopen"],
  ["Log activity", "deal-detail.html"], ["New task with reminders", "deal-detail.html#dlg-task"], ["Reassign owner", "lead-detail.html#dlg-assign"],
  ["Archive and restore", "company-detail.html#dlg-archive"], ["Invite member", "settings-members.html#dlg-invite"], ["Change role", "settings-members.html#dlg-role"],
  ["Deactivate member", "settings-members.html#dlg-deactivate"], ["Revoke invitation", "settings-members.html#dlg-revoke"], ["Create team", "settings-teams.html#dlg-team"],
  ["Archive stage", "settings-pipelines.html#dlg-arch-stage"], ["Filter builder", "contacts.html#dlg-filter"], ["Global search", "home.html#dlg-search"],
  ["Workspace switcher", "home.html"], ["Metric definitions", "dashboard.html"],
];

const index = plainPage({ title: "All screens", body: `
<main class="index">
  <header class="index-head">
    <h1>Folio, every screen</h1>
    <p>27 pages and the dialogs inside them, built from the module specifications with a sample workspace, Lantern Bay Supply. On each signed-in page, the bar at the bottom switches its regions between data, loading, empty and error.</p>
    <p style="margin-top:var(--s-4)"><a class="btn btn-secondary" href="design-system.html">${ic("sliders")}Design system</a></p>
  </header>
  ${groups.map(([g, d, links]) => `<section class="index-group"><header><h2>${g}</h2><p>${d}</p></header><div class="index-links">${links.map(([l, h]) => `<a href="${h}">${l}</a>`).join("")}</div></section>`).join("")}
  <section class="index-group"><header><h2>Dialogs and panels</h2><p>Each link opens the page with the dialog showing</p></header><div class="index-links">${dialogs.map(([l, h]) => `<a href="${h}">${l}<span>${h.split("#")[0].replace(".html", "")}</span></a>`).join("")}</div></section>
</main>` });

export const pages = { "index.html": index };
