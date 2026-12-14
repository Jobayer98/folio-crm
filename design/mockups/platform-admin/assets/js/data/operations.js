/**
 * Operations data: services and incidents, background jobs, webhook deliveries, support tickets
 * and temporary support-access requests. Payloads are sanitized samples: no record contents,
 * message text or credentials.
 */
import { addDays, DEMO_NOW } from "../utils/format.js";
import { createRandom } from "./random.js";

const ago = (minutes) => new Date(DEMO_NOW.getTime() - minutes * 60_000).toISOString();
const pad = (n, w = 4) => String(n).padStart(w, "0");

export function seedServices() {
  const service = (id, name, icon, status, latencyMs, uptime, detail, bad = []) => ({ id, name, icon, status, latencyMs, uptime, detail, badDays: bad });
  return [
    service("api", "API", "server", "operational", 118, 99.98, "3 instances, p95 118 ms"),
    service("web", "Web app", "panels-top-left", "operational", 240, 99.99, "p95 page response 240 ms"),
    service("database", "PostgreSQL", "database", "operational", 9, 99.99, "41 of 100 connections in use", [[61, "degraded"]]),
    service("redis", "Redis", "layers", "operational", 2, 100, "Memory 38%"),
    service("workers", "Background workers", "cpu", "operational", 640, 99.95, "4 workers, median job 640 ms", [[33, "degraded"]]),
    service("email", "Email delivery", "mail", "operational", 1900, 99.91, "Median delivery 1.9 s", [[12, "degraded"], [47, "outage"]]),
    service("webhooks", "Webhook processing", "webhook", "degraded", 4200, 99.62, "Meta deliveries are retrying", [[0, "degraded"], [21, "degraded"]]),
  ];
}

export function seedIncidents() {
  const u = (at, state, text) => ({ at, state, text });
  return [
    { id: "inc_0041", title: "Delayed Meta lead delivery", severity: "minor", status: "monitoring", services: ["webhooks"], startedAt: "2026-12-14T07:54:00Z", resolvedAt: null,
      updates: [u("2026-12-14T08:40:00Z", "monitoring", "Meta returns fewer errors. Retries are clearing the backlog."), u("2026-12-14T08:05:00Z", "identified", "Meta’s Graph API answers 503 for about a third of lead reads."), u("2026-12-14T07:54:00Z", "investigating", "Webhook failure rate above 5%.")] },
    { id: "inc_0040", title: "Email delivery slower than usual", severity: "minor", status: "resolved", services: ["email"], startedAt: "2026-12-02T10:10:00Z", resolvedAt: "2026-12-02T11:25:00Z",
      updates: [u("2026-12-02T11:25:00Z", "resolved", "Delivery times back to normal."), u("2026-12-02T10:18:00Z", "identified", "Provider queue backlog.")] },
    { id: "inc_0039", title: "Background jobs paused after deploy", severity: "major", status: "resolved", services: ["workers"], startedAt: "2026-11-11T18:02:00Z", resolvedAt: "2026-11-11T18:31:00Z",
      updates: [u("2026-11-11T18:31:00Z", "resolved", "Previous worker release restored; queued jobs completed."), u("2026-11-11T18:06:00Z", "investigating", "No jobs completing since the release.")] },
    { id: "inc_0038", title: "Email provider outage", severity: "major", status: "resolved", services: ["email"], startedAt: "2026-10-28T06:40:00Z", resolvedAt: "2026-10-28T08:15:00Z",
      updates: [u("2026-10-28T08:15:00Z", "resolved", "Provider recovered; queued mail delivered.")] },
  ];
}

/** Deterministic series for the health charts, ending at the demo clock. */
export function healthSeries(range) {
  const [points, stepMinutes] = range === "24h" ? [48, 30] : range === "7d" ? [56, 180] : [60, 720];
  const rnd = createRandom(range === "24h" ? 11 : range === "7d" ? 12 : 13);
  return Array.from({ length: points }, (_, i) => {
    const at = ago((points - 1 - i) * stepMinutes);
    const spike = DEMO_NOW - new Date(at) < 3 * 3_600_000 ? 1 : 0;
    const p50 = rnd.int(48, 66) + spike * rnd.int(4, 14);
    return { at, p50, p95: p50 + rnd.int(48, 90) + spike * rnd.int(20, 90), errorRate: Math.round((rnd.next() * 0.35 + 0.05 + spike * (1.1 + rnd.next())) * 100) / 100, emails: rnd.int(30, 140), webhooks: rnd.int(140, 420) };
  });
}

