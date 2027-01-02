import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readBillingSettings, readStripeSettings } from "@folio/config/env";
import { readPlanFile } from "@folio/database/billing-plans";
import { changesTo, meterPeriod, nextState } from "../dist/billing/states.js";

const file = () => JSON.parse(readFileSync(new URL("../../../packages/database/billing-plans.sample.json", import.meta.url), "utf8"));

// TC-BIL-001: the state machine, the month a use counts in, the plan file and the settings.
test("TC-BIL-001 every state takes exactly the changes of BR-BIL-003", () => {
  const expected = {
    TRIALING: { PAID: "ACTIVE", PAUSED: "PAUSED", ENDED: "LOCKED", TIME_OVER: "LOCKED" },
    ACTIVE: { PAYMENT_FAILED: "PAST_DUE", CANCELED: "CANCELING", PAUSED: "PAUSED", ENDED: "LOCKED" },
    PAST_DUE: { PAID: "ACTIVE", PAUSED: "PAUSED", ENDED: "LOCKED", TIME_OVER: "LOCKED" },
    CANCELING: { CANCELLATION_UNDONE: "ACTIVE", PAUSED: "PAUSED", ENDED: "LOCKED", TIME_OVER: "LOCKED" },
    PAUSED: { PAID: "ACTIVE", PAYMENT_FAILED: "PAST_DUE", ENDED: "LOCKED" },
    LOCKED: { PAID: "ACTIVE", PAUSED: "PAUSED" },
  };
  for (const [state, changes] of Object.entries(expected)) {
    for (const change of ["PAID", "PAYMENT_FAILED", "CANCELED", "CANCELLATION_UNDONE", "PAUSED", "ENDED", "TIME_OVER"]) assert.equal(nextState(state, change), changes[change] ?? null, `${state} ${change}`);
  }
});

test("TC-BIL-001 a use counts in its calendar month in UTC", () => {
  assert.equal(meterPeriod(new Date("2026-01-31T23:59:59.999Z")), "2026-01");
  assert.equal(meterPeriod(new Date("2026-02-01T00:00:00.000Z")), "2026-02");
  assert.equal(meterPeriod(new Date("2027-01-01T01:00:00+02:00")), "2026-12", "still December in UTC");
});

test("AC-BIL-002 a plan file holds known entitlements only, and one default", () => {
  const plans = readPlanFile(file());
  assert.deepEqual(plans.map((plan) => [plan.code, plan.sample, plan.isDefault, plan.entitlements.seats]), [["starter", true, false, 3], ["growth", true, true, 10], ["business", true, false, 50]]);
  assert.deepEqual(plans.map((plan) => [plan.priceMinor, plan.currency, plan.interval]), [[0, "USD", "MONTH"], [1500, "USD", "MONTH"], [2900, "USD", "MONTH"]]);
  const refused = (change, message) => {
    const copy = file();
    change(copy);
    assert.throws(() => readPlanFile(copy), message);
  };
  refused((f) => { f.plans[0].entitlements.seat = 3; }, /unknown key: seat\b/);
  refused((f) => { f.plans[0].entitlements.contacts = 100; }, /unknown key: contacts/);
  refused((f) => { f.plans[0].price = 1; }, /unknown key: price/);
  refused((f) => { f.note = "x"; }, /unknown key: note/);
  for (const bad of [-1, 1.5, "5", null, Number.MAX_SAFE_INTEGER + 1]) refused((f) => { f.plans[0].entitlements.api_keys = bad; }, /"api_keys" must be a whole number/);
  refused((f) => { delete f.plans[0].entitlements.seats; }, /"seats" must be/);
  refused((f) => { f.plans[0].entitlements.seats = 0; }, /"seats" must be/);
  refused((f) => { f.plans[0].entitlements.automation_history_days = 29; }, /30 to 3650/);
  refused((f) => { f.plans[1].code = "starter"; }, /same code/);
  refused((f) => { f.plans[0].default = true; }, /Exactly one/);
  refused((f) => { delete f.plans[1].default; }, /Exactly one/);
  refused((f) => { f.plans = []; }, /Exactly one/);
  refused((f) => { f.plans[0].code = "Not a code"; }, /"code"/);
  refused((f) => { f.plans[0].interval = "WEEK"; }, /MONTH or YEAR/);
  refused((f) => { f.plans[0].currency = "usd"; }, /three-letter/);
  refused((f) => { f.plans[0].priceMinor = 9.99; }, /minor units/);
  refused((f) => { delete f.sample; }, /"sample"/);
  for (const bad of ["", "prod_1", "price_", "price_a-b", 5]) refused((f) => { f.plans[0].providerPriceId = bad; }, /"providerPriceId"/);
  refused((f) => { f.plans[0].providerPriceId = f.plans[1].providerPriceId = "price_same"; }, /same "providerPriceId"/);
  const priced = file();
  priced.plans[0].providerPriceId = "price_1AbC";
  assert.deepEqual(readPlanFile(priced).map((plan) => plan.providerPriceId), ["price_1AbC", null, null]);
  for (const nothing of [null, [], "x", { sample: true }]) assert.throws(() => readPlanFile(nothing), /plan file needs/);
});

