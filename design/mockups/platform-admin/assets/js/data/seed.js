/** Assembles the whole demo dataset. Everything derives from the business specifications. */
import { seedAdmins, seedAdminSessions, seedAudit, seedNotifications, seedRoles, seedSettings } from "./admin.js";
import { seedBilling } from "./billing.js";
import { seedPlans } from "./catalog.js";
import { seedIncidents, seedJobs, seedServices, seedSupport, seedWebhooks } from "./operations.js";
import { seedAnnouncements, seedConnections, seedFlags, seedProviders, seedTemplates } from "./platform.js";
import { seedTenants } from "./tenants.js";

export function buildSeed() {
  const tenants = seedTenants();
  const plans = seedPlans();
  const billing = seedBilling(tenants.subscriptionSpecs, plans);
  delete tenants.subscriptionSpecs;
  const providers = seedProviders();
  const flags = seedFlags();
  const admins = seedAdmins();
  const adminSessions = seedAdminSessions();

  return {
    ...tenants,
    plans,
    ...billing,
    providers,
    connections: seedConnections(tenants.businesses, tenants.workspaces, tenants.memberships, providers),
    flags,
    moduleAvailability: {},
    templates: seedTemplates(),
    announcements: seedAnnouncements(),
    services: seedServices(),
    incidents: seedIncidents(),
    jobs: seedJobs(tenants.businesses),
    webhooks: seedWebhooks(tenants.businesses),
    ...seedSupport(tenants.businesses, tenants.users),
    admins,
    roles: seedRoles(),
    adminSessions,
    settings: seedSettings(),
    notifications: seedNotifications(),
    audit: seedAudit({ ...tenants, ...billing, admins, adminSessions, flags }),
  };
}
