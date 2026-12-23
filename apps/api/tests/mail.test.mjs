import "reflect-metadata";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mailReady, readMailEnv } from "@folio/config/env";
import { GenericContainer, Wait } from "testcontainers";
import { MailFailed, MailSender, mailBody } from "../dist/platform/public.js";
import { selfSignedCertificate } from "./certificate.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const smtp = {
  MAIL_TRANSPORT: "smtp", SMTP_HOST: "smtp.example.test", SMTP_USER: "folio", SMTP_PASSWORD: "example-only", MAIL_FROM_ADDRESS: "crm@example.test",
};

test("TC-PLT-009 mail settings: production takes a provider with a login and encryption, nothing less", () => {
  assert.equal(readMailEnv({}).transport, "mailpit");
  assert.throws(() => readMailEnv({ NODE_ENV: "production" }), /MAIL_TRANSPORT must be smtp in production/);
  assert.throws(() => readMailEnv({ NODE_ENV: "production", MAIL_TRANSPORT: "mailpit" }), /MAIL_TRANSPORT/);
  const production = { ...smtp, NODE_ENV: "production" };
  assert.deepEqual(readMailEnv(production), {
    transport: "smtp", host: "smtp.example.test", port: 587, tls: "starttls", user: "folio", password: "example-only",
    fromAddress: "crm@example.test", fromName: "Folio CRM",
  });
  assert.equal(readMailEnv({ ...production, SMTP_PORT: "465" }).tls, "implicit");
  for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "MAIL_FROM_ADDRESS"]) {
    assert.throws(() => readMailEnv({ ...production, [key]: "" }), new RegExp(key));
  }
  for (const [key, value] of [
    ["SMTP_TLS", "none"], ["SMTP_TLS", "off"], ["SMTP_PORT", "0"], ["MAIL_FROM_ADDRESS", "a@example.test, b@example.test"],
    ["MAIL_FROM_ADDRESS", "Folio <a@example.test>"], ["MAIL_FROM_NAME", "Folio\r\nBcc: x@example.test"], ["MAIL_TRANSPORT", "sendmail"],
  ]) {
    assert.throws(() => readMailEnv({ ...production, [key]: value }), new RegExp(key), `${key}=${value}`);
  }
  assert.deepEqual([mailReady({}), mailReady({ NODE_ENV: "production" }), mailReady({ NODE_ENV: "production", MAIL_TRANSPORT: "smtp" })], [true, false, true]);
});

test("AC-PLT-024 the worker refuses to start in production with the local mail catcher", () => {
  const env = {
    ...process.env, NODE_ENV: "production", WEB_ORIGIN: "https://crm.example.test", PGHOST: "127.0.0.1", PGPORT: "1", PGDATABASE: "x",
    APP_DB_PASSWORD: "x", RELAY_DB_PASSWORD: "x", ERASURE_DB_PASSWORD: "x", ERASURE_LEDGER_FILE: "/data/erasures/erasures.jsonl", REDIS_HOST: "127.0.0.1", REDIS_PORT: "1", REDIS_PASSWORD: "x", WORKER_HEALTH_PORT: "0", SECRET_KEYS: `1:${Buffer.alloc(32, 7).toString("base64")}`, SECRET_KEY_CURRENT: "1",
  };
  const start = (extra) => spawnSync(process.execPath, ["dist/main.js"], { cwd: `${root}/apps/worker`, env: { ...env, ...extra }, timeout: 15_000, encoding: "utf8" });
  for (const extra of [{}, { MAIL_TRANSPORT: "mailpit" }]) {
    const result = start(extra);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /MAIL_TRANSPORT must be smtp in production/);
  }
  const insecure = start({ ...smtp, WEB_ORIGIN: "http://crm.example.test" });
  assert.equal(insecure.status, 1);
  assert.match(insecure.stderr, /WEB_ORIGIN/);
});

test("AC-PLT-025 every variable is text in the HTML part, and links can only be web addresses", () => {
  const { text, html } = mailBody([
    `Hello <script>alert("1")</script> & 'Bo'`,
    { label: "<img src=x onerror=alert(1)>", url: 'https://crm.example.test/a?b=1&c="><script>x</script>' },
  ]);
  assert.ok(text.includes(`Hello <script>alert("1")</script> & 'Bo'`), "the text part keeps it as written");
  assert.ok(html.includes("Hello &lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;Bo&#39;"));
  assert.ok(html.includes('href="https://crm.example.test/a?b=1&amp;c=&quot;&gt;&lt;script&gt;x&lt;/script&gt;"'));
  assert.ok(!/<script|<img/i.test(html));
  for (const url of ["javascript:alert(1)", "data:text/html,x", "//example.test"]) {
    assert.throws(() => mailBody([{ label: "x", url }]), /http or https/);
  }
});