test("billing is off unless it is switched on, with bounded lengths", () => {
  assert.deepEqual(readBillingSettings({}), { enabled: false, trialDays: 14, graceDays: 14 });
  assert.deepEqual(readBillingSettings({ BILLING_ENABLED: "true", BILLING_TRIAL_DAYS: "1", BILLING_GRACE_DAYS: "365" }), { enabled: true, trialDays: 1, graceDays: 365 });
  for (const [key, value] of [["BILLING_ENABLED", "yes"], ["BILLING_ENABLED", ""], ["BILLING_TRIAL_DAYS", "0"], ["BILLING_TRIAL_DAYS", "366"], ["BILLING_GRACE_DAYS", "1.5"]]) {
    assert.throws(() => readBillingSettings({ [key]: value }), new RegExp(key), `${key}=${value}`);
  }
});

test("AC-BIL-006 whatever the state, the changes end in what the provider says", () => {
  const [periodEndsAt, cancelsAt, endedAt] = [new Date(3e12), new Date(2.9e12), new Date(1e12)];
  const standings = {
    paid: { standing: "PAID", periodEndsAt, cancelsAt: null },
    ending: { standing: "PAID", periodEndsAt, cancelsAt },
    unpaid: { standing: "UNPAID", periodEndsAt, cancelsAt: null },
    paused: { standing: "PAUSED" },
    ended: { standing: "ENDED", endedAt },
  };
  // A trial nobody paid and a lock stay as they are when a subscription ended or was not paid.
  const expected = {
    TRIALING: { paid: "ACTIVE", ending: "CANCELING", unpaid: "PAST_DUE", paused: "PAUSED", ended: "TRIALING" },
    ACTIVE: { paid: "ACTIVE", ending: "CANCELING", unpaid: "PAST_DUE", paused: "PAUSED", ended: "LOCKED" },
    PAST_DUE: { paid: "ACTIVE", ending: "CANCELING", unpaid: "PAST_DUE", paused: "PAUSED", ended: "PAST_DUE" },
    CANCELING: { paid: "ACTIVE", ending: "CANCELING", unpaid: "PAST_DUE", paused: "PAUSED", ended: "LOCKED" },
    PAUSED: { paid: "ACTIVE", ending: "CANCELING", unpaid: "PAST_DUE", paused: "PAUSED", ended: "LOCKED" },
    LOCKED: { paid: "ACTIVE", ending: "CANCELING", unpaid: "LOCKED", paused: "PAUSED", ended: "LOCKED" },
  };
  for (const [state, results] of Object.entries(expected)) {
    for (const [name, result] of Object.entries(results)) {
      const settle = (from) => changesTo(from, standings[name]).reduce((at, change) => nextState(at, change.type) ?? at, from);
      assert.equal(settle(state), result, `${state} ${name}`);
      assert.equal(settle(result), result, `${state} ${name}, asked twice`);
    }
  }
});

test("Stripe's keys come together, and a live one only in production", () => {
  const good = { STRIPE_SECRET_KEY: "sk_test_12345678", STRIPE_WEBHOOK_SECRET: "whsec_12345678" };
  assert.equal(readStripeSettings({}), null);
  assert.equal(readStripeSettings({ STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "", STRIPE_PORTAL_CONFIGURATION: "" }), null, "as the release stack passes them");
  assert.deepEqual(readStripeSettings(good), { secretKey: "sk_test_12345678", webhookSecret: "whsec_12345678", portalConfiguration: null, live: false });
  assert.equal(readStripeSettings({ ...good, STRIPE_SECRET_KEY: "rk_live_12345678", NODE_ENV: "production" }).live, true);
  for (const [change, message] of [
    [{ STRIPE_SECRET_KEY: "" }, /STRIPE_SECRET_KEY/],
    [{ STRIPE_SECRET_KEY: "pk_test_12345678" }, /STRIPE_SECRET_KEY/],
    [{ STRIPE_WEBHOOK_SECRET: "" }, /STRIPE_WEBHOOK_SECRET/],
    [{ STRIPE_PORTAL_CONFIGURATION: "x" }, /STRIPE_PORTAL_CONFIGURATION/],
    [{ STRIPE_SECRET_KEY: "sk_live_12345678" }, /live key/],
    [{ STRIPE_SECRET_KEY: "sk_live_12345678", NODE_ENV: "test" }, /live key/],
  ]) {
    assert.throws(() => readStripeSettings({ ...good, ...change }), (error) => message.test(error.message) && !/12345678/.test(error.message));
  }
});
