import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { origin, startStack } from "./stack.mjs";

const loader = fileURLToPath(new URL("../../../infrastructure/release/demo-data.mjs", import.meta.url));

// The demo company as `docker compose run --rm demo` loads it, and what a second run adds to one loaded before
// meetings and tickets existed.
test("the demo loader fills a workspace, and later adds only what is missing", async (t) => {
  const { admin, user, count, exec, cleanup } = await startStack(t, "folio_demo_data_test");
  const sam = await user("Sam Lee");
  const password = "correct horse battery";
  await admin.query("update users set password_hash = $1 where id = $2", [await hashPassword(password), sam.id]);
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  cleanup.push(() => app.close());
  const env = { ...process.env, API_URL: await app.getUrl(), WEB_ORIGIN: origin, DEMO_EMAIL: sam.email, DEMO_PASSWORD: password, MAILPIT_URL: "-" };
  const load = () => exec(process.execPath, [loader], { env }).then(({ stdout }) => stdout);
  const totals = async () => {
    const found = {};
    for (const table of ["workspaces", "companies", "deals", "tasks", "meetings", "tickets", "segments", "channel_consents", "channel_consent_events"]) found[table] = await count(`select count(*) from ${table}`);
    return found;
  };

  let first;
  await t.test("everything in one go", async () => {
    await load();
    first = await totals();
    assert.ok(first.companies > 5 && first.deals > 10 && first.tasks > 10, JSON.stringify(first));
    assert.deepEqual([first.meetings, first.tickets, first.segments, first.channel_consents, first.channel_consent_events], [10, 8, 3, 10, 12]);
    assert.equal(await count("select count(*) from meetings where status = 'SCHEDULED' and ends_at < now() - interval '1 day'"), 0, "past meetings have an outcome");
    assert.equal(await count("select count(*) from meetings where extract(isodow from starts_at at time zone time_zone) > 5"), 0, "none at a weekend");
    assert.equal(await count("select count(distinct status) from tickets"), 5, "a ticket in every state");
    assert.ok((await count("select count(*) from tickets where first_response_due_at > now()")) > 0, "time left is shown");
  });

  await t.test("a second run changes nothing", async () => {
    assert.match(await load(), /already exists[\s\S]*Meetings are there already[\s\S]*Tickets are there already[\s\S]*Segments are there already[\s\S]*Consents are there already/);
    assert.deepEqual(await totals(), first);
  });

  await t.test("a demo from before these parts gets them", async () => {
    for (const table of ["meeting_attendees", "meetings", "ticket_events", "tickets", "segments", "channel_consent_events", "channel_consents"]) await admin.query(`delete from ${table}`);
    assert.match(await load(), /10 meetings[\s\S]*8 tickets[\s\S]*3 segments[\s\S]*10 consents/);
    assert.deepEqual(await totals(), first);
  });
});
