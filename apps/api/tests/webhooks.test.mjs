import "reflect-metadata";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createWebhookSubscriptionInput, listWebhookDeliveriesQuery, updateWebhookSubscriptionInput, webhookEvents, webhookUrlIssue } from "@folio/contracts/integrations";
import { webhookDeliveries, webhookSubscriptions } from "@folio/database/schema/integrations";
import { webhookPausedEvent } from "../dist/integrations/events.js";
import { WebhookSubscriptionsController } from "../dist/integrations/webhooks-controller.js";
import { WebhookDeliveries, webhookEndpoint } from "../dist/integrations/webhook-deliveries.js";
import { FAILING_LIMIT_MS, MAX_FAILURES, RETRY_DELAYS_MS, afterFailure, answerError, newWebhookSecret, webhookBody, webhookHost, webhookSignature } from "../dist/integrations/webhook-rules.js";
import { ConnectionSubjects } from "../dist/integrations/subjects.js";
import { WebhookSources } from "../dist/integrations/webhook-sources.js";
import { MAX_WEBHOOKS, WebhookSubscriptions } from "../dist/integrations/webhook-subscriptions.js";
import { NotificationSubjects, Participants, SafeHttp, RunLater, SafeHttpError, earlierEventWaits, isDeniedAddress } from "../dist/platform/public.js";
import { NotificationFanout } from "../dist/notifications/fanout.js";
import { RecordWebhooks } from "../dist/public-api/webhooks.js";
import { publicDeal } from "../dist/public-api/views.js";
import { declaredPermissions, partOf } from "../dist/tenancy/pipeline.js";

// TC-INT-013, the part that needs no database, queue or receiver. Real deliveries, order under two workers, RLS and the
// screens belong to the integration and browser parts.
const fromDatabase = createRequire(fileURLToPath(new URL("../../../packages/database/package.json", import.meta.url)));
const { drizzle } = fromDatabase("drizzle-orm/pg-proxy");
const { getTableColumns } = fromDatabase("drizzle-orm");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [workspace, owner, user, hook, event, record, delivery] = [1, 2, 3, 4, 5, 6, 7].map(id);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const address = "https://hooks.example.com/catch/token-in-path";
const secret = "whsec_test-only";

/** A database that answers each statement by the first matching pattern, once or always, and keeps what was asked. */
function scripted(...answers) {
  const asked = [];
  const after = [];
  const contexts = [];
  const tx = drizzle(async (sql, params) => {
    asked.push({ sql, params });
    const at = answers.findIndex(([pattern]) => pattern.test(sql));
    const [, found, once] = answers[at] ?? [null, []];
    if (once) answers.splice(at, 1);
    // Also as a raw result, which the driver hands over with its rows and count.
    const rows = Object.assign([...found], { rows: found, rowCount: found.length || 1 });
    return { rows };
  });
  return {
    asked,
    after,
    contexts,
    tx,
    database: {
      run: (context, work) => {
        contexts.push(context);
        return work(tx);
      },
      afterCommit: (work) => after.push(work),
    },
    all: (pattern) => asked.filter(({ sql }) => pattern.test(sql)),
  };
}
/** A row as the driver returns a whole table: every column in order. */
const whole = (table, values) => Object.keys(getTableColumns(table)).map((key) => (key in values ? values[key] : null));
const refused = (status, code) => (error) => {
  assert.equal(error.getStatus?.(), status, error.stack);
  if (code) assert.equal(error.getResponse().error?.code ?? error.getResponse().code, code);
  return true;
};
const values = ({ params }) => JSON.stringify(params);

test("TC-INT-013 AC-INT-029 an address is a public https name on the standard port", () => {
  for (const good of ["https://example.com", "https://hooks.example.com/a/b?key=1", "https://xn--bcher-kva.example/hook", `https://example.com/${"a".repeat(2028)}`]) {
    assert.equal(webhookUrlIssue(good), null, good);
  }
  for (const bad of [
    "", "example.com", "http://example.com", "ftp://example.com", "javascript:alert(1)", "https://user:pw@example.com", "https://user@example.com",
    "https://example.com/#part", "https://example.com:8443/", "https://10.0.0.1/", "https://127.0.0.1", "https://2130706433/", "https://0x7f.1/", "https://[::1]/",
    "https://localhost/", "https://redis/", "https://api.internal/", "https://printer.local/", "https://a.localhost/", "https://api.internal./", `https://example.com/${"a".repeat(2029)}`,
  ]) {
    assert.equal(typeof webhookUrlIssue(bad), "string", bad);
  }
  assert.equal(webhookUrlIssue("https://example.com:443/x"), null, "the standard port may be written out");
});

