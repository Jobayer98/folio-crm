/**
 * Platform-level configuration: feature flags, integration providers, customer connections,
 * system email templates and announcements. Secrets are never stored, only their last four characters.
 */
import { addDays, DEMO_NOW } from "../utils/format.js";
import { createRandom } from "./random.js";

const env = (enabled, rollout) => ({ enabled, rollout });

export function seedFlags() {
  const flag = (key, name, module, description, globalEnabled, production, staging, targets, history) => ({
    id: `flag_${key}`, key, name, module, description, globalEnabled, environments: { production, staging }, targets, history,
    updatedAt: history[0].at, owner: history.at(-1).actor,
  });
  const h = (at, actor, change) => ({ at, actor, change });
  return [
    flag("pipeline_board_v2", "New pipeline board", "pipelines", "Rewritten board with column virtualisation and inline edit.", true, env(true, 40), env(true, 100), [{ businessId: "biz_northwind", mode: "include" }],
      [h("2026-12-09T10:12:00Z", "Ravi Menon", "Production rollout 20% → 40%"), h("2026-11-28T09:00:00Z", "Ravi Menon", "Enabled in production at 20%"), h("2026-11-10T14:30:00Z", "Ravi Menon", "Flag created")]),
    flag("shared_inbox", "Shared inbox", "communication", "Workspace queue for conversations from connected accounts.", true, env(true, 100), env(true, 100), [{ businessId: "biz_redwood", mode: "exclude" }],
      [h("2026-11-26T09:45:00Z", "Devon Ashby", "Excluded Redwood Analytics after the abuse report"), h("2026-09-01T08:00:00Z", "Ravi Menon", "Production rollout 100%"), h("2026-06-14T11:00:00Z", "Ravi Menon", "Flag created")]),
    flag("automation_branching", "Automation branching", "automation", "If / else branches in automation rules.", true, env(true, 15), env(true, 100), [{ businessId: "biz_atlas", mode: "include" }, { businessId: "biz_brightlane", mode: "include" }],
      [h("2026-12-02T16:20:00Z", "Ravi Menon", "Added Atlas Freight Partners and Brightlane Marketing"), h("2026-11-20T10:00:00Z", "Ravi Menon", "Enabled in production at 15%")]),
    flag("website_builder_preview", "Website builder preview", "website_builder", "Private preview of landing pages.", true, env(true, 0), env(true, 100), [{ businessId: "biz_northwind", mode: "include" }, { businessId: "biz_coral", mode: "include" }],
      [h("2026-11-30T13:00:00Z", "Amara Okafor", "Invited Coral Bay Resorts"), h("2026-10-02T09:00:00Z", "Amara Okafor", "Flag created")]),
    flag("ai_reply_drafts", "AI reply drafts", "ai_agent", "Suggests a reply for a person to edit and send.", false, env(false, 0), env(true, 100), [],
      [h("2026-12-04T17:05:00Z", "Amara Okafor", "Turned off everywhere pending a privacy review"), h("2026-11-18T09:00:00Z", "Ravi Menon", "Flag created")]),
    flag("csv_import", "CSV import", "contacts", "Import contacts and companies from a file.", true, env(false, 0), env(true, 100), [],
      [h("2026-12-11T15:00:00Z", "Ravi Menon", "Enabled in staging for testing"), h("2026-12-01T09:00:00Z", "Ravi Menon", "Flag created")]),
    flag("lead_scoring", "Lead scoring", "leads", "Rule-based score shown on lead lists.", true, env(true, 60), env(true, 100), [{ businessId: "biz_solstice", mode: "exclude" }],
      [h("2026-11-05T12:00:00Z", "Ravi Menon", "Production rollout 30% → 60%"), h("2026-10-12T09:00:00Z", "Ravi Menon", "Flag created")]),
    flag("saved_view_sharing", "Shared saved views", "contacts", "Publish a saved filter to a team.", true, env(true, 100), env(true, 100), [],
      [h("2026-08-18T10:00:00Z", "Ravi Menon", "Production rollout 100%")]),
  ];
}

