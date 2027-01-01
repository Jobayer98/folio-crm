import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { authenticator, nextCode } from "./authenticator.mjs";
import { freePort } from "./free-port.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

const password = "a long enough password 7";
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

// The screens of two-step sign-in with the keyboard, on a phone and on a desktop.
test("TC-IDN-013 two-step sign-in in the browser", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_mfa_browser");
  Object.assign(process.env, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1" });
  const sam = await user("Sam Lee");
  const riya = await user("Riya Patel");
  await admin.query("update users set password_hash = $1", [await hashPassword(password)]);
  const { id } = await workspace("Fernhill", [
    { user: sam, role: "OWNER" },
    { user: riya, role: "REP" },
  ]);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (width, height) => {
    const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
    page.on("pageerror", (error) => errors.push(String(error)));
    return page;
  };
  /** No sideways scrolling, and a picture when asked for. */
  const looksRight = async (page, name) => {
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width} px`);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true });
    }
  };
  const codeField = (page) => page.getByLabel("6-digit code");
  const signIn = async (page, who) => {
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Work email").fill(who.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Password", { exact: true }).press("Enter");
  };
  t.beforeEach(() => redisCommand("FLUSHDB"));

  const page = await open(1440, 900);
  let phone;
  let codes;
  await t.test("AC-IDN-018 setting it up shows the key, refuses a wrong code and shows the recovery codes once", async () => {
    await signIn(page, sam);
    await page.waitForURL(/\/w\//);
    await page.goto(`${web.origin}/w/${id}/security`);
    const start = page.getByRole("button", { name: "Turn on two-step sign-in" });
    await start.waitFor();
    await looksRight(page, "security-off");
    await start.focus();
    await page.keyboard.press("Enter");
    const key = page.getByRole("textbox", { name: "Key to type instead" });
    await key.waitFor();
    phone = authenticator(await key.inputValue());
    assert.ok(await hasFocus(codeField(page)));
    assert.equal(await codeField(page).getAttribute("autocomplete"), "one-time-code");
    assert.equal(await codeField(page).getAttribute("inputmode"), "numeric");
    await looksRight(page, "security-setup");
    await page.keyboard.type(phone.wrong());
    await page.keyboard.press("Enter");
    await page.getByText("That code is not correct, or it was used already.").waitFor();
    assert.equal(await codeField(page).getAttribute("aria-invalid"), "true");
    const code = phone.code();
    await codeField(page).fill(`${code.slice(0, 3)} ${code.slice(3)}`);
    await codeField(page).press("Enter");
    const list = page.getByRole("list", { name: "Recovery codes" });
    await list.waitFor();
    codes = await list.locator("code").allInnerTexts();
    assert.equal(codes.length, 10);
    assert.ok(await hasFocus(page.getByRole("heading", { name: "Save your recovery codes now" })));
    const done = page.getByRole("button", { name: "Done" });
    assert.ok(await done.isDisabled(), "only after saying that they are saved");
    await looksRight(page, "security-codes");
    const box = page.getByRole("checkbox", { name: /I have saved these codes/ });
    await box.focus();
    await page.keyboard.press("Space");
    await done.click();
    await page.getByText("10 of 10 recovery codes left.").waitFor();
    assert.equal(await page.getByText(codes[0]).count(), 0);
    await looksRight(page, "security-on");
  });

  await t.test("AC-IDN-018 signing in asks for the code, with the keyboard alone", async () => {
    await nextCode(admin, sam.id);
    const other = await open(390, 844);
    await signIn(other, sam);
    await codeField(other).waitFor();
    assert.ok(await hasFocus(codeField(other)));
    assert.equal(await codeField(other).getAttribute("autocomplete"), "one-time-code");
    await looksRight(other, "sign-in-code");
    await other.keyboard.type(phone.wrong());
    await other.keyboard.press("Enter");
    await other.getByText("That code is not correct. 4 attempts left.").waitFor();
    assert.equal(await codeField(other).inputValue(), "");
    assert.ok(await hasFocus(codeField(other)), "ready for the next code");
    await looksRight(other, "sign-in-code-wrong");
    await other.keyboard.type(phone.code());
    await other.keyboard.press("Enter");
    await other.waitForURL(/\/w\//);
    await other.context().close();
  });

  await t.test("AC-IDN-018 a recovery code takes the place of the phone", async () => {
    const other = await open(1440, 900);
    await signIn(other, sam);
    await other.getByRole("button", { name: "Use a recovery code" }).click();
    const field = other.getByLabel("Recovery code");
    assert.ok(await hasFocus(field));
    await looksRight(other, "sign-in-recovery");
    await field.fill(codes[0]);
    await field.press("Enter");
    await other.waitForURL(/\/w\//);
    await other.goto(`${web.origin}/w/${id}/security`);
    await other.getByText("9 of 10 recovery codes left.").waitFor();
    await other.context().close();
  });

  await t.test("AC-IDN-018 five wrong codes lead back to the password", async () => {
    const other = await open(1440, 900);
    await signIn(other, sam);
    for (let left = 4; left >= 0; left -= 1) {
      await codeField(other).fill(phone.wrong());
      await codeField(other).press("Enter");
      if (left) await other.getByText(new RegExp(`${left} attempts? left`)).waitFor();
    }
    await other.getByLabel("Work email").waitFor();
    await other.getByRole("alert").first().waitFor();
    await looksRight(other, "sign-in-over");
    await admin.query("update users set failed_count = 0");
    await other.context().close();
  });

  await t.test("AC-IDN-018 the Owner requires it, and a member without it sets it up before the workspace opens", async () => {
    await page.goto(`${web.origin}/w/${id}/settings`);
    const rule = page.getByRole("switch", { name: /Everyone must use two-step sign-in/ });
    await rule.waitFor();
    await page.getByRole("list", { name: "Members without two-step sign-in" }).getByText("Riya Patel").waitFor();
    await looksRight(page, "policy");
    await rule.click();
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await dialog.getByText(/1 member hasn't set it up/).waitFor();
    await dialog.getByRole("button", { name: "Require it" }).click();
    await page.getByText("Two-step sign-in is now required.").waitFor();
    assert.equal(await rule.getAttribute("aria-checked"), "true");

    const member = await open(390, 844);
    await signIn(member, riya);
    const heading = member.getByRole("heading", { name: "Fernhill requires two-step sign-in" });
    await heading.waitFor();
    await looksRight(member, "gate");
    await member.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    const key = member.getByRole("textbox", { name: "Key to type instead" });
    await key.waitFor();
    await codeField(member).fill(authenticator(await key.inputValue()).code());
    await codeField(member).press("Enter");
    await member.getByRole("list", { name: "Recovery codes" }).waitFor();
    assert.ok(await heading.isVisible(), "the codes stay until they are saved");
    await member.getByRole("checkbox", { name: /I have saved these codes/ }).click();
    await member.getByRole("button", { name: "Done" }).click();
    await heading.waitFor({ state: "detached" });
    await member.locator("main h1, main h2").first().waitFor();
    await looksRight(member, "gate-open");
    await member.context().close();
  });

  await t.test("AC-IDN-018 turning it off asks for a code in a dialog", async () => {
    await nextCode(admin, sam.id);
    await page.goto(`${web.origin}/w/${id}/security`);
    await page.getByRole("button", { name: "Turn off" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.ok(await hasFocus(codeField(dialog)));
    await looksRight(page, "security-turn-off");
    await page.keyboard.press("Enter");
    await dialog.locator("[aria-invalid=true]").waitFor();
    await codeField(dialog).fill(phone.code());
    await codeField(dialog).press("Enter");
    await dialog.waitFor({ state: "detached" });
    // The workspace still requires it, so it closes to whoever turned it off.
    await page.getByRole("heading", { name: "Fernhill requires two-step sign-in" }).waitFor();
  });

  assert.deepEqual(errors, []);
});