test("TC-INT-013 AC-INT-028 creating and changing need an address and known events", () => {
  const good = { url: "  https://Example.COM/Hook ", events: ["lead.created"] };
  assert.deepEqual(createWebhookSubscriptionInput.parse(good), { url: "https://example.com/Hook", events: ["lead.created"] });
  assert.equal(createWebhookSubscriptionInput.safeParse({ url: address, events: [...webhookEvents] }).success, true);
  for (const bad of [
    {}, { url: address }, { events: ["lead.created"] }, { url: "", events: ["lead.created"] }, { url: address, events: [] }, { url: address, events: ["lead.deleted"] },
    { url: address, events: ["webhook.test"] }, { url: address, events: ["deal.won", "deal.won"] }, { url: address, events: "deal.won" }, { url: 5, events: ["deal.won"] },
    { ...good, secret: "mine" }, { ...good, workspaceId: workspace }, { ...good, status: "ACTIVE" }, null,
  ]) {
    assert.equal(createWebhookSubscriptionInput.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.equal(updateWebhookSubscriptionInput.safeParse({ expectedVersion: 1, events: ["deal.won"] }).success, true);
  assert.equal(updateWebhookSubscriptionInput.safeParse({ expectedVersion: 1, url: address }).success, true);
  for (const bad of [{ expectedVersion: 1 }, { url: address }, { expectedVersion: 0, url: address }, { expectedVersion: 1, events: [] }, { expectedVersion: 1, url: "http://example.com" }]) {
    assert.equal(updateWebhookSubscriptionInput.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.equal(listWebhookDeliveriesQuery.safeParse({ status: "FAILED", limit: "100" }).success, true);
  for (const bad of [{ status: "RECEIVED" }, { limit: "101" }, { limit: "0" }, { url: "x" }]) assert.equal(listWebhookDeliveriesQuery.safeParse(bad).success, false);
});

test("TC-INT-013 AC-INT-028 every operation is for Owners and Admins, in the API module", () => {
  const routes = Object.getOwnPropertyNames(WebhookSubscriptionsController.prototype).filter((name) => name !== "constructor");
  assert.deepEqual(routes.sort(), ["create", "delete", "list", "log", "resume", "test", "update"]);
  for (const name of routes) {
    const handler = WebhookSubscriptionsController.prototype[name];
    assert.deepEqual(declaredPermissions(handler), ["integrations.manage"], name);
    assert.equal(partOf(WebhookSubscriptionsController, handler)?.module, "api", name);
  }
});

test("TC-INT-013 AC-INT-030 a receiver can check the signature with the secret alone", () => {
  const body = webhookBody({ eventId: event, event: "deal.won", occurredAt: new Date("2026-05-01T10:00:00.000Z"), data: { id: record, title: "Café" } });
  assert.deepEqual(JSON.parse(body), { id: event, type: "deal.won", occurredAt: "2026-05-01T10:00:00.000Z", data: { id: record, title: "Café" } });
  const header = webhookSignature(secret, body, new Date(1_777_000_000_999));
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header);
  assert.equal(t, "1777000000", "whole seconds");
  assert.equal(v1, createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest("hex"));
  assert.notEqual(webhookSignature("whsec_other", body, new Date(1_777_000_000_999)), header);
  assert.notEqual(webhookSignature(secret, `${body} `, new Date(1_777_000_000_999)), header);
  const made = new Set(Array.from({ length: 50 }, newWebhookSecret));
  assert.equal(made.size, 50);
  for (const one of made) assert.match(one, /^whsec_[A-Za-z0-9_-]{43}$/, "256 bits");
  assert.equal(webhookHost(address), "hooks.example.com");
});

test("TC-INT-013 AC-INT-031 only 2xx delivers", () => {
  for (const status of [200, 201, 202, 204, 299]) assert.equal(answerError(status), null);
  for (const status of [300, 301, 302, 304, 307, 308, 399]) assert.equal(answerError(status), "REDIRECTED");
  for (const status of [199, 400, 401, 404, 410, 429, 500, 503]) assert.equal(answerError(status), "REFUSED");
});

test("TC-INT-013 AC-INT-031 AC-INT-032 retries follow the schedule for a day, then the webhook pauses", () => {
  assert.deepEqual(RETRY_DELAYS_MS, [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR]);
  const start = new Date("2026-05-01T00:00:00Z");
  let now = start;
  let failingSince = null;
  const waits = [];
  for (let retry = 0; ; retry += 1) {
    const next = afterFailure({ retry, failingSince, failuresInARow: retry + 1 }, now);
    if (next.pause) break;
    waits.push(next.nextAttemptAt - now);
    ({ failingSince, nextAttemptAt: now } = next);
    assert.equal(+failingSince, +start);
  }
  assert.deepEqual(waits.slice(0, 6), RETRY_DELAYS_MS);
  assert.equal(waits.length, 7, "one last try at the end of the day");
  assert.equal(now - start, FAILING_LIMIT_MS);

  const at = (ms, failuresInARow = 1) => afterFailure({ retry: 9, failingSince: start, failuresInARow }, new Date(+start + ms)).pause;
  assert.equal(at(FAILING_LIMIT_MS - 1), false);
  assert.equal(at(FAILING_LIMIT_MS), true);
  assert.equal(at(MINUTE, MAX_FAILURES - 1), false, "49 in a row");
  assert.equal(at(MINUTE, MAX_FAILURES), true, "50 in a row, of whatever events");
  assert.equal(MAX_FAILURES, 50);
  const late = afterFailure({ retry: 0, failingSince: start, failuresInARow: 1 }, new Date(+start + FAILING_LIMIT_MS - 10));
  assert.equal(+late.nextAttemptAt, +start + FAILING_LIMIT_MS, "never past the limit");
});

const deny = { resolve: async (host) => (host === "nowhere.example" ? Promise.reject(new Error("ENOTFOUND")) : [{ address: host.startsWith("inside") ? "10.0.0.5" : "93.184.216.34", family: 4 }]) };

test("TC-INT-013 AC-INT-029 an address that leads to a private system is refused by name", async () => {
  const http = new SafeHttp({ client: {} }, deny);
  const check = (url) => http.assertAllowed(webhookEndpoint("webhook-check", url), url);
  await check(address);
  await assert.rejects(check("https://inside.example.com/"), (error) => error instanceof SafeHttpError && error.code === "ADDRESS_DENIED");
  await assert.rejects(check("https://nowhere.example/"), (error) => error instanceof SafeHttpError && error.code === "UPSTREAM_ERROR");
  await assert.rejects(check("http://hooks.example.com/"), SafeHttpError);
  await assert.rejects(check("https://hooks.example.com:8443/"), SafeHttpError);
  const mixed = new SafeHttp({ client: {} }, { resolve: async () => [{ address: "93.184.216.34", family: 4 }, { address: "169.254.169.254", family: 4 }] });
  await assert.rejects(mixed.assertAllowed(webhookEndpoint("w", address), address), SafeHttpError, "one private address among public ones");
  const endpoint = webhookEndpoint("webhook-x", address);
  assert.deepEqual(endpoint.allowedHosts, ["hooks.example.com"]);
  assert.equal(endpoint.timeoutMs, 10_000);
  assert.equal(endpoint.followSameHostRedirects, undefined, "no redirect is followed");
  assert.equal(endpoint.privatePath, true, "the path stays out of the log");
});

/** Sources with the seven events of today, or those given. */
function sourcesOn(script, events = ["lead.created", "lead.converted", "contact.created", "deal.created", "deal.stage-changed", "deal.won", "deal.lost"], read = async () => ({ id: record })) {
  const handlers = [];
  const queued = [];
  const sources = new WebhookSources({ register: (handler) => handlers.push(handler) }, script.database, { restore: async (job) => queued.push(job) });
  for (const name of events) {
    const recordType = name.split(".")[0];
    sources.register({ event: name, on: { type: `x.${name}`, version: 1 }, recordType, recordKey: `${recordType}Id`, read });
  }
  return { sources, handlers, queued };
}

test("TC-INT-013 AC-INT-028 the public API's records, tickets and meetings give nine events, read as the whole workspace and nothing more", async () => {
  const registered = [];
  const seen = [];
  const reads = (result) => ({
    get: async (reader, recordId) => {
      seen.push({ reader, recordId });
      return result();
    },
  });
  const { HttpException } = createRequire(import.meta.url)("@nestjs/common");
  let failure = null;
  const answer = () => {
    if (failure) throw failure;
    return { data: { id: record, title: "Deal", pipeline: {}, stage: {}, contacts: [], company: null, ownerName: "Rae" } };
  };
  const script = scripted();
  const closed = new Set(["deals.read"]);
  new RecordWebhooks({ register: (source) => registered.push(source) }, script.database, { closed: async () => closed }, reads(answer), reads(answer), reads(answer)).onModuleInit();
  assert.deepEqual(registered.map((source) => [source.event, source.on.type, source.recordKey]), [
    ["lead.created", "leads.lead-created", "leadId"],
    ["lead.converted", "leads.lead-converted", "leadId"],
    ["contact.created", "customers.contact-created", "contactId"],
    ["deal.created", "sales.deal-created", "dealId"],
    ["deal.stage-changed", "sales.deal-stage-changed", "dealId"],
    ["deal.won", "sales.deal-won", "dealId"],
    ["deal.lost", "sales.deal-lost", "dealId"],
    ["ticket.created", "support.ticket-created", "ticketId"],
    ["meeting.booked", "calendar.meeting-booked", "meetingId"],
  ]);
  const won = registered.find((source) => source.event === "deal.won");
  const shown = await won.read(workspace, hook, record);
  assert.equal(shown.id, record);
  assert.equal("ownerName" in shown, false, "members' names stay inside");
  const { reader } = seen[0];
  assert.equal(reader.kind, "INTEGRATION");
  assert.equal(reader.workspaceId, workspace);
  assert.equal(reader.visibility, "WORKSPACE");
  assert.equal(reader.closed, closed, "what the workspace can't use stays closed");
  assert.deepEqual([...reader.ceiling].sort(), ["companies.read", "contacts.read", "deals.read", "leads.read"]);
  failure = new HttpException("gone", 404);
  assert.equal(await won.read(workspace, hook, record), null, "an erased record");
  failure = new HttpException("no", 403);
  await assert.rejects(won.read(workspace, hook, record), "any other failure is not hidden");
});

test("TC-INT-013 a meeting is sent without its notes, and not at all once the calendar is closed or it is gone", async () => {
  const registered = [];
  const asked = [];
  let open = true;
  let stored = { id: record, title: "Intro call", status: "SCHEDULED", contactId: id(23), notes: "private", reminderMinutes: 15 };
  const access = { isOpen: async (_workspaceId, module) => { asked.push(module); return open; } };
  const meetings = { record: async (...place) => { asked.push(place); return stored; } };
  new RecordWebhooks({ register: (source) => registered.push(source) }, null, access, null, null, null, null, meetings).onModuleInit();
  const booked = registered.find((source) => source.event === "meeting.booked");
  const shown = await booked.read(workspace, hook, record);
  assert.deepEqual(asked, ["calendar", [workspace, record]]);
  assert.equal(shown.title, "Intro call");
  assert.deepEqual(Object.keys(shown).sort(), [
    "bookingPageId", "contactId", "createdAt", "dealId", "endsAt", "id", "leadId", "location", "organizerMembershipId", "startsAt", "status", "timeZone", "title", "updatedAt", "version",
  ]);
  stored = null;
  assert.equal(await booked.read(workspace, hook, record), null, "gone");
  stored = { id: record };
  open = false;
  assert.equal(await booked.read(workspace, hook, record), null, "out of the plan");
});

test("TC-INT-013 a deal is sent in a closed shape", () => {
  const view = {
    id: record, title: "Pilot", amount: "10.00", closingAmount: null, pipeline: { id: id(20), name: "Sales", archived: false },
    stage: { id: id(21), name: "Won", category: "WON", probability: 100, archived: false }, company: { id: id(22), name: "Acme", restricted: false, archived: false },
    contacts: [{ contactId: id(23), name: "Ann", restricted: false, archived: false, isPrimary: true, relationshipLabel: "Buyer" }],
    ownerMembershipId: owner, ownerName: "Rae", expectedCloseDate: null, customFields: {}, tagIds: [], closedAt: null, lostReason: null, archivedAt: null, version: 2,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", secretNote: "x",
  };
  const shown = publicDeal(view);
  assert.deepEqual(Object.keys(shown).sort(), [
    "amount", "archivedAt", "closedAt", "closingAmount", "companyId", "contacts", "createdAt", "customFields", "expectedCloseDate", "id", "lostReason", "ownerMembershipId",
    "pipeline", "stage", "tagIds", "title", "updatedAt", "version",
  ]);
  assert.deepEqual(shown.contacts, [{ contactId: id(23), isPrimary: true }]);
  assert.deepEqual(shown.stage, { id: id(21), name: "Won", category: "WON" });
  assert.equal(publicDeal({ ...view, company: null }).companyId, null);
});

test("TC-INT-013 AC-INT-031 an event becomes one delivery for each webhook that asked, in the handler's own unit of work", async () => {
  const script = scripted([/from "webhook_subscriptions"/, [[hook], [id(40)]]]);
  const { handlers, queued, sources } = sourcesOn(script);
  assert.deepEqual(sources.available(), ["lead.created", "lead.converted", "contact.created", "deal.created", "deal.stage-changed", "deal.won", "deal.lost"]);
  const won = handlers.find((handler) => handler.name === "integrations.webhook-deal-won");
  await won.handle(script.tx, { id: event, workspaceId: workspace, payload: { dealId: record } });
  const [asked] = script.all(/from "webhook_subscriptions"/);
  assert.match(asked.sql, /= any\("webhook_subscriptions"\."events"\)/);
  assert.match(asked.sql, /"created_at" <= \(select/, "only what happened after the webhook was made");
  assert.ok(asked.params.includes(workspace) && asked.params.includes("deal.won"));
  assert.doesNotMatch(asked.sql, /"status"/, "a paused webhook keeps collecting");
  const [insert] = script.all(/insert into "webhook_deliveries"/);
  for (const expected of [hook, id(40), event, record]) assert.ok(insert.params.includes(expected));
  assert.equal(queued.length, 0, "nothing is queued before the commit");
  for (const work of script.after) await work();
  assert.deepEqual(queued.map((job) => job.data), [{ workspaceId: workspace, subscriptionId: hook }, { workspaceId: workspace, subscriptionId: id(40) }]);
  assert.notEqual(queued[0].jobId, queued[1].jobId);

  const none = scripted();
  const quiet = sourcesOn(none);
  await quiet.handlers[0].handle(none.tx, { id: event, workspaceId: workspace, payload: { leadId: record } });
  assert.equal(none.all(/insert/).length, 0, "no webhook asked");
  for (const bad of [{ workspaceId: null, payload: { leadId: record } }, { workspaceId: workspace, payload: {} }, { workspaceId: workspace, payload: { leadId: "x" } }, { workspaceId: workspace, payload: null }]) {
    await assert.rejects(quiet.handlers[0].handle(none.tx, { id: event, ...bad }), { code: "INVALID_EVENT" });
  }
  assert.throws(() => sources.register({ event: "deal.won", on: { type: "x", version: 1 }, recordType: "deal", recordKey: "dealId", read: async () => null }), /twice/);
});

test("TC-INT-013 AC-INT-031 an event still in the outbox holds back later ones of its record", async () => {
  const waiting = scripted([/from "outbox_events"/, [["1"]]]);
  const { sources } = sourcesOn(waiting);
  const deals = sources.handlersOf("deal");
  assert.equal(deals.length, 4, "only the deal's handlers");
  assert.equal(await earlierEventWaits(waiting.tx, workspace, { id: event, recordId: record }, deals), true);
  const [{ sql, params }] = waiting.asked;
  assert.match(sql, /o\.workspace_id = /);
  assert.ok(params.includes(workspace) && params.includes("integrations.webhook-deal-won"));
  assert.equal(await earlierEventWaits(scripted().tx, workspace, { id: event, recordId: record }, deals), false);
  const unasked = scripted();
  assert.equal(await earlierEventWaits(unasked.tx, workspace, { id: event, recordId: record }, []), false);
  assert.equal(unasked.asked.length, 0);
});

/** A vault that only shows it was used: the sealed text is the secret reversed. */
const vault = {
  seal: (_context, plain) => ({ keyVersion: 1, wrappedKey: Buffer.from("w"), nonce: Buffer.from("n"), ciphertext: Buffer.from(plain).reverse() }),
  open: (_context, sealed) => Buffer.from(sealed.ciphertext).reverse(),
};
const sealedRow = [1, Buffer.from("w"), Buffer.from("n"), Buffer.from(secret).reverse()];
const pendingRow = (extra = {}) =>
  whole(webhookDeliveries, {
    id: delivery, workspaceId: workspace, subscriptionId: hook, eventId: event, event: "deal.won", recordType: "deal", recordId: record, occurredAt: "2026-05-01 10:00:00+00",
    attempt: 1, retry: 0, status: "PENDING", nextAttemptAt: "2026-05-01 10:00:00+00", createdAt: "2026-05-01 10:00:00+00", ...extra,
  });

function deliverer(answers, { request, held = false, events, read } = {}) {
  const script = scripted(...answers);
  const sent = [];
  const parts = sourcesOn(script, events, read);
  const http = {
    request: async (endpoint, input) => {
      sent.push({ endpoint, input });
      return request(sent.length);
    },
  };
  const entitlements = { isHeld: async () => held, heldAmong: async (ids) => new Set(held ? ids : []) };
  const jobs = [];
  const handled = [];
  const service = new WebhookDeliveries(
    script.database, http, vault, entitlements, { limit: async () => undefined }, { handle: (one) => handled.push(one), every: (job) => jobs.push(job) }, { register: () => undefined }, new Participants(), parts.sources,
  );
  return { script, sent, service, handled, ...parts };
}
const claimable = (row = pendingRow(), subscription = "ACTIVE") => [
  [/select "url", "status", "key_version"/, [[address, subscription, ...sealedRow]]],
  [/select "id", "workspace_id", "subscription_id".* from "webhook_deliveries" where/s, [row], true],
];
const job = { workspaceId: workspace, subscriptionId: hook };
const locked = (failures = 0, status = "ACTIVE") => [/select "url", "status", "failure_count"/, [[address, status, failures]]];
const answer = (status) => () => ({ status, headers: {}, body: Buffer.alloc(0) });
const deliveryUpdate = /update "webhook_deliveries" set "status"/;

test("TC-INT-013 AC-INT-030 AC-INT-031 a due event is signed, sent and marked delivered, outside any unit of work", async () => {
  let open = 0;
  const { script, sent, service } = deliverer([locked(3), ...claimable()], {
    request: () => {
      assert.equal(open, 0);
      return answer(204)();
    },
  });
  const run = script.database.run;
  script.database.run = async (context, work) => {
    open += 1;
    try {
      return await run(context, work);
    } finally {
      open -= 1;
    }
  };
  await service.deliver(job);
  assert.equal(sent.length, 1);
  const [{ endpoint, input }] = sent;
  assert.equal(endpoint.provider, `webhook-${hook}`);
  assert.equal(input.method, "POST");
  assert.equal(input.url, address);
  assert.deepEqual(JSON.parse(input.body), { id: event, type: "deal.won", occurredAt: "2026-05-01T10:00:00.000Z", data: { id: record } });
  const [, t, v1] = /^t=(\d+),v1=(\w+)$/.exec(input.headers["Folio-Signature"]);
  assert.equal(v1, createHmac("sha256", secret).update(`${t}.${input.body}`).digest("hex"));
  assert.ok(Math.abs(Date.now() / 1000 - Number(t)) < 5);
  const [claim] = script.all(/for update of .*skip locked/s);
  assert.match(claim.sql, /not exists \(select 1 from "webhook_deliveries" "earlier"/, "an undelivered earlier event of the record comes first");
  const [update] = script.all(deliveryUpdate);
  assert.ok(update.params.includes("DELIVERED") && update.params.includes(204));
  assert.equal(script.all(/insert into "webhook_deliveries"/).length, 0, "no retry");
  const [subscription] = script.all(/update "webhook_subscriptions"/);
  assert.equal(subscription.params[0], 0, "the count of failures starts again");
  assert.deepEqual(new Set(script.contexts.map((context) => JSON.stringify(context))), new Set([JSON.stringify({ workspaceId: workspace })]));
});

test("TC-INT-013 AC-INT-029 AC-INT-031 a failure is logged and tried again a minute later, and a redirect is a failure", async () => {
  for (const [request, code, status] of [
    [answer(302), "REDIRECTED", 302],
    [answer(500), "REFUSED", 500],
    [() => { throw new SafeHttpError("TIMEOUT"); }, "TIMEOUT", null],
    [() => { throw new SafeHttpError("ADDRESS_DENIED"); }, "ADDRESS_DENIED", null],
  ]) {
    const { script, sent, service } = deliverer([locked(), ...claimable()], { request });
    await service.deliver(job);
    assert.equal(sent.length, 1, "one attempt, then other webhooks have their turn");
    const [update] = script.all(deliveryUpdate);
    assert.ok(update.params.includes("FAILED") && update.params.includes(code) && update.params.includes(status), code);
    const [next] = script.all(/insert into "webhook_deliveries"/);
    assert.ok(next.params.includes(event) && next.params.includes(2), "the same event, attempt 2");
    const retryAt = next.params.filter((value) => typeof value === "string" && /^\d{4}-/.test(value)).map(Date.parse);
    assert.ok(retryAt.some((time) => Math.abs(time - Date.now() - MINUTE) < 5000), values(next));
    assert.equal(script.all(/insert into "(audit_logs|outbox_events)"/).length, 0, "not paused");
  }
});

test("TC-INT-013 AC-INT-032 the 50th failure pauses once, with an audit entry and an event", async () => {
  const { script, service } = deliverer([locked(49), ...claimable()], { request: answer(500) });
  await service.deliver(job);
  const [subscription] = script.all(/update "webhook_subscriptions"/);
  assert.ok(subscription.params.includes(50) && subscription.params.includes("PAUSED"));
  const [audit] = script.all(/insert into "audit_logs"/);
  assert.ok(audit.params.includes("webhook.paused") && audit.params.includes("SYSTEM"));
  assert.match(values(audit), /hooks\.example\.com/);
  assert.doesNotMatch(values(audit), /token-in-path/, "the path often gives access");
  const [told] = script.all(/insert into "outbox_events"/);
  assert.ok(told.params.includes(webhookPausedEvent.type));
  assert.doesNotMatch(values(told), /example\.com/);
  assert.equal(script.all(/insert into "webhook_deliveries"/).length, 1, "the event is kept for the resume");

  const day = deliverer([locked(6), ...claimable(pendingRow({ retry: 7, attempt: 8, failingSince: "2026-05-01 10:00:00+00" }))], { request: answer(500) });
  await day.service.deliver(job);
  assert.ok(day.script.all(/update "webhook_subscriptions"/)[0].params.includes("PAUSED"), "a day of failures");

  const already = deliverer([locked(50, "PAUSED"), ...claimable()], { request: answer(500) });
  await already.service.deliver(job);
  assert.equal(already.script.all(/insert into "(audit_logs|outbox_events)"/).length, 0, "an attempt that ended after the pause tells nobody again");
});

test("TC-INT-013 AC-INT-031 an earlier event that left the outbox during the claim is not overtaken", async () => {
  // Neither pending at the first look nor in the outbox at the second: its delivery was written in between.
  const between = [/select "id" from "webhook_deliveries" where .* exists \(select 1 from "webhook_deliveries" "earlier"/s, [[delivery]], true];
  const { script, sent, service } = deliverer([between, locked(), ...claimable()], { request: answer(200) });
  await service.deliver(job);
  assert.equal(sent.length, 0);
  const order = script.asked.map(({ sql }) => sql);
  const outbox = order.findIndex((sql) => /from "outbox_events" o/.test(sql));
  const again = order.findIndex((sql) => /^select "id" from "webhook_deliveries" where/.test(sql));
  assert.ok(outbox >= 0 && again > outbox, "the outbox is asked first, or the gap stays open");
  assert.match(order[again], /\("earlier"\."occurred_at", "earlier"\."event_id"\) < \("webhook_deliveries"\."occurred_at", "webhook_deliveries"\."event_id"\)/);
  const [moved] = script.all(/update "webhook_deliveries" set "next_attempt_at"/);
  assert.ok(moved.params.includes(5), "it is looked at again in seconds");
});

test("TC-INT-013 slow webhooks never hold every job slot, nor one workspace all of the webhooks'", async () => {
  const { service, handled } = deliverer([], {});
  service.onModuleInit();
  const [{ run }] = handled;
  const ends = [];
  service.deliver = () => new Promise((resolve, reject) => ends.push({ resolve, reject }));
  const of = (workspaceId, n) => run({ workspaceId, subscriptionId: id(n) });
  const later = (error) => error instanceof RunLater && error.seconds > 0;
  const [first, second] = [of(workspace, 60), of(workspace, 61)];
  await assert.rejects(of(workspace, 62), later, "a third of one workspace");
  const other = of(id(70), 63);
  await assert.rejects(of(id(71), 64), later, "a fourth in all, of five slots");
  assert.equal(ends.length, 3);
  ends[0].reject(new Error("failed"));
  await assert.rejects(first, /failed/);
  const next = of(workspace, 62);
  assert.equal(ends.length, 4, "a job that failed gives its slot back");
  for (const { resolve } of ends) resolve();
  await Promise.all([second, other, next]);
});

test("TC-INT-013 AC-INT-029 a name that is slow to resolve ends within the limit, and tunnelled private addresses are denied", async () => {
  const slow = new SafeHttp({ client: {} }, { resolve: () => new Promise(() => undefined) });
  const alive = setTimeout(() => undefined, 5000);
  try {
    await assert.rejects(slow.assertAllowed({ ...webhookEndpoint("w", address), timeoutMs: 20 }, address), (error) => error instanceof SafeHttpError && error.code === "TIMEOUT");
  } finally {
    clearTimeout(alive);
  }
  for (const bad of ["2002:7f00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "64:ff9b:1::a00:1", "fec0::1", "::ffff:10.0.0.1", "64:ff9b::a9fe:a9fe"]) assert.equal(isDeniedAddress(bad), true, bad);
  for (const good of ["2606:4700::1111", "2001:4860:4860::8888", "93.184.216.34"]) assert.equal(isDeniedAddress(good), false, good);
  const { service } = manager([], { resolve: async () => { throw new SafeHttpError("TIMEOUT"); } });
  await assert.rejects(service.create(actor, {}, input, randomUUID()), refused(400, "INVALID_INPUT"));
});

test("TC-INT-013 what is not sent is not an attempt", async () => {
  const pausedHook = deliverer([locked(), ...claimable(pendingRow(), "PAUSED")], { request: answer(200) });
  await pausedHook.service.deliver(job);
  assert.equal(pausedHook.sent.length, 0, "a paused webhook");

  const held = deliverer([locked(), ...claimable()], { request: answer(200), held: true });
  await held.service.deliver(job);
  assert.equal(held.script.asked.length, 0, "a workspace on hold");

  const deleted = deliverer([], { request: answer(200) });
  await deleted.service.deliver(job);
  assert.equal(deleted.sent.length, 0, "a deleted webhook");

  const retryAt = new Date(Date.now() + 5 * MINUTE);
  const asked = deliverer([locked(), ...claimable()], { request: () => { throw new SafeHttpError("THROTTLED", retryAt); } });
  await asked.service.deliver(job);
  assert.equal(asked.script.all(deliveryUpdate).length, 0, "a pause the receiver asked for is no failure");
  assert.ok(asked.script.all(/update "webhook_deliveries" set "next_attempt_at"/).some(({ params }) => params.some((value) => Date.parse(value) === +retryAt)));

  const early = deliverer([[/from "outbox_events" o/, [["1"]]], locked(), ...claimable()], { request: answer(200) });
  await early.service.deliver(job);
  assert.equal(early.sent.length, 0, "an earlier event of the record is still on its way");

  const unknown = deliverer([locked(), ...claimable(pendingRow({ event: "invoice.paid", recordType: "invoice" }))], { request: answer(200) });
  await unknown.service.deliver(job);
  assert.equal(unknown.sent.length, 0, "an event this release does not have");
});

test("TC-INT-013 AC-INT-030 a test is signed, logged and changes nothing else", async () => {
  const actor = { workspaceId: workspace, membershipId: owner, userId: user, role: "OWNER" };
  const row = [/select "url", "key_version"/, [[address, ...sealedRow]]];
  const still = [/select "id" from "webhook_subscriptions"/, [[hook]]];
  const good = deliverer([row, still], { request: answer(200) });
  const result = await good.service.test(actor, {}, hook);
  assert.equal(result.data.delivered, true);
  assert.equal(result.data.statusCode, 200);
  assert.equal(JSON.parse(good.sent[0].input.body).type, "webhook.test");
  assert.equal(good.sent[0].endpoint.provider, `webhook-test-${hook}`, "a circuit of its own");
  assert.equal(good.script.all(/insert into "webhook_deliveries"/).length, 1);
  assert.equal(good.script.all(/update/).length, 0, "it counts for nothing");

  const bad = deliverer([row, still], { request: answer(410) });
  assert.deepEqual({ ...(await bad.service.test(actor, {}, hook)).data, durationMs: 0 }, { delivered: false, statusCode: 410, errorCode: "REFUSED", durationMs: 0 });
  const removed = deliverer([row], { request: answer(200) });
  assert.equal((await removed.service.test(actor, {}, hook)).data.delivered, true);
  assert.equal(removed.script.all(/insert/).length, 0, "deleted while the test was under way");
  await assert.rejects(deliverer([], { request: answer(200) }).service.test(actor, {}, hook), refused(404), "a webhook of another workspace");
});

test("TC-INT-013 the sweep asks for active webhooks with something due, never for a workspace on hold", async () => {
  const rows = [[workspace, hook], [workspace, id(41)]];
  const free = deliverer([[/select distinct/, rows]], {});
  await free.service.sweep();
  assert.deepEqual(free.queued.map((one) => one.data.subscriptionId), [hook, id(41)]);
  assert.deepEqual(free.script.contexts, [{ systemJob: "webhook-delivery" }]);
  const held = deliverer([[/select distinct/, rows]], { held: true });
  await held.service.sweep();
  assert.equal(held.queued.length, 0);
});

const actor = { workspaceId: workspace, membershipId: owner, userId: user, role: "OWNER" };
const member = (role = "OWNER", membershipId = owner) => [/from "workspace_memberships"/, [[membershipId, role, null, null]]];
const subscriptionRow = ({ status = "ACTIVE", version = 1, failures = 0, events = ["deal.won"] } = {}) => [
  /select "id", "url", "events".* from "webhook_subscriptions"/s,
  [[hook, address, events, status, failures, status === "PAUSED" ? "2026-05-02 10:00:00+00" : null, null, null, null, owner, "2026-05-01 10:00:00+00", version]],
];
function manager(answers, { planned = null, resolve } = {}) {
  const script = scripted(...answers);
  const parts = sourcesOn(script);
  const http = { assertAllowed: resolve ?? (async () => undefined) };
  const entitlements = { limit: async () => planned, check: async () => planned !== null };
  const members = { describeMembers: async () => new Map([[owner, { name: "Ada" }]]) };
  return { script, ...parts, service: new WebhookSubscriptions(script.database, entitlements, vault, http, { limit: async () => undefined }, members, parts.sources) };
}
const input = { url: address, events: ["deal.won"] };

test("TC-INT-013 AC-INT-030 the secret is in the creation answer only", async () => {
  const { script, service } = manager([member(), [/count\(\*\)/, [{ count: "0" }]], subscriptionRow()]);
  const { status, body } = await service.create(actor, {}, input, randomUUID());
  assert.equal(status, 201);
  const { signingSecret } = body.data;
  assert.match(signingSecret, /^whsec_/);
  for (const { sql, params } of script.asked) {
    assert.equal(JSON.stringify(params).includes(signingSecret), false, `readable secret in: ${sql}`);
  }
  assert.match(values(script.all(/insert into "audit_logs"/)[0]), /hooks\.example\.com/);
  assert.doesNotMatch(values(script.all(/insert into "audit_logs"/)[0]), /token-in-path/);
  const listed = await service.list(actor);
  assert.equal(JSON.stringify(listed).includes("whsec_"), false);
  assert.equal(listed.limit, MAX_WEBHOOKS);
  assert.deepEqual(listed.data[0].createdBy, { membershipId: owner, name: "Ada" });
  for (const { sql } of script.all(/select .*from "webhook_subscriptions"/s)) assert.doesNotMatch(sql, /ciphertext|wrapped_key/);
});

test("TC-INT-013 a repeat of a creation adds nothing and shows no secret", async () => {
  const key = randomUUID();
  const first = manager([member(), [/count\(\*\)/, [{ count: "0" }]], subscriptionRow()]);
  await first.service.create(actor, {}, input, key);
  const stored = first.script.all(/insert into "idempotency_keys"/)[0].params;
  const fingerprint = stored.find((value) => /^[0-9a-f]{64}$/.test(value));
  assert.equal(JSON.stringify(stored).includes("whsec_"), false);
  const again = manager([member(), [/from "idempotency_keys"/, [[fingerprint, 201, JSON.stringify({ webhookId: hook })]]], subscriptionRow()]);
  const { body } = await again.service.create(actor, {}, input, key);
  assert.equal(body.data.signingSecret, null);
  assert.equal(body.data.webhook.id, hook);
  assert.equal(again.script.all(/insert into/).length, 0);
});

test("TC-INT-013 AC-INT-028 the 11th webhook is refused, and so are events this server does not send", async () => {
  const at = (count, options) => manager([member(), [/count\(\*\)/, [{ count: String(count) }]], subscriptionRow()], options);
  await at(9).service.create(actor, {}, input, randomUUID());
  const full = at(10);
  await assert.rejects(full.service.create(actor, {}, input, randomUUID()), refused(409, "WEBHOOK_LIMIT"));
  assert.equal(full.script.all(/insert into "webhook/).length, 0);
  await at(10, { planned: 20 }).service.create(actor, {}, input, randomUUID());
  for (const missing of ["ticket.created", "meeting.booked", "invoice.paid"]) {
    await assert.rejects(at(0).service.create(actor, {}, { ...input, events: ["deal.won", missing] }, randomUUID()), refused(400, "INVALID_INPUT"));
  }
});

test("TC-INT-013 AC-INT-028 AC-INT-029 wrong callers and private addresses change nothing", async () => {
  const denied = manager([member()], { resolve: async () => { throw new SafeHttpError("ADDRESS_DENIED"); } });
  await assert.rejects(denied.service.create(actor, {}, input, randomUUID()), refused(400, "INVALID_INPUT"));
  await assert.rejects(denied.service.update(actor, {}, hook, { expectedVersion: 1, url: address }), refused(400, "INVALID_INPUT"));
  assert.equal(denied.script.asked.length, 0);
  for (const role of ["MANAGER", "REP"]) {
    const { script, service } = manager([member(role), subscriptionRow({ status: "PAUSED" })]);
    const calls = [
      () => service.create(actor, {}, input, randomUUID()),
      () => service.update(actor, {}, hook, { expectedVersion: 1, events: ["deal.lost"] }),
      () => service.delete(actor, hook),
      () => service.resume(actor, hook, 1),
    ];
    for (const call of calls) await assert.rejects(call(), refused(403, "FORBIDDEN"), "demoted since the request began");
    assert.equal(script.all(/^(insert|update|delete)/).length, 0, role);
  }
  await assert.rejects(manager([]).service.delete(actor, hook), refused(404), "no longer a member");
  await assert.rejects(manager([member(), [/delete from/, []]]).service.delete(actor, hook), refused(404), "another workspace's webhook");
});

test("TC-INT-013 changing needs the current version and is audited without the path", async () => {
  await assert.rejects(manager([member(), subscriptionRow({ version: 2 })]).service.update(actor, {}, hook, { expectedVersion: 1, events: ["deal.lost"] }), refused(409, "VERSION_CONFLICT"));
  const same = manager([member(), subscriptionRow()]);
  await same.service.update(actor, {}, hook, { expectedVersion: 1, url: address, events: ["deal.won"] });
  assert.equal(same.script.all(/^(insert|update)/).length, 0, "nothing changed");
  const changed = manager([member(), subscriptionRow()]);
  await changed.service.update(actor, {}, hook, { expectedVersion: 1, url: "https://other.example.com/new-token" });
  const audit = values(changed.script.all(/insert into "audit_logs"/)[0]);
  assert.match(audit, /webhook\.updated/);
  assert.match(audit, /other\.example\.com/);
  assert.doesNotMatch(audit, /token/);
  // An event the server stopped offering does not block other changes, but cannot be added.
  const kept = manager([member(), subscriptionRow({ events: ["invoice.paid"] })]);
  await kept.service.update(actor, {}, hook, { expectedVersion: 1, events: ["invoice.paid", "deal.won"] });
  assert.equal(kept.script.all(/update "webhook_subscriptions"/).length, 1);
  await assert.rejects(manager([member(), subscriptionRow()]).service.update(actor, {}, hook, { expectedVersion: 1, events: ["invoice.paid"] }), refused(400, "INVALID_INPUT"));
});

test("TC-INT-013 AC-INT-032 a resume makes everything undelivered due with a fresh day of retries", async () => {
  await assert.rejects(manager([member(), subscriptionRow()]).service.resume(actor, hook, 1), refused(409, "WEBHOOK_NOT_PAUSED"));
  await assert.rejects(manager([member(), subscriptionRow({ status: "PAUSED", version: 4 })]).service.resume(actor, hook, 3), refused(409, "VERSION_CONFLICT"));
  const { script, service, queued } = manager([member(), subscriptionRow({ status: "PAUSED", version: 3, failures: 50 })]);
  await service.resume(actor, hook, 3);
  const [subscription] = script.all(/update "webhook_subscriptions"/);
  assert.ok(subscription.params.includes("ACTIVE") && subscription.params.includes(0) && subscription.params.includes(4));
  const [due] = script.all(/update "webhook_deliveries"/);
  assert.match(due.sql, /"retry" = .*"failing_since" = .*"next_attempt_at" = statement_timestamp\(\)/);
  assert.ok(due.params.includes("PENDING") && due.params.includes(workspace) && due.params.includes(hook), "never what was delivered");
  assert.match(values(script.all(/insert into "audit_logs"/)[0]), /webhook\.resumed/);
  assert.equal(queued.length, 0);
  for (const work of script.after) await work();
  assert.equal(queued.length, 1);
});

test("TC-INT-013 AC-INT-032 a pause is told to everyone who may resume it, and the notice names the host only", async () => {
  const registered = [];
  new NotificationFanout({ register: (handler) => registered.push(handler) }, { publish: async () => undefined }, { register: () => undefined }, new Participants(), scripted().database).onModuleInit();
  const paused = registered.filter((handler) => handler.type === webhookPausedEvent.type);
  assert.deepEqual(paused.map(({ name, version }) => [name, version]), [["notifications.webhook-paused", 1]]);
  const [admin, manager, rep] = [50, 51, 52].map(id);
  const script = scripted([/from "workspace_memberships"/, [[owner, "OWNER", null], [admin, "ADMIN", null], [manager, "MANAGER", null], [rep, "REP", null]]]);
  await paused[0].handle(script.tx, { id: event, type: webhookPausedEvent.type, workspaceId: workspace, actorKind: "SYSTEM", actorId: null, actorMembershipId: null, payload: { webhookId: hook } });
  const written = JSON.stringify(script.all(/insert into "notifications"/).map(({ params }) => params));
  for (const expected of [owner, admin, hook, "INTEGRATION_ATTENTION", "webhook"]) assert.ok(written.includes(expected), expected);
  for (const other of [manager, rep]) assert.equal(written.includes(other), false);
  await assert.rejects(paused[0].handle(script.tx, { id: event, workspaceId: workspace, actorKind: "SYSTEM", payload: {} }), "an event without its webhook");

  const naming = new Participants();
  new ConnectionSubjects(naming).onModuleInit();
  naming.onApplicationBootstrap();
  const subjects = naming.list(NotificationSubjects).map(({ impl }) => impl).find((impl) => impl.type === "webhook");
  const named = scripted([/from "webhook_subscriptions"/, [[hook, address]]]);
  assert.deepEqual(await subjects.describe(named.tx, actor, [hook]), [{ id: hook, title: "hooks.example.com", href: "/settings/webhooks" }]);
  assert.deepEqual(await subjects.describe(named.tx, { ...actor, role: "REP" }, [hook]), [], "a member demoted since");
  assert.deepEqual(await subjects.describe(named.tx, actor, []), []);
});

test("TC-INT-013 the tables are separated by workspace, purged after 30 days and erased with the workspace", () => {
  const folder = new URL("../../../packages/database/migrations/", import.meta.url);
  const [file] = readdirSync(folder).filter((name) => name.endsWith("_outbound_webhooks.sql"));
  const sql = readFileSync(new URL(file, folder), "utf8");
  for (const table of ["webhook_subscriptions", "webhook_deliveries"]) {
    assert.match(sql, new RegExp(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`));
    assert.match(sql, new RegExp(`CREATE POLICY "${table}_tenant" ON "${table}" TO folio_app\\s+USING \\("workspace_id" = [^;]+WITH CHECK \\("workspace_id" = `));
    assert.match(sql, new RegExp(`REVOKE TRUNCATE ON "${table}" FROM folio_app`));
    assert.match(sql, new RegExp(`GRANT SELECT, DELETE ON "${table}" TO folio_erasure`));
  }
  assert.match(sql, /"webhook_deliveries_purge_delete"[^;]+interval '30 days'/);
  assert.doesNotMatch(sql, /DROP /);
  const source = readFileSync(new URL("../src/integrations/erasure.ts", import.meta.url), "utf8");
  assert.match(source, /tables = \[webhookDeliveries, webhookSubscriptions,/, "the log before what it belongs to");
  assert.equal(webhookSubscriptions.ciphertext.notNull, true, "never stored without its seal");
});
