import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { Subscriptions } from "../dist/billing/subscriptions.js";
import { Database } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

export const W = "/api/v1/workspaces/{workspaceId}";
export const DAY = 86_400_000;
export const seedPlans = fileURLToPath(new URL("../../../packages/database/dist/seed-plans.js", import.meta.url));

export const ok = (res, status = 200) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body?.data;
};
export const refused = (res, code, details) => {
  assert.deepEqual([res.status, res.body?.error?.code], [402, code], JSON.stringify(res.body));
  if (details) assert.deepEqual(res.body.error.details, details);
};

/** The API with billing switched on, the sample plans and a fake mailbox. `beforePlans` runs while there are no plans. */
export async function startBilling(t, database, { beforePlans, mail = false } = {}) {
  const stack = await startStack(t, database, { mail });
  const { admin } = stack;
  process.env.BILLING_ENABLED = "true";
  t.after(() => delete process.env.BILLING_ENABLED);
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  process.env.FAKEMAIL_WEBHOOK_SECRET = FAKEMAIL_SECRET;
  await beforePlans?.();
  await stack.exec(process.execPath, [seedPlans]);
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  stack.cleanup.push(() => app.close());
  const base = await app.getUrl();
  const http = await client(base);
  const subscriptions = app.get(Subscriptions);
  const inside = (workspaceId, work) => app.get(Database).run({ workspaceId }, work);
  const of = async (id) =>
    (await admin.query("select *, (extract(epoch from trial_ends_at - now()) / 86400)::float as trial_days, (extract(epoch from grace_ends_at - now()) / 86400)::float as grace_days from subscriptions where workspace_id = $1", [id])).rows[0];
  const change = (id, event) => inside(id, (tx) => subscriptions.change(tx, id, event));
  return {
    ...stack,
    app,
    base,
    fake,
    subscriptions,
    inside,
    of,
    change,
    pay: (id) => change(id, { type: "PAID", periodEndsAt: new Date(Date.now() + 30 * DAY) }),
    choose: (id, planCode, seats) => inside(id, (tx) => subscriptions.choose(tx, id, seats ? { planCode, seats } : { planCode })),
    /** Read-only from now on, as after a trial that nobody paid. */
    async lock(id) {
      await inside(id, (tx) => subscriptions.startTrial(tx, id));
      await admin.query("update subscriptions set state = 'TRIALING', trial_ends_at = now() - interval '1 second' where workspace_id = $1", [id]);
      await subscriptions.closeOverdue();
      assert.equal((await of(id)).state, "LOCKED");
    },
    /** One request; path parameters it is not given are random IDs. */
    async call(method, template, { id, ids = {}, key, ...rest }) {
      await stack.redisCommand("FLUSHALL");
      const path = template.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent({ workspaceId: id, ...ids }[name] ?? randomUUID()));
      return http(method, template, { path, headers: key ? { "Idempotency-Key": randomUUID() } : {}, ...rest });
    },
    audits: async (id) => (await admin.query("select action, changes from audit_logs where workspace_id = $1 and action like 'billing.%' order by occurred_at, id", [id])).rows,
  };
}
