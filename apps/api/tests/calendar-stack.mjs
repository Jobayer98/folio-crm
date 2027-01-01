import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { FormTokens } from "../dist/acquisition/form-tokens.js";
import { createApp } from "../dist/app.js";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";

export const W = "/api/v1/workspaces/{workspaceId}";
export const PAGE = "/public/booking-pages/{workspaceSlug}/{pageSlug}";
export const LINK = "/public/bookings/{token}";
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Waits until `check` returns something true, and returns it. */
export async function until(what, check, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(50);
  }
}

// Read once, so a run over midnight goes on with the day it began on.
const today = Math.floor(Date.now() / DAY) * DAY;
/** An instant of the day that is `days` after today, in UTC. Two days or more ahead is always in the future. */
export const at = (days, hour, minute = 0) => new Date(today + days * DAY + hour * HOUR + minute * MINUTE);
/** Every day from 8:00 to 18:00 UTC. */
export const everyDay = { timeZone: "UTC", hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 18 * 60 })) };
export const intro = { name: "Intro call", durationMinutes: 30, horizonDays: 30 };

/** What a request to Calendar needs, on a stack and an app that run already. */
export async function calendarOn({ stack, app, base, http }) {
  const { admin } = stack;
  const call = http ?? (await client(base));
  const send = (method, template, { ids = {}, query = "", ...rest } = {}) =>
    call(method, template, { path: template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(ids[key])) + query, ...rest });
  const ok = (answer, status = 200) => {
    assert.equal(answer.status, status, JSON.stringify(answer.body));
    return answer.body?.data;
  };
  const refused = (answer, status, code) => assert.deepEqual([answer.status, answer.body?.error?.code], [status, code], JSON.stringify(answer.body));
  const rows = async (query, params = []) => (await admin.query(query, params)).rows;
  const one = async (query, params) => (await rows(query, params))[0];

  const setHours = async (workspaceId, as, hours = everyDay) => ok(await send("PUT", `${W}/members/me/availability`, { ids: { workspaceId }, as, body: hours }));
  /** Saves a page as `as` and returns it with the two parts of its address. */
  const savePage = async (workspaceId, as, body) => {
    const page = ok(await send("PUT", `${W}/booking-pages`, { ids: { workspaceId }, as, body: { active: true, meetingTypes: [intro], ...body } }));
    const [workspaceSlug, pageSlug] = new URL(page.url).pathname.split("/").slice(-2);
    return { ...page, ids: { workspaceSlug, pageSlug }, types: page.meetingTypes };
  };
  const team = async (workspaceId, name, members) => {
    const { id } = await one("insert into teams (workspace_id, name) values ($1, $2) returning id", [workspaceId, name]);
    for (const [membershipId, leads = false] of members) await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [workspaceId, id, membershipId, leads]);
    return id;
  };
  /** The signed token of a form that was opened ten seconds ago, as a person's would be. */
  const token = (page, age = 10_000) => app.get(FormTokens).issue(page.id, page.version, Date.now() - age);
  let visitors = 0;
  const form = (page, startsAt, change = {}) => {
    visitors += 1;
    return { token: token(page), typeId: page.types[0].id, startsAt: startsAt.toISOString(), timeZone: "Europe/Paris", firstName: "Vera", lastName: `Visitor ${visitors}`, email: `vera.${visitors}@visitors.test`, ...change };
  };
  const book = (page, body, options = {}) => send("POST", `${PAGE}/bookings`, { ids: page.ids, body, ...options });
  const slots = async (page, from, typeId = page.types[0].id) => ok(await send("GET", `${PAGE}/slots`, { ids: page.ids, query: `?${new URLSearchParams({ type: typeId, ...(from ? { from: from.toISOString() } : {}) })}` })).slots;
  const meetingsOf = (workspaceId) => rows("select * from meetings where workspace_id = $1 order by created_at, id", [workspaceId]);

  /**
   * Holds the members' locks until every request waits behind them, then lets go: what each of them checked before is
   * then out of date for all but the first.
   */
  const together = async (hosts, requests) => {
    const holder = await stack.adminSession();
    for (const id of hosts) await holder.query("select pg_advisory_lock(hashtextextended($1, 0))", [`calendar:booking:${id}`]);
    const running = requests.map((request) => request());
    try {
      await until("every request waits for a lock", async () => Number((await one("select count(*) from pg_locks where locktype = 'advisory' and not granted")).count) >= requests.length);
    } finally {
      await holder.query("select pg_advisory_unlock_all()");
    }
    return Promise.all(running);
  };
  /** Forgets how often anybody asked, and leaves the queues of a running worker alone. */
  const clearLimits = () =>
    stack.redisCommand("EVAL", "for _, pattern in ipairs(ARGV) do for _, key in ipairs(redis.call('keys', pattern)) do redis.call('del', key) end end return 1", "0", "public:*", "calendar:booking:*", "calendar:customer-mail:*", "integrations:oauth:*", "tenancy:*");
  return { ...stack, app, base, send, ok, refused, rows, one, setHours, savePage, team, token, form, book, slots, meetingsOf, together, clearLimits };
}

/** A database, Redis and the API, with what the tests of Calendar share. `root` is a module that adds a provider. */
export async function startCalendar(t, database, { mail = false, root } = {}) {
  Object.assign(process.env, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1", WORKER_HEALTH_PORT: "0" });
  const stack = await startStack(t, database, { mail });
  const app = await (root ? createApp(root) : createApp());
  await app.listen(await freePort(), "127.0.0.1");
  stack.cleanup.push(() => app.close());
  return calendarOn({ stack, app, base: await app.getUrl() });
}

const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A whole or half hour as an email writes it for a meeting that was planned in UTC. */
export const written = (time) =>
  `${days[time.getUTCDay()]} ${time.getUTCDate()} ${months[time.getUTCMonth()]} ${time.getUTCFullYear()}, ${time.getUTCHours() % 12 || 12}:${String(time.getUTCMinutes()).padStart(2, "0")} ${time.getUTCHours() < 12 ? "AM" : "PM"} UTC`;
/** An instant as a calendar file writes it. */
export const stamp = (time) => `${time.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

/** What an address received from Folio, oldest first, each with its calendar file as lines. Waits for `wanted` emails. */
export async function letters(mail, to, wanted) {
  const found = await until(`${wanted} emails to ${to}`, async () => {
    const all = await mail.messages(to);
    return all.length >= wanted && all;
  });
  const catcher = `http://127.0.0.1:${process.env.MAILPIT_PORT}/api/v1/message`;
  const read = async (letter) => {
    const [file] = letter.Attachments;
    const content = file ? await (await fetch(`${catcher}/${letter.ID}/part/${file.PartID}`)).text() : "";
    return { subject: letter.Subject, text: letter.Text.replaceAll("\r\n", "\n"), html: letter.HTML, file: file && { name: file.FileName, type: file.ContentType }, ics: content.replaceAll("\r\n ", "").split("\r\n"), token: /\/book\/manage\/([A-Za-z0-9_-]{43})/.exec(letter.Text)?.[1] };
  };
  return Promise.all(found.reverse().map(read));
}
