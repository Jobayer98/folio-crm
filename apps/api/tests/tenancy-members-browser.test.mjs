import { choose } from "./combobox.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { optionsOf, pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const digest = (value) => createHash("sha256").update(value).digest("hex");
const xss = "<script>alert(1)</script>";

// TC-TEN-009 Browser: members, invitations, teams and acceptance in Chromium at 320–1440 px.
// Covers AC-TEN-047 (empty teams offer "Create team" to Owner and Admin only) and AC-TEN-051 (names with markup are
// shown as text in the switcher, settings, member list, team list and invitation preview; no script runs), plus the
// UI side of AC-TEN-026, 032, 038, 042, 044 and the acceptance flow of WF-02.
test("TC-TEN-009 members, invitations, teams and acceptance in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_members_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const adminUser = await user("Ada Admin");
  const managerUser = await user(`Mo ${xss}`);
  const rep = await user("Rae <b>Rep</b>");
  const invitee = await user("Ivy Invitee");
  const ws = await workspace(`Northwind ${xss}`, [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" },
    { user: managerUser, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);
  const base = `${web.origin}/w/${ws.id}/settings`;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(person) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    if (person) {
      await context.addCookies([
        { name: "folio_access", value: person.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" },
      ]);
    }
    const page = await context.newPage();
    // AC-TEN-051: a script in any name would open an alert; none may.
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const { overflow, culprit } = await page.evaluate(() => {
        const clipped = (el) => {
          for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
            if (getComputedStyle(node).overflowX !== "visible") return true;
          }
          return false;
        };
        const wide = [...document.body.querySelectorAll("*")].find(
          (el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !clipped(el),
        );
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          culprit: wide
            ? [wide, wide.parentElement, wide.parentElement?.parentElement]
                .filter(Boolean)
                .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}=${Math.round(el.getBoundingClientRect().width)}`)
                .join(" < ")
            : "",
        };
      });
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px (first wide element: ${culprit})`);
      if (shot && (width === 375 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // AC-TEN-047: a Rep sees the empty state without the action; the Owner gets "Create team".
  const repPage = await open(rep);
  await repPage.goto(`${base}/teams`);
  await repPage.getByRole("heading", { name: "No teams yet" }).waitFor();
  assert.equal(await repPage.getByRole("button", { name: "Create team" }).count(), 0);
  const page = await open(owner);
  await page.goto(`${base}/teams`);
  await page.getByRole("heading", { name: "No teams yet" }).waitFor();
  await snap(page, "teams-empty-1440");
  await page.getByRole("button", { name: "Create team" }).click();
  const createDialog = page.getByRole("dialog", { name: "Create team" });
  await createDialog.getByLabel("Team name").fill(`North ${xss}`);
  await createDialog.getByRole("button", { name: "Create team" }).click();
  await page.getByText(`Team “North ${xss}” created.`).waitFor();
  const team = page.getByRole("region", { name: `North ${xss}` });
  await choose(page, team, "Add a member", "Mo", `Mo ${xss} · Manager`);
  await team.getByRole("button", { name: "Add", exact: true }).click();
  await team.getByText(`Mo ${xss}`, { exact: true }).waitFor();
  await choose(page, team, "Add a member", "Rae", "Rae <b>Rep</b> · Rep");
  await team.getByRole("button", { name: "Add", exact: true }).click();
  await team.getByText("Rae <b>Rep</b>", { exact: true }).waitFor();
  // AC-TEN-044 in the UI: the manager toggle is offered for the Manager only.
  assert.equal(await team.getByRole("checkbox", { name: "Team manager" }).count(), 1);
  await team.getByRole("checkbox", { name: "Team manager" }).click();
  await team.getByText(`Managed by Mo ${xss}`, { exact: false }).waitFor();
  assert.equal((await admin.query("select count(*) from team_members where is_manager")).rows[0].count, "1");
  await noOverflow(page, "teams", "teams");
  // A duplicate name keeps the dialog open with the field error.
  await page.getByRole("button", { name: "Create team" }).click();
  await page.getByRole("dialog", { name: "Create team" }).getByLabel("Team name").fill(`NORTH ${xss}`);
  await page.getByRole("dialog", { name: "Create team" }).getByRole("button", { name: "Create team" }).click();
  await page.getByText("Another team already has this name.", { exact: false }).first().waitFor();
  await page.keyboard.press("Escape");
  // The Rep now reads the team, with no controls.
  await repPage.reload();
  await repPage.getByRole("heading", { name: `North ${xss}` }).waitFor();
  assert.equal(await repPage.getByRole("checkbox").count(), 0);
  assert.equal(await repPage.getByRole("button", { name: "Add a member", exact: true }).count(), 0);

  // Members: names as text, emails for the Owner only, teams column.
  await page.goto(`${base}/members`);
  const table = page.getByRole("table");
  await table.getByText(`Mo ${xss}`, { exact: true }).waitFor();
  await table.getByText(adminUser.email).waitFor();
  // The teams column fills from its own query, so wait for it rather than reading the table once.
  await table.getByText(`North ${xss}`).first().waitFor();
  await repPage.goto(`${base}/members`);
  await repPage.getByRole("table").getByText("Ada Admin").waitFor();
  assert.equal(await repPage.getByRole("columnheader", { name: "Email" }).count(), 0);
  assert.equal(await repPage.getByRole("button", { name: "Invite member" }).count(), 0);
  assert.equal(await repPage.getByRole("button", { name: /^Actions for/ }).count(), 0);
  await snap(repPage, "members-rep-1440");

  // AC-TEN-032 in the UI: invite, then resend and revoke a second invitation.
  await page.getByRole("button", { name: "Invite member" }).click();
  const invite = page.getByRole("dialog", { name: "Invite a member" });
  assert.deepEqual(await optionsOf(page, invite.getByLabel("Role")), ["Admin", "Manager", "Rep"]);
  await invite.getByLabel("Email").fill(adminUser.email);
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await invite.getByText("This person is already a member.").waitFor();
  await invite.getByLabel("Email").fill(invitee.email.toUpperCase());
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await page.getByText(`Invitation sent to ${invitee.email}.`).waitFor();
  await page.getByRole("button", { name: "Invite member" }).click();
  await page.getByRole("dialog", { name: "Invite a member" }).getByLabel("Email").fill("wrong.address@example.test");
  await page.getByRole("dialog", { name: "Invite a member" }).getByRole("button", { name: "Send invitation" }).click();
  await page.getByText("Invitation sent to wrong.address@example.test.").waitFor();
  await page.getByRole("button", { name: "Resend invitation to wrong.address@example.test" }).click();
  await page.getByText("A new link was sent to wrong.address@example.test.").waitFor();
  await noOverflow(page, "members", "members");
  await page.getByRole("button", { name: "Revoke invitation to wrong.address@example.test" }).click();
  const revoke = page.getByRole("alertdialog", { name: "Revoke this invitation?" });
  await snap(page, "revoke-dialog-1440");
  await revoke.getByRole("button", { name: "Revoke invitation" }).click();
  await page.getByText("The invitation to wrong.address@example.test was revoked.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Revoke invitation to wrong.address@example.test" }).count(), 0);

  // AC-TEN-026 in the UI: the Owner moves the Manager to Rep; the dialog warns about team management; focus returns.
  const actions = page.getByRole("button", { name: `Actions for Mo ${xss}` });
  await actions.click();
  await page.getByRole("menuitem", { name: "Change role…" }).click();
  const roleDialog = page.getByRole("dialog", { name: "Change role" });
  await pick(page, roleDialog.getByLabel("Role"), "Rep");
  await roleDialog.getByText("They will stop managing their teams").waitFor();
  await snap(page, "role-dialog-1440");
  await roleDialog.getByRole("button", { name: "Change role" }).click();
  await page.getByText(`Mo ${xss} is now Rep.`).waitFor();
  assert.equal(await hasFocus(page.getByRole("button", { name: `Actions for Mo ${xss}`, exact: true })), true);
  assert.equal((await admin.query("select count(*) from team_members where is_manager")).rows[0].count, "0");

  // AC-TEN-042 in the UI: deactivating the Rep, confirmed in a dialog.
  await page.getByRole("button", { name: "Actions for Rae <b>Rep</b>" }).click();
  await page.getByRole("menuitem", { name: "Deactivate…" }).click();
  await page.getByRole("alertdialog", { name: "Deactivate Rae <b>Rep</b>?" }).getByRole("button", { name: "Deactivate" }).click();
  await page.getByText("Rae <b>Rep</b> was deactivated.").waitFor();
  await page.getByRole("row", { name: /Rae <b>Rep<\/b>/ }).getByText("Deactivated").waitFor();
  await repPage.goto(`${base}/members`);
  await repPage.getByRole("heading", { name: "This workspace is not available" }).waitFor();

  // Acceptance (WF-02 steps 4–6). The link secret is set as delivery would; this suite runs without a mail catcher.
  const secret = randomBytes(32).toString("base64url");
  await admin.query("update invitations set token_hash = $1 where email = $2 and status = 'PENDING'", [digest(secret), invitee.email]);
  const link = `${web.origin}/invitations/accept#token=${secret}`;
  // Signed out, with an account: the invitation shows, and signing in carries the token in a fragment only.
  const anonymous = await open(null);
  await anonymous.goto(link);
  await anonymous.getByRole("heading", { name: `Join Northwind ${xss}` }).waitFor();
  await anonymous.getByText("Sam Lee invited you to work with the team.").waitFor();
  const signInLink = anonymous.getByRole("link", { name: "Sign in to accept" });
  assert.equal(await signInLink.getAttribute("href"), `/login#invitation=${secret}`);
  await signInLink.click();
  await anonymous.waitForURL(/\/login#invitation=/);
  // Signed in with another address: told so, with the invited address partly hidden.
  const other = await open(adminUser);
  await other.goto(link);
  await other.getByRole("heading", { name: "This invitation is for another email address" }).waitFor();
  await other.getByText("It was sent to i***@example.test").waitFor();
  await snap(other, "accept-mismatch-1440");
  // The invitee previews (names as text), joins and lands in the workspace.
  const ivy = await open(invitee);
  await ivy.goto(link);
  await ivy.getByRole("heading", { name: `Join Northwind ${xss}` }).waitFor();
  await ivy.getByText("Sam Lee invited you to work with the team.").waitFor();
  await ivy.getByText("Your role: Rep").waitFor();
  await noOverflow(ivy, "acceptance", "accept");
  await ivy.getByRole("button", { name: "Accept invitation" }).click();
  await ivy.waitForURL(new RegExp(`/w/${ws.id}$`));
  await ivy.getByRole("button", { name: /Switch workspace/ }).click();
  await ivy.getByRole("menuitem", { name: new RegExp(`Northwind ${xss.replace(/[()]/g, "\\$&")}`) }).waitFor();
  await ivy.keyboard.press("Escape");
  await ivy.goto(link);
  await ivy.getByRole("heading", { name: "This invitation is no longer valid" }).waitFor();
  // The login page carries a signed-in invitee straight on to the invitation, secret still in the fragment.
  await ivy.goto(`${web.origin}/login#invitation=${secret}`);
  await ivy.waitForURL(`${web.origin}/invitations/accept#token=${secret}`);
  await ivy.getByRole("heading", { name: "This invitation is no longer valid" }).waitFor();

  // Someone with no account joins from the link alone and lands in the workspace, signed in.
  const freshSecret = randomBytes(32).toString("base64url");
  await admin.query(
    `insert into invitations (workspace_id, email, role, token_hash, expires_at, invited_by)
     select workspace_id, 'new.hire@example.test', 'REP', $1, now() + interval '7 days', invited_by
     from invitations where workspace_id = $2 limit 1`,
    [digest(freshSecret), ws.id],
  );
  const hire = await open(null);
  await hire.goto(`${web.origin}/invitations/accept#token=${freshSecret}`);
  await hire.getByRole("heading", { name: `Join Northwind ${xss}` }).waitFor();
  assert.equal(await hire.getByLabel("Email").inputValue(), "new.hire@example.test");
  assert.equal(await hire.getByLabel("Email").getAttribute("readonly"), "");
  await hire.getByRole("button", { name: "Create account and join" }).click();
  await hire.getByText("Enter your name.").waitFor();
  await noOverflow(hire, "join", "join");
  await hire.getByLabel(/^Full name/).fill("Nia New");
  await hire.locator("#password").fill("correct horse battery");
  await hire.getByRole("button", { name: "Create account and join" }).click();
  await hire.waitForURL(new RegExp(`/w/${ws.id}$`));

  assert.deepEqual(dialogs, [], "no script from a name ran");
  assert.deepEqual(errors, []);
});