const JOB_TYPES = [
  ["email.send", "email", 40], ["webhook.process", "webhooks", 26], ["reminder.due", "reminders", 12], ["billing.invoice", "billing", 8],
  ["export.csv", "exports", 5], ["purge.expired", "maintenance", 3], ["connection.sync", "integrations", 14],
];
const JOB_ERRORS = {
  "email.send": "SmtpError: 451 4.7.1 Greylisted, try again later",
  "webhook.process": "UpstreamError: provider returned 503 Service Unavailable",
  "reminder.due": "TimeoutError: statement canceled after 15000 ms",
  "billing.invoice": "StripeError: idempotency key reused with a different request",
  "export.csv": "RangeError: export exceeds the 50,000 row limit",
  "connection.sync": "AuthError: refresh token revoked by the user",
  "purge.expired": "TimeoutError: lock wait exceeded 5000 ms",
};

export function seedJobs(businesses) {
  const rnd = createRandom(9001);
  const pool = JOB_TYPES.flatMap(([type, queue, weight]) => Array(weight).fill([type, queue]));
  const live = businesses.filter((b) => b.status === "active");
  const statuses = [...Array(58).fill("completed"), ...Array(8).fill("pending"), ...Array(4).fill("running"), ...Array(6).fill("failed"), ...Array(7).fill("delayed"), ...Array(5).fill("dead")];
  return statuses.map((status, i) => {
    const [type, queue] = rnd.pick(pool);
    const maxAttempts = 5;
    const attempts = status === "pending" || status === "delayed" ? (status === "delayed" ? rnd.int(1, 3) : 0) : status === "dead" ? maxAttempts : status === "failed" ? rnd.int(1, 4) : rnd.chance(0.08) ? 2 : 1;
    const minutes = status === "completed" ? rnd.int(3, 1400) : status === "dead" ? rnd.int(200, 2600) : rnd.int(0, 90);
    const createdAt = ago(minutes + 2);
    const business = type === "purge.expired" ? null : rnd.pick(live).id;
    const errored = status === "failed" || status === "dead" || (status === "delayed" && attempts > 0);
    const payload = { eventId: `evt_${rnd.int(100000, 999999)}`, handler: type, ...(business ? { businessId: business } : {}) };
    if (type === "email.send") Object.assign(payload, { template: rnd.pick(["workspace_invitation", "password_reset", "invoice_receipt"]), recipient: "[redacted]" });
    return {
      id: `job_${pad(48210 - i, 6)}`, type, queue, businessId: business, status, attempts, maxAttempts, createdAt,
      startedAt: ["pending", "delayed"].includes(status) && attempts === 0 ? null : ago(minutes + 1),
      finishedAt: ["completed", "failed", "dead"].includes(status) ? ago(minutes) : null,
      scheduledFor: status === "delayed" ? new Date(DEMO_NOW.getTime() + rnd.int(2, 90) * 60_000).toISOString() : null,
      durationMs: status === "completed" ? rnd.int(80, 2400) : null,
      payload, error: errored ? JOB_ERRORS[type] : null,
    };
  });
}

