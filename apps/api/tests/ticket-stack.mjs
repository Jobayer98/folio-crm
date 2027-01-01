import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../dist/app.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { Sending } from "../dist/communication/sending.js";
import { EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
export const T = {
  tickets: `${W}/tickets`,
  ticket: `${W}/tickets/{ticketId}`,
  fromConversation: `${W}/conversations/{conversationId}/ticket`,
  inboxTickets: `${W}/inboxes/{inboxId}/tickets`,
  settings: `${W}/support/settings`,
  targets: `${W}/support/settings/targets`,
  hours: `${W}/support/settings/business-hours`,
  report: `${W}/reports/support`,
};

/**
 * Time as the application's database role reads it, which a test sets. Names are looked up in `clock` before PostgreSQL's
 * own functions, so every `now()` of the application answers the time set; row policies and the fixtures keep the real
 * one, so the times set lie in the past. Call before the application opens its first connection.
 */
async function settableClock(admin) {
  await admin.query(`
    create schema clock;
    create table clock.time (at timestamptz);
    create function clock.now() returns timestamptz language sql stable as 'select coalesce((select at from clock.time), pg_catalog.now())';
    create function clock.statement_timestamp() returns timestamptz language sql stable as 'select coalesce((select at from clock.time), pg_catalog.statement_timestamp())';
    grant usage on schema clock to folio_app;
    grant select on clock.time to folio_app;
    alter table tickets alter column created_at set default clock.now()`);
  return async (moment) => {
    await admin.query("delete from clock.time");
    if (moment) await admin.query("insert into clock.time values ($1)", [moment]);
  };
}

/**
 * The application on a database of its own, with the people of one support workspace ("Lantern Bay") and a second
 * workspace. North has Mina, who manages it, and Rae; South has Max, who manages it, and Otto; Sol is in no team.
 */
export async function startTickets(t, database, { clock = false } = {}) {
  const stack = await startStack(t, database);
  const { admin, user, workspace, cleanup } = stack;
  const setClock = clock ? await settableClock(admin) : undefined;
  if (clock) {
    // A role sets this for itself; the migration role may not change another one.
    await stack.appRole.query(`alter role folio_app in database ${database} set search_path = clock, pg_catalog, public`);
  }
  Object.assign(process.env, {
    SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`,
    SECRET_KEY_CURRENT: "1",
    FAKEMAIL_APP_ID: "fake-app",
    FAKEMAIL_WEBHOOK_SECRET: FAKEMAIL_SECRET,
  });
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);

  const people = {};
  for (const name of ["Olive", "Ada", "Mina", "Max", "Rae", "Otto", "Sol", "Gus", "Otis"]) people[name] = await user(name);
  const roles = { Olive: "OWNER", Ada: "ADMIN", Mina: "MANAGER", Max: "MANAGER", Rae: "REP", Otto: "REP", Sol: "REP", Gus: "REP" };
  const ws = await workspace(
    "Lantern Bay",
    Object.entries(roles).map(([name, role]) => ({ user: people[name], role, ...(name === "Gus" ? { status: "DEACTIVATED" } : {}) })),
  );
  const members = Object.fromEntries(Object.keys(roles).map((name, index) => [name, ws.memberships[index]]));
  const other = await workspace("Elsewhere", [{ user: people.Otis, role: "OWNER" }]);
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const team = async (name, entries, workspaceId = ws.id) => {
    const { id } = await one("insert into teams (workspace_id, name) values ($1, $2) returning id", [workspaceId, name]);
    for (const [membershipId, leads] of entries) await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [workspaceId, id, membershipId, leads]);
    return id;
  };
  const north = await team("North", [[members.Mina, true], [members.Rae, false]]);
  const south = await team("South", [[members.Max, true], [members.Otto, false]]);
  /** A contact that `owner` has; the address is the name's. */
  const contact = async (name, owner, { workspaceId = ws.id, companyId = null } = {}) =>
    (
      await one("insert into contacts (workspace_id, last_name, email, owner_membership_id, company_id) values ($1, $2, $3, $4, $5) returning id", [
        workspaceId, name, `${name.toLowerCase().replaceAll(" ", ".")}@client.test`, owner, companyId,
      ])
    ).id;

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template);
  // A browser test moves the web origin to the web app it starts, and unsafe requests must name it.
  const ask = (as, method, template, { values, body, query = "", headers, contract } = {}) =>
    call(method, template, { path: `${path(template, values)}${query}`, as, ...(body === undefined ? {} : { body }), headers: { Origin: process.env.WEB_ORIGIN, ...headers }, ...(contract === undefined ? {} : { contract }) });
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

  const create = async (as, body) => ok(await ask(as, "POST", T.tickets, { body }), 201);
  const read = async (as, ticketId) => ok(await ask(as, "GET", T.ticket, { values: { ticketId } }));
  /** Changes a ticket from the version it has now. */
  const change = async (as, ticketId, body) => ask(as, "PATCH", T.ticket, { values: { ticketId }, body: { expectedVersion: (await row(ticketId)).version, ...body } });
  const row = (ticketId) => one("select * from tickets where id = $1", [ticketId]);
  const list = async (as, query = "") => {
    const res = await ask(as, "GET", T.tickets, { query });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };

  const consumer = app.get(EventConsumer);
  /** Runs what the worker would for the events of `type` that `handler` has not seen. */
  const consume = async (type, handler) => {
    const { rows } = await admin.query(
      "select id, workspace_id from outbox_events o where type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by occurred_at, id",
      [type, handler],
    );
    for (const event of rows) await consumer.consume({ eventId: event.id, handler, workspaceId: event.workspace_id });
    return rows.length;
  };
  /** Waits until as many requests as that wait for a lock of this database. */
  const waiting = async (wanted) => {
    const limit = Date.now() + 4000;
    for (;;) {
      const { count } = await one("select count(distinct pid)::int as count from pg_locks where not granted");
      if (count >= wanted) return;
      assert.ok(Date.now() < limit, `${count} of ${wanted} wait`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  return { ...stack, app, base, call, fake, people, members, ws, other, teams: { north, south }, one, team, contact, path, ask, ok, refused, create, read, change, row, list, consumer, consume, waiting, setClock };
}

/** Everything a mailbox needs: connects one, feeds an inbox from it, and brings mail in and out as the worker does. */
export function mailOf({ app, base, admin, fake, people, members, ws, ask, ok, one, consume }) {
  const sync = app.get(MailboxSync);
  const sending = app.get(Sending);
  const A = `${W}/channel-accounts`;
  const I = `${W}/inboxes`;
  const connect = async (code) => {
    const started = ok(await ask(people.Olive, "POST", `${A}/connect`, { body: { provider: "fakemail", kind: "SHARED" } }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code })}`, { redirect: "manual", headers: { Cookie: people.Olive.cookie } });
    return ok(await ask(people.Olive, "GET", A)).find((entry) => entry.address === `${code}@lanternbay.test`);
  };
  /** An inbox fed by `account`, with the named members. */
  const inbox = async (name, account, names, strategy) => {
    const made = ok(await ask(people.Olive, "POST", I, { body: { name, ...(strategy ? { assignmentStrategy: strategy } : {}) } }), 201);
    const values = { inboxId: made.id };
    const fed = ok(await ask(people.Olive, "PUT", `${I}/{inboxId}/channels`, { values, body: { expectedVersion: made.version, channelAccountIds: [account.id] } }));
    ok(await ask(people.Olive, "PUT", `${I}/{inboxId}/members`, { values, body: { expectedVersion: fed.version, membershipIds: names.map((each) => members[each]) } }));
    return made.id;
  };
  const letter = (account, from, fields = {}) => fake.mail({ from: { address: from }, to: [{ address: account.address }], sentAt: new Date().toISOString(), ...fields });
  const fetchMail = async (account, ...mails) => {
    fake.box(account.address).push(...mails);
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
  };
  const receive = async (account, ...mails) => {
    await fetchMail(account, ...mails);
    await consume("platform.inbound-received", "platform.inbound-process");
  };
  const conversationOf = async (mail) => (await one("select conversation_id as id from messages where external_message_id = $1", [mail.externalId]))?.id;
  /** A member's answer from Folio, sent as the worker sends it. */
  const answer = async (as, account, conversationId, to) => {
    const { message } = ok(
      await ask(as, "POST", `${W}/conversations/{conversationId}/messages`, {
        values: { conversationId },
        body: { fromAccountId: account.id, to: [to], body: "We are looking into it." },
        headers: { "Idempotency-Key": randomUUID() },
      }),
      202,
    );
    await sending.send({ workspaceId: ws.id, messageId: message.id });
    return message;
  };
  /** The tickets of a conversation, oldest first. */
  const ticketsOf = async (conversationId) => (await admin.query("select * from tickets where conversation_id = $1 order by number", [conversationId])).rows;
  const events = async (ticketId) => (await admin.query(`select type, "from", "to", actor_kind from ticket_events where ticket_id = $1 order by position`, [ticketId])).rows.map((event) => [event.type, event.from, event.to, event.actor_kind]);
  return { sync, connect, inbox, letter, fetchMail, receive, conversationOf, answer, ticketsOf, events };
}
