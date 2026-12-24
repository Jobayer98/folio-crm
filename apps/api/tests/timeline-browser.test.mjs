import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
const timelineRequest = (url) => url.pathname.endsWith("/timeline");

// TC-ENG-008 Browser, for the composed timeline (REQ-ENG-003): converted lead history on a contact and a deal with the
// "From lead" badge and a link to the lead; a company's timeline with its contacts' and deals' activities, badged and
// linked, and a hidden deal's activity absent for a Rep (AC-ENG-011); the "some related history is not shown" notice
// beyond 500 related records (AC-ENG-012); the skeleton before the first answer, the empty state, a failed first load
// with a working retry; and no sideways page scroll from 320 to 1440 px.
test("TC-ENG-008 composed timelines in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_timeline_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const [ownerId, repId, otherRepId] = ws.memberships;
  const make = async (template, body, as = owner, status = 201, headers = {}) => {
    const res = await call("POST", `/api/v1/workspaces/{workspaceId}/${template}`, { path: `/api/v1/workspaces/${ws.id}/${template}`, as, body, headers, contract: false });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const log = (as, target, subject, occurredAt) => make("activities", { type: "CALL", subject, target, occurredAt }, as);

  // A lead with history, converted into a contact, a company and a deal owned by Rae.
  const lead = await make("leads", { firstName: "Priya", lastName: "Shah", companyName: "Shah Interiors", email: `${randomUUID()}@example.test`, ownerMembershipId: repId });
  await make(`leads/${lead.id}/transition`, { expectedVersion: 1, toStatus: "QUALIFIED" }, owner, 200);
  const pipeline = await make("pipelines", { name: "New business", stages: template });
  await log(rep, { type: "lead", id: lead.id }, "First call with Priya", minutes(-180));
  await make(
    `leads/${lead.id}/convert`,
    {
      contact: { mode: "create", fields: { firstName: "Priya", lastName: "Shah", email: lead.email } },
      company: { mode: "create", fields: { name: "Shah Interiors" } },
      deal: { title: "Showroom fit-out", amount: "12500", pipelineId: pipeline.id, stageId: pipeline.stages[0].id },
    },
    owner,
    200,
    { "Idempotency-Key": randomUUID() },
  );
  const { rows: [produced] } = await admin.query("select converted_contact_id c, converted_company_id f, converted_deal_id d from leads where id = $1", [lead.id]);
  await log(rep, { type: "contact", id: produced.c }, "Sent the quote", minutes(-60));
  await log(rep, { type: "deal", id: produced.d }, "Agreed the scope", minutes(-30));
  await log(rep, { type: "company", id: produced.f }, "Visited the showroom", minutes(-90));
  // Otto's deal at the same company: Rae must not see its activity.
  const hiddenDeal = await make("deals", { title: "Second site", amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, companyId: produced.f, ownerMembershipId: otherRepId });
  await log(otherRep, { type: "deal", id: hiddenDeal.id }, "Otto's private call", minutes(-10));
  // A company of the Owner's with 501 related contacts, so its timeline says some history is not shown.
  const crowded = await make("companies", { name: "Crowded Corp", ownerMembershipId: ownerId });
  const { rows: bulk } = await admin.query(
    `insert into contacts (workspace_id, last_name, email, company_id, owner_membership_id, created_at)
     select $1::uuid, 'Bulk ' || g, $4::text || '-' || g || '@example.test', $2::uuid, $3::uuid, now() - g * interval '1 second'
     from generate_series(1, 501) g returning id`,
    [ws.id, crowded.id, ownerId, randomUUID()],
  );
  await admin.query(
    `insert into activities (workspace_id, type, subject, occurred_at, contact_id, author_membership_id)
     select $1::uuid, 'NOTE', 'Bulk note', now() - interval '1 hour', c, $3::uuid from unnest($2::uuid[]) c`,
    [ws.id, bulk.map((r) => r.id), ownerId],
  );
  const empty = await make("companies", { name: "Quiet Ltd", ownerMembershipId: repId });

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      if (shot && (width === 320 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const itemsOf = (section) => section.getByRole("list", { name: "Activities, newest first" }).getByRole("listitem");

  const page = await open(rep);

  // The contact: its own call and the converted lead's, newest first, the lead's badged "From lead" with a link.
  await page.goto(`${web.origin}/w/${ws.id}/contacts/${produced.c}`);
  let section = page.getByRole("region", { name: "Activity" });
  await section.getByText("First call with Priya", { exact: true }).waitFor();
  let items = itemsOf(section);
  assert.equal(await items.count(), 2);
  assert.match(await items.nth(0).textContent(), /Sent the quote/);
  assert.doesNotMatch(await items.nth(0).textContent(), /From lead/, "the contact's own call has no badge");
  const fromLead = items.nth(1);
  await fromLead.getByText("From lead", { exact: true }).waitFor();
  const leadLink = fromLead.getByRole("link", { name: "Open lead for First call with Priya" });
  assert.equal(await leadLink.getAttribute("href"), `/w/${ws.id}/leads/${lead.id}`);
  assert.equal(await section.getByRole("note").count(), 0, "no notice under the bound");
  await noOverflow(page, "contact timeline", "timeline-contact");

  // The deal: its own activity and the lead it came from.
  await page.goto(`${web.origin}/w/${ws.id}/deals/${produced.d}`);
  section = page.getByRole("region", { name: "Activity" });
  await section.getByText("First call with Priya", { exact: true }).waitFor();
  items = itemsOf(section);
  assert.equal(await items.count(), 2);
  assert.match(await items.nth(0).textContent(), /Agreed the scope/);
  await items.nth(1).getByText("From lead", { exact: true }).waitFor();

  // The company: its own, its contact's and its deal's, each badged and linked; Otto's deal is absent; no lead history.
  await page.goto(`${web.origin}/w/${ws.id}/companies/${produced.f}`);
  section = page.getByRole("region", { name: "Activity" });
  await section.getByText("Visited the showroom", { exact: true }).waitFor();
  items = itemsOf(section);
  assert.deepEqual(
    (await items.allTextContents()).map((text) => text.match(/Agreed the scope|Sent the quote|Visited the showroom|First call with Priya|Otto's private call/)?.[0]),
    ["Agreed the scope", "Sent the quote", "Visited the showroom"],
  );
  await items.nth(0).getByText("Deal", { exact: true }).waitFor();
  assert.equal(await items.nth(0).getByRole("link", { name: "Open deal for Agreed the scope" }).getAttribute("href"), `/w/${ws.id}/deals/${produced.d}`);
  await items.nth(1).getByText("Contact", { exact: true }).waitFor();
  assert.equal(await items.nth(1).getByRole("link", { name: "Open contact for Sent the quote" }).getAttribute("href"), `/w/${ws.id}/contacts/${produced.c}`);
  assert.equal(await items.nth(2).getByRole("link").count(), 0, "the company's own activity links nowhere");
  assert.equal(await page.getByText("Otto's private call", { exact: true }).count(), 0);
  await noOverflow(page, "company timeline", "timeline-company");

  // The link opens the related record.
  await items.nth(1).getByRole("link", { name: "Open contact for Sent the quote" }).click();
  await page.waitForURL(`**/contacts/${produced.c}`);
  await page.getByRole("region", { name: "Activity" }).getByText("Sent the quote", { exact: true }).waitFor();

  // Empty state on a company with no activity and no related records.
  await page.goto(`${web.origin}/w/${ws.id}/companies/${empty.id}`);
  await page.getByRole("region", { name: "Activity" }).getByText("No activity yet. Log the first call or note.").waitFor();

  // Skeleton before the first answer, then a failed first load with a retry that recovers.
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(timelineRequest, async (route) => {
    await held;
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Unavailable.", requestId: "req-timeline-0001" } }) });
  });
  await page.goto(`${web.origin}/w/${ws.id}/companies/${produced.f}`);
  section = page.getByRole("region", { name: "Activity" });
  await section.getByRole("status").getByText("Loading activities").waitFor();
  assert.equal(await section.getByText("No activity yet.").count(), 0, "never the empty state before the first answer");
  release();
  await section.getByRole("alert").getByText("The service is temporarily unavailable. Try again in a moment.").waitFor();
  await section.getByText("Reference: req-timeline-0001").waitFor();
  await page.unroute(timelineRequest);
  await section.getByRole("button", { name: "Try again" }).click();
  await section.getByText("Visited the showroom", { exact: true }).waitFor();
  assert.equal(await section.getByRole("alert").count(), 0);

  // The Owner's crowded company: the notice that some related history is not shown.
  const ownerPage = await open(owner);
  await ownerPage.goto(`${web.origin}/w/${ws.id}/companies/${crowded.id}`);
  const crowdedSection = ownerPage.getByRole("region", { name: "Activity" });
  const notice = crowdedSection.getByRole("note");
  await notice.getByText("Some related history is not shown.", { exact: false }).waitFor();
  assert.match(await notice.textContent(), /up to 500 related records/);
  assert.equal(await itemsOf(crowdedSection).count(), 25, "first page of 25");
  await itemsOf(crowdedSection).nth(0).getByText("Contact", { exact: true }).waitFor();
  await noOverflow(ownerPage, "crowded company timeline", "timeline-notice");

  assert.deepEqual(errors, [], "no page errors");
});
