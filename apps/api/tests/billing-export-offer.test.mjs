import assert from "node:assert/strict";
import { test } from "node:test";
import { exportAdvice } from "../dist/billing/notice-mail.js";
import { EventConsumer } from "../dist/platform/public.js";
import { DAY, W, ok, refused, startBilling } from "./billing-stack.mjs";
import { BUILT_MODULES, sellPlan } from "./plan-rows.mjs";
import { origin } from "./stack.mjs";

const longDay = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(at);
const names = (modules) => modules.map(({ name }) => name);

// TC-BIL-006: before a plan without some modules begins, Owners are told and can export (BR-BIL-015).
test("TC-BIL-006 the export offer before a smaller plan", async (t) => {
  const { app, base, admin, user, workspace, subscriptions, inside, of, pay, choose, call, mail } = await startBilling(t, "folio_billing_export_offer_test", { mail: true });
  await sellPlan(admin, { code: "small", name: "Small", price: 900, yearly: 9000, entitlements: { seats: 5 }, modules: ["contacts", "leads"] });
  await sellPlan(admin, { code: "tiny", name: "Tiny", price: 500, entitlements: { seats: 5 }, modules: ["contacts"] });
  await sellPlan(admin, { code: "manual", name: "Manual", price: 1900, entitlements: { seats: 5 }, modules: BUILT_MODULES.filter((key) => key !== "automation") });
  await sellPlan(admin, { code: "whole", name: "Whole", price: 2900, entitlements: { seats: 5 } });
  await admin.query("update billing_plan_versions set monthly_price_id = 'price_' || plan_code, yearly_price_id = case when yearly_minor is not null then 'price_' || plan_code || '_year' end where plan_code in ('small', 'tiny', 'manual', 'whole')");
  const consumer = app.get(EventConsumer);
  const at = new Date(Math.floor(Date.now() / 1000) * 1000 + 20 * DAY);
  let sequence = 0;
  const company = async (name, others = []) => {
    sequence += 1;
    const owner = await user(`Owner ${sequence}`);
    const { id } = await workspace(name, [{ user: owner, role: "OWNER" }, ...others]);
    await inside(id, (tx) => subscriptions.startTrial(tx, id));
    await choose(id, "whole");
    await pay(id);
    await admin.query("update subscriptions set provider_customer_id = $2 where workspace_id = $1", [id, `cus_offer${sequence}`]);
    return { id, owner };
  };
  /** What the provider says now: it runs on `price`, and changes to `next` at the renewal. */
  const heard = async (id, next, { when = at, price = "price_whole", cancelsAt = null } = {}) => {
    const { version } = await of(id);
    const found = {
      id: `sub_${id.replaceAll("-", "")}`, items: [{ id: "si_1", priceId: price, quantity: 3 }], standing: "PAID", periodEndsAt: at, cancelsAt, paymentMethodId: null, couponId: null, discount: null,
      schedule: next && { id: "sub_sched_1", spent: false, next: { at: when, items: [{ priceId: next, quantity: 3 }] } },
    };
    assert.equal(await inside(id, (tx) => subscriptions.follow(tx, id, found, version)), true);
  };
  const events = async (id) => (await admin.query("select id, payload from outbox_events where workspace_id = $1 and type = 'billing.notice-due' order by occurred_at, id", [id])).rows;
  const deliver = async (id) => {
    for (const event of await events(id)) await consumer.consume({ eventId: event.id, handler: "billing.notice-email", workspaceId: id });
  };
  const inbox = async (who) => (await mail.messages(who.email)).reverse();
  const billing = async (id, as) => ok(await call("GET", `${W}/billing`, { id, as }));

  await t.test("AC-BIL-019 a planned smaller plan: the billing page says what goes, and Owners get one email", async () => {
    const [second, adm] = await Promise.all([user("Second Owner"), user("Ada Admin")]);
    const { id, owner } = await company("Smaller & Co", [{ user: second, role: "OWNER" }, { user: adm, role: "ADMIN" }]);
    assert.equal((await billing(id, owner)).plannedChange, null);
    await heard(id, "price_small");
    await heard(id, "price_small");
    const { plannedChange, plan } = await billing(id, adm);
    assert.deepEqual([plannedChange.planName, plannedChange.interval, plannedChange.at], ["Small", "MONTH", at.toISOString()]);
    assert.equal(plan.modules.length, BUILT_MODULES.length);
    assert.deepEqual(plannedChange.lostModules.map(({ key }) => key).sort(), BUILT_MODULES.filter((key) => !["contacts", "leads"].includes(key)).sort());
    assert.ok(names(plannedChange.lostModules).includes("Deals & Pipelines"));
    assert.deepEqual((await events(id)).map(({ payload }) => payload.notice), ["MODULES_LOST", "MODULES_LOST"], "one for each Owner");
    await deliver(id);
    await deliver(id);
    assert.deepEqual([(await inbox(second)).length, (await inbox(adm)).length], [1, 0]);
    const [message, ...more] = await inbox(owner);
    assert.equal(more.length, 0);
    assert.equal(message.Subject, `Your Folio CRM plan changes on ${longDay(at)}`);
    assert.ok(message.Text.includes(`The workspace "Smaller & Co" changes to the plan Small on ${longDay(at)}.`), message.Text);
    assert.match(message.Text, /does not include: Deals & Pipelines; Activities & Tasks; .*; API; Calendar; Marketing; Support\./);
    assert.match(message.Text, /If you need your deals as files, export them before that day on the billing page\. The other parts have no export\./);
    assert.ok(message.Text.includes(`${origin}/w/${id}/settings/billing`));
  });

  await t.test("AC-BIL-020 told again only for another plan; not for another date or interval", async () => {
    const { id } = await company("Again Co");
    await heard(id, "price_small");
    await heard(id, "price_small", { when: new Date(at.getTime() + DAY) });
    await heard(id, "price_small_year");
    assert.equal((await events(id)).length, 1);
    await heard(id, "price_tiny");
    assert.equal((await events(id)).length, 2);
    await heard(id, null);
    await heard(id, "price_tiny");
    assert.equal((await events(id)).length, 3, "planned anew after it was removed");
  });

  await t.test("AC-BIL-020 no email once the change was removed, made or overtaken by a cancellation, or the workspace waits for erasure", async () => {
    const cases = {
      removed: (id) => heard(id, null),
      made: (id) => heard(id, null, { price: "price_small" }),
      canceled: (id) => heard(id, "price_small", { cancelsAt: at }),
      late: (id) => admin.query("update subscriptions set planned_at = now() - interval '1 second' where workspace_id = $1", [id]),
      erased: (id) => admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '7 days', erasure_requested_by = (select id from workspace_memberships where workspace_id = $1) where id = $1", [id]),
    };
    for (const [name, meanwhile] of Object.entries(cases)) {
      const { id, owner } = await company(`${name} Co`);
      await heard(id, "price_small");
      assert.equal((await events(id)).length, 1, name);
      await meanwhile(id);
      await deliver(id);
      assert.deepEqual(await inbox(owner), [], name);
    }
  });

  await t.test("AC-BIL-020 a plan with the same modules or more is shown without a warning", async () => {
    const { id, owner } = await company("Same Co");
    await choose(id, "small");
    await heard(id, "price_whole", { price: "price_small" });
    const { plannedChange } = await billing(id, owner);
    assert.deepEqual([plannedChange.planName, plannedChange.lostModules], ["Whole", []]);
    assert.deepEqual(await events(id), []);
  });

  await t.test("AC-BIL-019 modules without an export are named, and nothing is promised for them", async () => {
    const { id, owner } = await company("Manual Co");
    await heard(id, "price_manual");
    await deliver(id);
    const [message] = await inbox(owner);
    assert.match(message.Text, /does not include: Automation\./);
    assert.match(message.Text, /These parts have no export\./);
    assert.match(exportAdvice(["contacts", "leads", "files"]), /your contacts, companies and leads as files.*The other parts have no export\.$/);
    assert.doesNotMatch(exportAdvice(["leads"]), /other parts/);
  });

  await t.test("a module that nobody has now is neither offered nor lost", async () => {
    const { id, owner } = await company("Hidden Co");
    await heard(id, "price_tiny");
    await admin.query("insert into platform_modules (key, availability, version) values ('leads', 'PLANNED', 1)");
    try {
      const { plan, plannedChange } = await billing(id, owner);
      // Reports, web forms and automation need leads, so they are closed with it.
      for (const key of ["leads", "reports", "lead_capture", "automation"]) {
        assert.ok(![...plan.modules, ...plannedChange.lostModules].some((each) => each.key === key), key);
      }
      const plans = ok(await call("GET", "/api/v1/billing/plans", { as: owner }));
      assert.deepEqual(plans.find(({ code }) => code === "small").modules, [{ key: "contacts", name: "Contacts & Companies" }]);
    } finally {
      await admin.query("delete from platform_modules where key = 'leads'");
    }
  });

  await t.test("AC-BIL-019 the lists can be exported until the change, and not after it", async () => {
    const { id, owner } = await company("Until Co");
    await heard(id, "price_tiny");
    const body = { entity: "LEAD", columns: ["email"], archived: "all" };
    const session = await fetch(`${base}/api/v1/auth/csrf`);
    const { token } = (await session.json()).data;
    // Sent past the client, which reads JSON only.
    const before = await fetch(`${base}/api/v1/workspaces/${id}/exports`, {
      method: "POST",
      headers: { Cookie: `${session.headers.get("set-cookie").split(";")[0]}; ${owner.cookie}`, "Content-Type": "application/json", Origin: origin, "X-CSRF-Token": token },
      body: JSON.stringify(body),
    });
    assert.deepEqual([before.status, before.headers.get("content-type")?.split(";")[0]], [200, "text/csv"]);
    assert.match(await before.text(), /Email/);
    await heard(id, null, { price: "price_tiny" });
    refused(await call("POST", `${W}/exports`, { id, as: owner, body }), "MODULE_NOT_INCLUDED");
    assert.equal((await billing(id, owner)).plannedChange, null);
  });
});