const WEBHOOK_IN = [
  ["prv_stripe", ["invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "charge.refunded"]],
  ["prv_meta", ["leadgen", "messages"]], ["prv_google", ["gmail.history", "calendar.changed"]],
  ["prv_whatsapp", ["message.received", "message.status"]], ["prv_postmark", ["delivery", "bounce"]], ["prv_microsoft", ["mail.changed"]],
];

export function seedWebhooks(businesses) {
  const rnd = createRandom(424242);
  const live = businesses.filter((b) => b.status === "active");
  return Array.from({ length: 120 }, (_, i) => {
    const incoming = rnd.chance(0.72);
    const at = ago(Math.round(i * 11 + rnd.int(0, 9)));
    let providerId = null;
    let eventType;
    let url;
    const business = rnd.pick(live);
    if (incoming) {
      const [provider, events] = rnd.pick(WEBHOOK_IN);
      providerId = provider;
      eventType = rnd.pick(events);
      url = `https://api.folio.example/webhooks/${provider.slice(4)}`;
    } else {
      eventType = rnd.pick(["lead.created", "deal.won", "deal.stage_changed", "contact.created"]);
      url = `https://hooks.${business.domain}/folio`;
    }
    const meta = providerId === "prv_meta" && i < 30 && rnd.chance(0.75);
    const failed = meta || rnd.chance(0.05);
    const retrying = failed && i < 25;
    const status = failed ? (retrying ? "retrying" : "failed") : "delivered";
    const httpStatus = failed ? rnd.pick([500, 502, 503, 503, 429]) : incoming ? 200 : rnd.pick([200, 200, 201, 204]);
    return {
      id: `whk_${pad(90500 - i, 6)}`, direction: incoming ? "incoming" : "outgoing", providerId, eventType, businessId: business.id, url, at, status, httpStatus,
      attempts: failed ? rnd.int(2, 5) : 1, durationMs: failed ? rnd.int(2200, 10000) : rnd.int(40, 640),
      requestHeaders: { "content-type": "application/json", "user-agent": incoming ? "Provider-Webhooks/1.0" : "Folio-Webhooks/1.0", [incoming ? "x-signature" : "x-folio-signature"]: "[redacted]" },
      requestBody: { id: `evt_${rnd.int(100000, 999999)}`, type: eventType, businessId: business.id, data: { object: eventType.split(".")[0], id: `obj_${rnd.int(10000, 99999)}`, fields: "[redacted]" } },
      responseBody: failed ? { error: httpStatus === 429 ? "rate_limited" : "upstream_unavailable", requestId: `req_${rnd.int(1e6, 9e6)}` } : { received: true },
    };
  });
}

export function seedSupport(businesses, users) {
  const ownerOf = (bizId) => users.find((u) => u.id === businesses.find((b) => b.id === bizId).ownerUserId);
  const msg = (at, from, authorName, body, internal = false) => ({ at, from, authorName, body, internal });
  const tickets = [];
  const ticket = (n, businessId, subject, category, priority, status, assigneeId, createdAt, messages) => {
    const owner = ownerOf(businessId);
    const thread = messages(owner.name);
    tickets.push({ id: `TK-${n}`, businessId, requesterUserId: owner.id, subject, category, priority, status, assigneeId, createdAt, updatedAt: thread.at(-1).at, messages: thread });
  };
  const C = (at, name, body) => msg(at, "customer", name, body);
  const A = (at, name, body) => msg(at, "admin", name, body);
  const N = (at, name, body) => msg(at, "admin", name, body, true);

  ticket(1052, "biz_brightlane", "Meta lead forms stopped delivering", "Integrations", "urgent", "open", "adm_devon", "2026-12-14T08:02:00Z", (o) => [
    C("2026-12-14T08:02:00Z", o, "Leads from our Meta forms have not appeared since this morning. Two client campaigns are running."),
    A("2026-12-14T08:20:00Z", "Devon Ashby", "Thanks for flagging it. We can see delayed deliveries from Meta and are tracking it as an incident. Nothing is lost; retries are running."),
    N("2026-12-14T08:24:00Z", "Devon Ashby", "Linked to inc_0041. Ask for access only if their page subscription looks wrong after recovery."),
    C("2026-12-14T09:18:00Z", o, "Some arrived just now, but the Orchard form is still empty. Can you check our setup?"),
  ]);
  ticket(1051, "biz_copperfield", "Card keeps getting declined", "Billing", "high", "pending", "adm_lena", "2026-12-11T15:40:00Z", (o) => [
    C("2026-12-11T15:40:00Z", o, "Our bank says the card is fine but the payment fails."),
    A("2026-12-11T16:05:00Z", "Lena Hartmann", "The issuer declined both attempts. Could you add another card from Billing, or ask the bank to allow recurring charges?"),
  ]);
  ticket(1049, "biz_atlas", "Single sign-on setup for a new region", "Account access", "normal", "on_hold", "adm_noor", "2026-12-08T09:12:00Z", (o) => [
    C("2026-12-08T09:12:00Z", o, "We are adding the Nordics team next month and want SSO ready first."),
    A("2026-12-08T11:00:00Z", "Noor Haddad", "Happy to help. Please send the identity provider metadata when your IT team has it."),
  ]);
  ticket(1047, "biz_northwind", "Locked out teammate", "Account access", "high", "open", null, "2026-12-13T21:30:00Z", (o) => [
    C("2026-12-13T21:30:00Z", o, "One of our reps is locked out after too many attempts. Can you unlock the account?"),
  ]);
  ticket(1044, "biz_redwood", "Why was our account suspended?", "Account access", "normal", "pending", "adm_devon", "2026-11-26T12:00:00Z", (o) => [
    C("2026-11-26T12:00:00Z", o, "We cannot sign in to the workspace."),
    A("2026-11-26T13:15:00Z", "Devon Ashby", "The workspace was suspended after bulk unsolicited email. Please send your consent records so we can review."),
    N("2026-12-05T10:00:00Z", "Devon Ashby", "No reply yet. Follow up on 16 December."),
  ]);
  ticket(1038, "biz_harbor", "Disable a former employee", "Account access", "normal", "solved", "adm_devon", "2026-12-01T17:20:00Z", (o) => [
    C("2026-12-01T17:20:00Z", o, "Please disable the account of someone who left today."),
    A("2026-12-02T11:32:00Z", "Devon Ashby", "Done: the account is disabled and its sessions ended. Records they owned stay in the workspace."),
  ]);
  ticket(1031, "biz_cobalt", "Pause our subscription over winter", "Billing", "low", "closed", "adm_devon", "2026-10-28T10:00:00Z", (o) => [
    C("2026-10-28T10:00:00Z", o, "Can we pause until March?"),
    A("2026-11-01T12:05:00Z", "Devon Ashby", "Paused from today. Resume any time from Billing."),
  ]);
  ticket(1053, "biz_vantage", "Importing our candidate list", "Product question", "low", "open", null, "2026-12-14T07:30:00Z", (o) => [
    C("2026-12-14T07:30:00Z", o, "Is there a way to import 4,000 contacts from a spreadsheet during the trial?"),
  ]);
  ticket(1050, "biz_keystone", "Invoice needs our PO number", "Billing", "normal", "solved", "adm_lena", "2026-12-09T14:00:00Z", (o) => [
    C("2026-12-09T14:00:00Z", o, "Finance needs a purchase order number on future invoices."),
    A("2026-12-10T09:30:00Z", "Lena Hartmann", "Added to your billing profile; it appears from the next invoice."),
  ]);

  const request = (n, businessId, ticketId, scopes, hours, status, requestedBy, requestedAt, reason, decidedAt = null) => {
    const owner = ownerOf(businessId);
    const history = [{ at: requestedAt, label: "Access requested", actor: requestedBy }];
    if (decidedAt) history.unshift({ at: decidedAt, label: status === "denied" ? "Denied by the business owner" : "Approved by the business owner", actor: owner.name });
    const expiresAt = decidedAt && status !== "denied" ? new Date(new Date(decidedAt).getTime() + hours * 3_600_000).toISOString() : null;
    if (status === "expired") history.unshift({ at: expiresAt, label: "Access expired", actor: "System" });
    if (status === "revoked") history.unshift({ at: addDays(decidedAt, 0), label: "Revoked early", actor: requestedBy });
    return { id: `SA-${n}`, businessId, ticketId, scopes, durationHours: hours, status, requestedBy, requestedAt, reason, decidedAt, decidedBy: decidedAt ? owner.id : null, expiresAt, history };
  };
  const accessRequests = [
    request(214, "biz_brightlane", "TK-1052", ["configuration", "integration_logs"], 4, "pending_approval", "Devon Ashby", "2026-12-14T09:24:00Z", "Check the Meta page subscription and form mapping for the Orchard campaign."),
    request(213, "biz_atlas", "TK-1049", ["configuration"], 24, "active", "Noor Haddad", "2026-12-13T16:00:00Z", "Prepare the single sign-on settings with their IT contact.", "2026-12-13T17:05:00Z"),
    request(209, "biz_harbor", "TK-1038", ["configuration"], 1, "expired", "Devon Ashby", "2026-12-02T10:50:00Z", "Confirm the account to disable.", "2026-12-02T11:05:00Z"),
    request(204, "biz_quill", null, ["import_diagnostics"], 4, "denied", "Noor Haddad", "2026-11-19T09:00:00Z", "Investigate duplicate records after a bulk edit.", "2026-11-19T10:30:00Z"),
    request(198, "biz_summit", null, ["integration_logs"], 24, "revoked", "Devon Ashby", "2026-11-02T13:00:00Z", "Trace a repeating sync error.", "2026-11-02T13:40:00Z"),
  ];
  return { tickets, accessRequests };
}

/** What a support session may read. CRM records and conversations are deliberately not offered. */
export const ACCESS_SCOPES = {
  configuration: { label: "Workspace configuration", detail: "Settings, pipelines, roles and member list. Read only." },
  integration_logs: { label: "Integration and sync logs", detail: "Connection status and sanitized sync errors. Read only." },
  import_diagnostics: { label: "Job diagnostics", detail: "Background job status and error codes. Read only." },
  billing: { label: "Billing profile", detail: "Invoices and billing contact. Read only." },
};
