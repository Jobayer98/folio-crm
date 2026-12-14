/** Every address in the portal. `section` is the sidebar entry to highlight. */
import { accountPage } from "./pages/account.js";
import { adminDetailPage, adminsPage, roleEditorPage } from "./pages/admins.js";
import { announcementDetailPage, announcementEditorPage, announcementsPage } from "./pages/announcements.js";
import { auditPage } from "./pages/audit.js";
import { failedPaymentsPage, invoiceDetailPage, invoicesPage, refundsPage, transactionsPage } from "./pages/billing.js";
import { businessDetailPage } from "./pages/business-detail.js";
import { businessesPage } from "./pages/businesses.js";
import { couponDetailPage, couponEditorPage, couponsPage } from "./pages/coupons.js";
import { templateDetailPage, templatesPage } from "./pages/email-templates.js";
import { flagDetailPage, flagsPage } from "./pages/flags.js";
import { healthPage } from "./pages/health.js";
import { providerDetailPage, providersPage } from "./pages/integrations.js";
import { jobDetailPage, jobsPage } from "./pages/jobs.js";
import { moduleDetailPage, modulesPage } from "./pages/modules.js";
import { overviewPage } from "./pages/overview.js";
import { planEditorPage } from "./pages/plan-editor.js";
import { comparePage, planDetailPage, plansPage } from "./pages/plans.js";
import { settingsPage } from "./pages/settings.js";
import { subscriptionDetailPage, subscriptionsPage } from "./pages/subscriptions.js";
import { accessDetailPage, accessListPage, ticketDetailPage, ticketsPage } from "./pages/support.js";
import { userDetailPage, usersPage } from "./pages/users.js";
import { webhooksPage } from "./pages/webhooks.js";

const route = (path, page, options) => ({ path, page, ...options });

export const routes = [
  route("overview", overviewPage),
  route("account", accountPage),
  route("account/:tab", accountPage),

  route("businesses", businessesPage),
  route("businesses/:id", businessDetailPage),
  route("businesses/:id/:tab", businessDetailPage),
  route("users", usersPage),
  route("users/:id", userDetailPage),
  route("users/:id/:tab", userDetailPage),

  route("plans", plansPage),
  route("plans/compare", comparePage),
  route("plans/new", planEditorPage, { permission: "plans.manage" }),
  route("plans/:id", planDetailPage),
  route("plans/:id/edit", planEditorPage, { permission: "plans.manage" }),
  route("plans/:id/:tab", planDetailPage),
  route("subscriptions", subscriptionsPage),
  route("subscriptions/:id", subscriptionDetailPage),
  route("billing", transactionsPage),
  route("billing/invoices", invoicesPage),
  route("billing/invoices/:id", invoiceDetailPage),
  route("billing/failed", failedPaymentsPage),
  route("billing/refunds", refundsPage),
  route("coupons", couponsPage),
  route("coupons/new", couponEditorPage, { permission: "coupons.manage" }),
  route("coupons/:id", couponDetailPage),
  route("coupons/:id/edit", couponEditorPage, { permission: "coupons.manage" }),

  route("modules", modulesPage),
  route("modules/:key", moduleDetailPage),
  route("flags", flagsPage),
  route("flags/:id", flagDetailPage),
  route("integrations", providersPage),
  route("integrations/:id", providerDetailPage),
  route("integrations/:id/:tab", providerDetailPage),
  route("email-templates", templatesPage),
  route("email-templates/:id", templateDetailPage),
  route("announcements", announcementsPage),
  route("announcements/new", announcementEditorPage, { permission: "content.manage" }),
  route("announcements/:id", announcementDetailPage),
  route("announcements/:id/edit", announcementEditorPage, { permission: "content.manage" }),

  route("health", healthPage),
  route("jobs", jobsPage),
  route("jobs/:id", jobDetailPage),
  route("webhooks", webhooksPage),
  route("webhooks/:id", webhooksPage),
  route("support", ticketsPage),
  route("support/access", accessListPage),
  route("support/access/:id", accessDetailPage),
  route("support/:id", ticketDetailPage),

  route("admins", adminsPage),
  route("admins/roles", adminsPage),
  route("admins/sessions", adminsPage),
  route("admins/roles/:roleId", roleEditorPage),
  route("admins/:id", adminDetailPage),
  route("audit", auditPage),
  route("audit/:id", auditPage),
  route("settings", settingsPage),
  route("settings/:section", settingsPage),
];