export function seedProviders() {
  const oauth = (key, name, category, extra) => ({
    id: `prv_${key}`, key, name, category, kind: "oauth", status: "enabled", health: "healthy", webhookHealth: "healthy",
    lastSuccessAt: "2026-12-14T09:31:00Z", clientId: `${key}-folio-prod-81f4`, secretLast4: "9c2e", secretRotatedAt: "2026-09-02T10:00:00Z",
    callbackUrls: [`https://app.folio.example/oauth/${key}/callback`], scopes: [], webhookUrl: `https://api.folio.example/webhooks/${key}`, webhookSecretLast4: "41af", webhookEvents: [], ...extra,
  });
  return [
    oauth("google", "Google", "Email and calendar", { scopes: ["gmail.readonly", "gmail.send", "calendar.events"], webhookEvents: ["gmail.history", "calendar.changed"] }),
    oauth("meta", "Meta", "Lead ads and messaging", { health: "degraded", webhookHealth: "failing", lastSuccessAt: "2026-12-14T07:52:00Z", scopes: ["leads_retrieval", "pages_manage_metadata"], webhookEvents: ["leadgen", "messages"], secretLast4: "77b0" }),
    oauth("microsoft", "Microsoft", "Email and calendar", { scopes: ["Mail.ReadWrite", "Calendars.ReadWrite", "offline_access"], webhookEvents: ["mail.changed", "event.changed"], secretLast4: "d310" }),
    oauth("tiktok", "TikTok", "Lead ads", { status: "not_configured", health: "unknown", webhookHealth: "none", lastSuccessAt: null, clientId: "", secretLast4: null, webhookSecretLast4: null, secretRotatedAt: null, scopes: ["lead.retrieval"], webhookEvents: ["lead.submitted"] }),
    oauth("whatsapp", "WhatsApp", "Messaging", { scopes: ["whatsapp_business_messaging", "whatsapp_business_management"], webhookEvents: ["message.received", "message.status"], secretLast4: "0b6d" }),
    oauth("stripe", "Stripe", "Payments", { kind: "api_key", clientId: "pk_live_••••", callbackUrls: [], scopes: ["Payments", "Invoices", "Subscriptions"], webhookEvents: ["invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "charge.refunded"], secretLast4: "e8a1", secretRotatedAt: "2026-07-15T08:00:00Z" }),
    oauth("postmark", "Postmark", "Email delivery", { kind: "api_key", clientId: "", callbackUrls: [], scopes: ["Send", "Message events"], webhookEvents: ["delivery", "bounce", "spam_complaint"], secretLast4: "5d9f" }),
    oauth("ses", "Amazon SES", "Email delivery (standby)", { kind: "api_key", status: "disabled", health: "unknown", webhookHealth: "none", lastSuccessAt: "2026-08-30T12:00:00Z", clientId: "", callbackUrls: [], scopes: ["Send"], webhookEvents: ["bounce", "complaint"], secretLast4: "22cc" }),
  ];
}

/** A connection is a customer's own authorization of a provider in one workspace. */
export function seedConnections(businesses, workspaces, memberships, providers) {
  const rnd = createRandom(5150);
  const connections = [];
  const eligible = providers.filter((p) => p.status === "enabled" && !["stripe", "postmark"].includes(p.key));
  for (const business of businesses) {
    for (const workspace of workspaces.filter((w) => w.businessId === business.id)) {
      const admins = memberships.filter((m) => m.workspaceId === workspace.id && (m.role === "Owner" || m.role === "Admin"));
      for (const provider of eligible) {
        if (!rnd.chance(provider.key === "google" ? 0.55 : provider.key === "microsoft" ? 0.3 : 0.18)) continue;
        const by = rnd.pick(admins);
        const connectedAt = addDays(workspace.createdAt, rnd.int(0, 6));
        let status = "connected";
        if (provider.key === "meta" && rnd.chance(0.35)) status = "error";
        else if (rnd.chance(0.05)) status = "expired";
        connections.push({
          id: `conn_${String(connections.length + 1).padStart(4, "0")}`, providerId: provider.id, businessId: business.id, workspaceId: workspace.id,
          connectedByUserId: by.userId, status, connectedAt: connectedAt > DEMO_NOW.toISOString() ? workspace.createdAt : connectedAt,
          lastSyncAt: status === "connected" ? new Date(DEMO_NOW - rnd.int(3, 600) * 60_000).toISOString() : "2026-12-09T04:12:00Z",
        });
      }
    }
  }
  return connections;
}

const TEMPLATE_VARIABLES = {
  account: ["user.first_name", "action.url", "action.expires_in"],
  invite: ["user.first_name", "inviter.name", "workspace.name", "role.name", "action.url", "action.expires_in"],
  billing: ["user.first_name", "business.name", "plan.name", "invoice.amount", "invoice.number", "trial.end_date", "action.url"],
  security: ["user.first_name", "event.time", "event.device", "event.location", "action.url"],
  support: ["user.first_name", "business.name", "admin.name", "access.scope", "access.duration", "action.url"],
};

export const SAMPLE_VALUES = {
  "user.first_name": "Grace", "action.url": "https://app.folio.example/…", "action.expires_in": "24 hours", "inviter.name": "Liam Rossi",
  "workspace.name": "Northwind Studio", "role.name": "Manager", "business.name": "Northwind Studio", "plan.name": "Growth", "invoice.amount": "$79.00",
  "invoice.number": "FA-1042", "trial.end_date": "17 Dec 2026", "event.time": "14 Dec 2026, 09:12 UTC", "event.device": "Chrome on Windows",
  "event.location": "Austin, United States", "admin.name": "Devon Ashby", "access.scope": "Workspace configuration (read only)", "access.duration": "4 hours",
};

export function seedTemplates() {
  const template = (key, name, category, group, subject, body, versions = 2, extra = {}) => {
    const history = Array.from({ length: versions }, (_, i) => ({
      version: versions - i, subject, body,
      publishedAt: addDays("2026-10-20T10:00:00Z", -i * 71), by: i % 2 ? "Ravi Menon" : "Amara Okafor",
      note: i === versions - 1 ? "First version" : "Clearer wording",
    }));
    return { id: `tpl_${key}`, key, name, category, subject, body, variables: TEMPLATE_VARIABLES[group], version: versions, updatedAt: history[0].publishedAt, updatedBy: history[0].by, versions: history, draft: null, ...extra };
  };
  const list = [
    template("email_verification", "Verify email address", "Account", "account", "Confirm your email address", "Hi {{user.first_name}},\n\nConfirm your email address to finish setting up your Folio account.\n\n[Confirm email]({{action.url}})\n\nThis link expires in {{action.expires_in}}. If you did not create an account, you can ignore this message.", 3),
    template("password_reset", "Password reset", "Account", "account", "Reset your Folio password", "Hi {{user.first_name}},\n\nSomeone asked to reset the password for your Folio account.\n\n[Choose a new password]({{action.url}})\n\nThe link expires in {{action.expires_in}}. If this was not you, no action is needed and your password stays the same.", 4),
    template("workspace_invitation", "Workspace invitation", "Invitations", "invite", "{{inviter.name}} invited you to {{workspace.name}}", "Hi {{user.first_name}},\n\n{{inviter.name}} invited you to join {{workspace.name}} on Folio as {{role.name}}.\n\n[Accept invitation]({{action.url}})\n\nThe invitation expires in {{action.expires_in}}.", 3),
    template("invitation_reminder", "Invitation reminder", "Invitations", "invite", "Your invitation to {{workspace.name}} is waiting", "Hi {{user.first_name}},\n\nYour invitation from {{inviter.name}} is still open.\n\n[Accept invitation]({{action.url}})", 1),
    template("trial_ending", "Trial ending soon", "Subscriptions", "billing", "Your {{plan.name}} trial ends on {{trial.end_date}}", "Hi {{user.first_name}},\n\nThe {{plan.name}} trial for {{business.name}} ends on {{trial.end_date}}. Add a payment method to keep working without interruption.\n\n[Manage subscription]({{action.url}})"),
    template("subscription_activated", "Subscription activated", "Subscriptions", "billing", "{{business.name}} is now on {{plan.name}}", "Hi {{user.first_name}},\n\nThanks. {{business.name}} is now subscribed to {{plan.name}}.\n\n[View billing]({{action.url}})"),
    template("payment_failed", "Payment failed", "Subscriptions", "billing", "We could not collect {{invoice.amount}}", "Hi {{user.first_name}},\n\nThe payment of {{invoice.amount}} for invoice {{invoice.number}} did not go through. We will try again in a few days.\n\n[Update payment method]({{action.url}})", 3),
    template("invoice_receipt", "Payment receipt", "Subscriptions", "billing", "Receipt for invoice {{invoice.number}}", "Hi {{user.first_name}},\n\nWe received {{invoice.amount}} from {{business.name}}.\n\n[Download invoice]({{action.url}})", 1),
    template("subscription_canceled", "Subscription canceled", "Subscriptions", "billing", "Your {{plan.name}} subscription was canceled", "Hi {{user.first_name}},\n\nThe subscription for {{business.name}} is canceled. Your data stays available until the end of the paid period.\n\n[View billing]({{action.url}})", 1),
    template("new_sign_in", "New sign-in", "Security", "security", "New sign-in to your Folio account", "Hi {{user.first_name}},\n\nYour account was used to sign in from {{event.device}} in {{event.location}} at {{event.time}}.\n\nIf this was not you, [secure your account]({{action.url}}).", 2),
    template("password_changed", "Password changed", "Security", "security", "Your password was changed", "Hi {{user.first_name}},\n\nThe password for your account was changed at {{event.time}}.\n\nIf this was not you, [reset it now]({{action.url}}).", 2),
    template("support_access_request", "Support access request", "Support", "support", "Folio support asks for temporary access to {{business.name}}", "Hi {{user.first_name}},\n\n{{admin.name}} from Folio support asks for temporary access to {{business.name}}.\n\nScope: {{access.scope}}\nDuration: {{access.duration}}\n\nNothing is shared until you approve.\n\n[Review the request]({{action.url}})", 2),
  ];
  const trial = list.find((t) => t.key === "trial_ending");
  trial.draft = { subject: "{{business.name}}: your trial ends on {{trial.end_date}}", body: `${trial.body}\n\nQuestions? Reply to this email.`, by: "Lena Hartmann", at: "2026-12-10T14:22:00Z" };
  return list;
}

export function seedAnnouncements() {
  const item = (id, title, priority, status, audience, publishAt, body, extra = {}) => ({
    id: `ann_${id}`, title, priority, status, audience, publishAt, body, expiresAt: null, createdBy: "Amara Okafor", createdAt: addDays(publishAt, -4), updatedAt: addDays(publishAt, -1), ...extra,
  });
  return [
    item(1, "Scheduled maintenance on 20 December", "important", "scheduled", { type: "all", ids: [] }, "2026-12-18T08:00:00Z", "Folio will be read-only on 20 December from 02:00 to 02:45 UTC while we upgrade the database.", { expiresAt: "2026-12-20T03:00:00Z", createdAt: "2026-12-10T09:00:00Z", updatedAt: "2026-12-12T11:00:00Z" }),
    item(2, "Meta lead delivery is delayed", "critical", "published", { type: "plans", ids: ["plan_growth", "plan_scale", "plan_enterprise"] }, "2026-12-14T08:10:00Z", "Leads from Meta forms are arriving late. No leads are lost; they appear once delivery recovers.", { createdBy: "Devon Ashby", createdAt: "2026-12-14T08:05:00Z", updatedAt: "2026-12-14T08:10:00Z" }),
    item(3, "Shared inbox is now in beta", "info", "published", { type: "plans", ids: ["plan_growth", "plan_scale", "plan_enterprise"] }, "2026-09-01T09:00:00Z", "Connect a mailbox and answer customers together from one queue."),
    item(4, "Early access to the website builder", "info", "draft", { type: "businesses", ids: ["biz_northwind", "biz_coral"] }, "2026-12-21T09:00:00Z", "You are invited to try landing pages that feed leads straight into your pipeline.", { createdAt: "2026-12-11T15:00:00Z", updatedAt: "2026-12-13T10:00:00Z" }),
    item(5, "New prices for Starter", "important", "archived", { type: "plans", ids: ["plan_starter"] }, "2025-11-01T09:00:00Z", "Starter changes to $29 a month on 1 December 2025. Current subscriptions keep their price."),
  ];
}