// The provider adapter against a real SMTP server.
test("TC-PLT-009 SMTP delivery: login, encryption, one exact recipient and safe errors", async (t) => {
  const image = "axllent/mailpit:v1.27.9@sha256:b004cc0672d0692f097ba8ab9e5956ae08eeafee3d0a6bf2ab239750101ac538";
  const server = (env) => new GenericContainer(image).withEnvironment(env).withExposedPorts(1025, 8025).withWaitStrategy(Wait.forHttp("/readyz", 8025)).start();
  const plain = await server({ MP_SMTP_AUTH: "folio:right-password", MP_SMTP_AUTH_ALLOW_INSECURE: "true" });
  t.after(() => plain.stop());
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
  const configure = (container, extra = {}) => Object.assign(process.env, smtp, {
    NODE_ENV: "test", SMTP_HOST: container.getHost(), SMTP_PORT: String(container.getMappedPort(1025)), SMTP_PASSWORD: "right-password", SMTP_TLS: "none", ...extra,
  });
  const inbox = async () => (await (await fetch(`http://${plain.getHost()}:${plain.getMappedPort(8025)}/api/v1/messages`)).json()).messages;
  const sender = new MailSender();
  const message = { to: "sam@example.test", subject: "Reminder: Zoë 李", ...mailBody(["Hello"]), idempotencyKey: "event-1.test.mail" };

  configure(plain);
  const sent = await sender.send(message);
  assert.equal(sent.providerMessageId, "<event-1.test.mail@example.test>");
  const [received] = await inbox();
  assert.equal(received.Subject, "Reminder: Zoë 李");
  assert.deepEqual(received.To.map((x) => x.Address), ["sam@example.test"]);
  assert.deepEqual([received.From.Address, received.From.Name], ["crm@example.test", "Folio CRM"]);
  const full = await (await fetch(`http://${plain.getHost()}:${plain.getMappedPort(8025)}/api/v1/message/${received.ID}`)).json();
  assert.equal(full.Text.trim(), "Hello");
  assert.match(full.HTML, /<p[^>]*>Hello<\/p>/);

  const refused = async (what, wanted) => {
    const before = (await inbox()).length;
    await assert.rejects(sender.send(message), (error) => {
      assert.ok(error instanceof MailFailed, what);
      assert.match(error.code, wanted, what);
      assert.ok(!JSON.stringify([error.message, error.code]).includes("sam@example.test"), "no address in the error");
      return true;
    });
    assert.equal((await inbox()).length, before, `${what}: nothing was delivered`);
  };
  configure(plain, { SMTP_PASSWORD: "wrong-password" });
  await refused("a wrong password", /^MAIL_EAUTH$/);
  configure(plain, { SMTP_TLS: "starttls" });
  await refused("a server without encryption when it is required", /^MAIL_/);
  configure(plain, { SMTP_PORT: "1" });
  await refused("no server", /^MAIL_/);

  // A header in the subject stays inside the subject.
  configure(plain);
  await sender.send({ ...message, subject: "Hi\r\nBcc: other@example.test", idempotencyKey: "event-2.test.mail" });
  const [second] = await inbox();
  assert.equal((second.Bcc ?? []).length, 0);
  assert.equal(second.To.length, 1);

  await t.test("an encrypted connection is made only with a certificate that can be trusted", async () => {
    const { certificate, key } = selfSignedCertificate();
    const encrypted = await new GenericContainer(image)
      .withCopyContentToContainer([{ content: certificate, target: "/tls.crt" }, { content: key, target: "/tls.key" }])
      .withEnvironment({ MP_SMTP_TLS_CERT: "/tls.crt", MP_SMTP_TLS_KEY: "/tls.key", MP_SMTP_REQUIRE_STARTTLS: "true", MP_SMTP_AUTH_ACCEPT_ANY: "true" })
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp("/readyz", 8025))
      .start();
    const folder = mkdtempSync(join(tmpdir(), "folio-mail-"));
    try {
      const count = async () => (await (await fetch(`http://${encrypted.getHost()}:${encrypted.getMappedPort(8025)}/api/v1/messages`)).json()).total;
      configure(encrypted, { SMTP_HOST: "127.0.0.1", SMTP_TLS: "starttls" });
      await refused("an untrusted certificate", /^MAIL_/);
      assert.equal(await count(), 0);
      // The same server and login, with the certificate trusted, under production rules.
      writeFileSync(join(folder, "ca.crt"), certificate);
      const script = `import { MailSender } from "./dist/platform/mail.js";
        await new MailSender().send({ to: "sam@example.test", subject: "Over TLS", text: "Hello", html: "<p>Hello</p>" });`;
      const trusted = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: `${root}/apps/api`, env: { ...process.env, NODE_ENV: "production", NODE_EXTRA_CA_CERTS: join(folder, "ca.crt") }, encoding: "utf8", timeout: 20_000,
      });
      assert.equal(trusted.status, 0, trusted.stderr);
      assert.equal(await count(), 1);
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await encrypted.stop();
    }
  });
});
