import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";
import { ticketPages } from "./ticket-pages.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const CONSENT = "**/api/v1/workspaces/*/*/*/consent";
const longName = "Wilhelmina Featherstonehaugh-Cholmondeley van der Westhuizen";
const widths = [1440, 390];
const kinds = ["contacts", "leads"];

// TC-COM-013, the consent part: the panel on a contact and on a lead, worked by keyboard alone at 390 and 1440 px, with
// what it says while it loads, fails, is refused, is read only or is not part of the plan.
test("TC-COM-013 AC-COM-029 consent on the contact and the lead page in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_consent_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const [olga, rae, vera] = [await user("Olga Owner"), await user(longName), await user("Vera Visitor")];
  const ws = await workspace("Consent Co", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }, { user: vera, role: "REP" }]);
  const [ownerId, raeId, veraId] = ws.memberships;
  const { errors, open, at, snap, fits, hold, fail, until, tabTo, press, pick, select, toast, web } = await ticketPages({ base, ws, cleanup }, "consent");
  const http = await client(base);
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const call = (as, method, template, values, body) =>
    http(method, template, {
      path: Object.entries({ workspaceId: ws.id, ...values }).reduce((path, [key, value]) => path.replace(`{${key}}`, value), template),
      as,
      body,
      headers: { Origin: web.origin, "Idempotency-Key": randomUUID() },
    });
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  let serial = 0;
  const person = async (type, firstName = "Rita") => {
    const values = [ws.id, firstName, `Lindqvist ${++serial}`, `rita${serial}@client.test`, raeId];
    return type === "contacts"
      ? (await one("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, $2, $3, $4, $5) returning id", values)).id
      : (await one("insert into leads (workspace_id, first_name, last_name, email, owner_membership_id, status) values ($1, $2, $3, $4, $5, 'QUALIFIED') returning id", values)).id;
  };
  const record = (type, id, channel, status, expectedVersion, as = rae) =>
    call(as, "PATCH", `${W}/{personType}/{recordId}/consent`, { personType: type, recordId: id }, { changes: [{ channel, status, expectedVersion }] }).then((res) => ok(res));
  const kept = async (id) => (await admin.query("select channel, status, source from channel_consents where contact_id = $1 or lead_id = $1 order by channel", [id])).rows.map(Object.values);

  const panelOf = (page) => page.getByRole("region", { name: "Consent", exact: true });
  const channelsOf = async (page) => (await panelOf(page).getByRole("list", { name: "Consent per channel" }).getByRole("listitem").allTextContents()).map((text) => text.replace(/ · .*/, ""));
  const change = (page) => panelOf(page).getByRole("button", { name: "Change consent" });
  const dialogOf = (page) => page.getByRole("dialog", { name: "Change consent" });
  const look = async (page, name) => {
    await fits(page);
    await snap(page, name);
  };
  const openDialog = async (page) => {
    await press(page, change(page));
    const dialog = dialogOf(page);
    assert.ok(await focusWithin(dialog));
    await settled(dialog);
    return dialog;
  };
  const save = (dialog) => dialog.getByRole("button", { name: "Save", exact: true });

  for (const type of kinds) {
    for (const width of widths) {
      const one = `${type === "contacts" ? "contact" : "lead"}-${width}`;
      await t.test(`AC-COM-029 a ${type === "contacts" ? "contact" : "lead"} at ${width} px: loading, failing, empty, changed and its history, by keyboard`, async (t) => {
        const id = await person(type);
        const page = await open(t, rae, width);
        const release = await hold(page, CONSENT);
        await page.goto(at(`/${type}/${id}`));
        const panel = panelOf(page);
        await panel.getByRole("status").filter({ hasText: "Loading consent" }).waitFor();
        assert.equal(await panel.getAttribute("aria-busy"), "true");
        assert.equal(await change(page).count(), 0, "nothing is offered before the answer");
        assert.equal(await panel.getByText("Nobody recorded an answer yet.").count(), 0, "no answer is not claimed before the answer");
        await look(page, `loading-${one}`);
        release();
        await change(page).waitFor();
        await page.unroute(CONSENT);

        const mend = await fail(page, CONSENT, "req-consent");
        await page.reload();
        await panel.getByRole("alert").filter({ hasText: "req-consent" }).waitFor();
        await page.getByRole("heading", { level: 1 }).waitFor();
        await look(page, `error-${one}`);
        await mend();
        await press(page, panel.getByRole("button", { name: "Try again" }));
        await change(page).waitFor();
        assert.deepEqual(await channelsOf(page), ["Marketing emailUnknownNobody recorded an answer yet.", "WhatsAppUnknownNobody recorded an answer yet."]);
        assert.equal(await panel.getByRole("button", { name: "Show history" }).count(), 0, "no history before the first answer");
        await look(page, `empty-${one}`);

        // With Tab alone from the top of the page.
        await page.evaluate(() => document.activeElement?.blur());
        await tabTo(page, change(page));
        await page.keyboard.press("Enter");
        const dialog = dialogOf(page);
        assert.ok(await focusWithin(dialog));
        await pick(page, select(dialog, "Marketing email"), "Subscribed");
        await pick(page, select(dialog, "WhatsApp"), "Unsubscribed");
        await settled(dialog);
        await fits(page);
        await snap(page, `dialog-${one}`, {});
        const answer = await hold(page, CONSENT, "PATCH");
        await press(page, save(dialog));
        await dialog.getByRole("button", { name: "Saving…" }).waitFor();
        await page.keyboard.press("Escape");
        assert.equal(await dialog.count(), 1, "what is being saved cannot be left halfway");
        answer();
        await toast(page, "Consent saved.");
        await dialog.waitFor({ state: "detached" });
        await page.unroute(CONSENT);
        assert.ok(await hasFocus(change(page)), "the focus is back where the dialog was opened");
        assert.deepEqual(await channelsOf(page), [`Marketing emailSubscribedRecorded by ${longName}`, `WhatsAppUnsubscribedRecorded by ${longName}`]);
        assert.deepEqual(await kept(id), [["EMAIL", "SUBSCRIBED", "MEMBER"], ["WHATSAPP", "UNSUBSCRIBED", "MEMBER"]]);

        const shown = panel.getByRole("button", { name: "Show history" });
        await press(page, shown);
        const history = panel.getByRole("list", { name: "Consent history, newest first" }).getByRole("listitem");
        await history.first().waitFor();
        assert.deepEqual((await history.allTextContents()).map((text) => text.split("Recorded")[0]).sort(), ["Marketing email: Subscribed", "WhatsApp: Unsubscribed"]);
        assert.equal(await panel.getByRole("button", { name: "Hide history" }).getAttribute("aria-expanded"), "true");
        await look(page, `history-${one}`);
        await page.keyboard.press("Enter");
        await history.first().waitFor({ state: "detached" });
      });
    }
  }

  await t.test("AC-COM-029 a change that fails keeps what was chosen; one that is refused shows the latest state", async (t) => {
    const id = await person("contacts");
    await record("contacts", id, "EMAIL", "SUBSCRIBED", 0);
    const page = await open(t, rae, 390);
    await page.goto(at(`/contacts/${id}`));
    let dialog = await openDialog(page);
    const mend = await fail(page, CONSENT, "req-save", "PATCH");
    await pick(page, select(dialog, "WhatsApp"), "Subscribed");
    await press(page, save(dialog));
    await dialog.getByRole("alert").filter({ hasText: "req-save" }).waitFor();
    assert.equal(await select(dialog, "WhatsApp").textContent(), "Subscribed", "what was chosen stays");
    assert.ok(await hasFocus(save(dialog)), "the keyboard is still at the button to press again");
    await fits(page);
    await snap(page, "save-error-390", {});
    await mend();
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await kept(id), [["EMAIL", "SUBSCRIBED", "MEMBER"], ["WHATSAPP", "SUBSCRIBED", "MEMBER"]]);

    // They unsubscribe while the member is about to record something else.
    dialog = await openDialog(page);
    await pick(page, select(dialog, "Marketing email"), "Unknown");
    await record("contacts", id, "EMAIL", "UNSUBSCRIBED", 1, olga);
    await press(page, save(dialog));
    await dialog.getByRole("alert").filter({ hasText: "This consent changed while you were editing." }).waitFor();
    assert.equal(await select(dialog, "Marketing email").textContent(), "Unsubscribed", "the latest state is shown");
    assert.ok(await hasFocus(select(dialog, "Marketing email")), "the field to choose again has the focus");
    await fits(page);
    await snap(page, "conflict-390", {});
    await page.setViewportSize({ width: 1440, height: 900 });
    await snap(page, "conflict-1440", {});
    await press(page, dialog.getByRole("button", { name: "Cancel" }));
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(change(page)));
    assert.match((await channelsOf(page))[0], /^Marketing emailUnsubscribedRecorded by Olga Owner$/);

    // A choice is not thrown away by Escape.
    dialog = await openDialog(page);
    await pick(page, select(dialog, "WhatsApp"), "Unknown");
    await page.keyboard.press("Escape");
    const asked = page.getByRole("alertdialog", { name: "Discard your changes?" });
    assert.ok(await focusWithin(asked));
    await press(page, asked.getByRole("button", { name: "Discard changes" }));
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(change(page)));
    assert.equal((await kept(id))[1][1], "SUBSCRIBED");
  });

  await t.test("AC-COM-029 a refresh that fails keeps the answer on the screen and offers another try", async (t) => {
    const id = await person("leads");
    await record("leads", id, "EMAIL", "UNSUBSCRIBED", 0);
    const page = await open(t, rae, 390);
    await page.goto(at(`/leads/${id}`));
    await change(page).waitFor();
    const mend = await fail(page, CONSENT, "req-refresh");
    await press(page, page.getByRole("main").getByRole("link", { name: "Leads", exact: true }));
    await page.waitForURL(/\/leads$/);
    await page.goBack();
    const panel = panelOf(page);
    await panel.getByRole("alert").filter({ hasText: "req-refresh" }).waitFor();
    assert.match((await channelsOf(page))[0], /^Marketing emailUnsubscribed/);
    await look(page, "refresh-failed-390");
    await mend();
    await press(page, panel.getByRole("button", { name: "Try again" }));
    await panel.getByRole("alert").waitFor({ state: "detached" });
  });

  await t.test("AC-COM-029 an archived record is read only, and can be changed again once it is restored", async (t) => {
    const id = await person("contacts");
    await record("contacts", id, "EMAIL", "SUBSCRIBED", 0);
    const page = await open(t, olga);
    await page.goto(at(`/contacts/${id}`));
    await change(page).waitFor();
    await press(page, page.getByRole("button", { name: /^More actions for/ }));
    await page.getByRole("menuitem", { name: "Archive…" }).press("Enter");
    await press(page, page.getByRole("alertdialog").getByRole("button", { name: "Archive contact" }));
    await toast(page, "Contact archived.");
    await change(page).waitFor({ state: "detached", timeout: 10_000 });
    assert.match((await channelsOf(page))[0], /^Marketing emailSubscribed/);
    await look(page, "archived-1440");
    await press(page, page.getByRole("button", { name: "Restore contact" }));
    await press(page, page.getByRole("dialog").getByRole("button", { name: "Restore contact" }));
    await toast(page, "Contact restored.");
    await change(page).waitFor({ timeout: 10_000 });
  });

  await t.test("BR-COM-022 a converted lead says that its contact has the current answer, and leads there", async (t) => {
    const leadId = await person("leads");
    await record("leads", leadId, "EMAIL", "SUBSCRIBED", 0);
    let contactId;
    for (const width of widths) {
      const page = await open(t, rae, width);
      await page.goto(at(`/leads/${leadId}`));
      const panel = panelOf(page);
      if (!contactId) {
        await change(page).waitFor();
        await press(page, page.getByRole("button", { name: "Convert…" }));
        await press(page, page.getByRole("dialog").getByRole("button", { name: "Convert lead" }));
        await toast(page, "Lead converted.");
        ({ converted_contact_id: contactId } = await one("select converted_contact_id from leads where id = $1", [leadId]));
        await record("contacts", contactId, "EMAIL", "UNSUBSCRIBED", 1);
      }
      await panel.getByText("This is what the lead answered before it was converted.").waitFor();
      await change(page).waitFor({ state: "detached" });
      assert.equal(await change(page).count(), 0);
      assert.match((await channelsOf(page))[0], /^Marketing emailSubscribed/);
      await look(page, `converted-${width}`);
      await press(page, panel.getByRole("link", { name: "See its contact" }));
      await page.waitForURL(at(`/contacts/${contactId}`));
      await change(page).waitFor();
      assert.match((await channelsOf(page))[0], /^Marketing emailUnsubscribed/);
      await press(page, panelOf(page).getByRole("button", { name: "Show history" }));
      await panelOf(page).getByText(`Converted lead, by ${longName}`).waitFor();
    }
  });

  await t.test("AC-COM-029 whoever only looks, as in the demo, sees the answer and its history and no way to change it", async (t) => {
    const grants = [
      ...["companies.read", "contacts.read", "leads.read", "deals.read", "activities.read", "tasks.read"].map((permission) => ({ permission, scope: "ALL" })),
      ...["pipelines.read", "members.read", "teams.read", "workspace.settings.read", "meetings.read", "tickets.read", "segments.read"].map((permission) => ({ permission, scope: null })),
    ];
    const role = ok(await call(olga, "POST", `${W}/roles`, {}, { name: "Demo visitor", grants }), 201);
    await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [veraId, role.roleId]);
    for (const type of kinds) {
      const id = await person(type);
      await record(type, id, "WHATSAPP", "SUBSCRIBED", 0);
      for (const width of widths) {
        const page = await open(t, vera, width);
        const refused = [];
        page.on("response", (response) => response.status() === 403 && refused.push(response.url()));
        await page.goto(at(`/${type}/${id}`));
        const panel = panelOf(page);
        await press(page, panel.getByRole("button", { name: "Show history" }));
        await panel.getByText("WhatsApp: Subscribed").waitFor();
        assert.equal(await change(page).count(), 0);
        await page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
        await look(page, `read-only-${type}-${width}`);
        assert.deepEqual(refused, [], "nothing is asked that the role refuses");
      }
    }
  });

  await t.test("BR-COM-022 a long history says that older changes are kept", async (t) => {
    const id = await person("contacts");
    await admin.query(
      `insert into channel_consent_events (workspace_id, contact_id, channel, status, source, changed_by_membership_id, changed_at)
       select $1, $2, 'EMAIL', case n % 2 when 0 then 'SUBSCRIBED' else 'UNSUBSCRIBED' end, 'MEMBER', $3, now() - n * interval '1 day' from generate_series(1, 51) n`,
      [ws.id, id, ownerId],
    );
    await admin.query("insert into channel_consents (workspace_id, contact_id, channel, status, source, changed_by_membership_id, changed_at) values ($1, $2, 'EMAIL', 'UNSUBSCRIBED', 'MEMBER', $3, now() - interval '1 day')", [ws.id, id, ownerId]);
    for (const width of widths) {
      const page = await open(t, rae, width);
      await page.goto(at(`/contacts/${id}`));
      const panel = panelOf(page);
      await press(page, panel.getByRole("button", { name: "Show history" }));
      await panel.getByText("Only the latest 50 changes are shown. Older ones are kept.").waitFor();
      assert.equal(await panel.getByRole("list", { name: "Consent history, newest first" }).getByRole("listitem").count(), 50);
      await look(page, `long-history-${width}`);
    }
  });

  await t.test("AC-COM-029 the audit log tells a change of consent in words", async (t) => {
    const page = await open(t, olga);
    await page.goto(at("/settings/audit"));
    await page.getByText("Recorded consent to messages").first().waitFor();
  });

  await t.test("BR-COM-022 without Conversations there is no panel and nothing is asked", async (t) => {
    const ids = [await person("contacts"), await person("leads")];
    await admin.query("insert into platform_modules (key, availability) values ('conversations', 'PLANNED')");
    const page = await open(t, rae);
    const asked = [];
    page.on("request", (request) => request.url().endsWith("/consent") && asked.push(request.url()));
    for (const [index, type] of kinds.entries()) {
      await page.goto(at(`/${type}/${ids[index]}`));
      await page.getByRole("heading", { level: 1, name: /Lindqvist/ }).waitFor();
      await page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
      assert.equal(await panelOf(page).count(), 0);
    }
    assert.deepEqual(asked, []);
    await admin.query("delete from platform_modules where key = 'conversations'");
  });

  await until(async () => errors, []);
});
