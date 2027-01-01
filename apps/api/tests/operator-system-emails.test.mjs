import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineSystemEmail, logTo, renderSystemEmail, showSystemEmail, systemEmailIssues } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { client } from "./stack.mjs";

const definition = {
  key: "sample-email", name: "Sample", category: "ACCOUNT", description: "For a test.",
  variables: {
    "person.name": { about: "Who.", sample: "Grace" },
    "end.date": { about: "When.", sample: "1 May 2027", required: true },
    "action.url": { about: "Where.", sample: "", required: true },
  },
  subject: "Hello {{person.name}}",
  body: "It ends on {{end.date}}.\n\n[Open {{person.name}}]({{action.url}})",
};
const values = { "person.name": "Grace", "end.date": "1 May 2027", "action.url": "https://app.test/x#token=a" };

// TC-OPS-016, the rules of the text themselves.
test("AC-OPS-077 what a system email may say", async (t) => {
  const email = defineSystemEmail(definition);
  const { subject, body } = email;
  const link = "[Open]({{action.url}})";
  const said = (field, text) => systemEmailIssues(email, { subject, body, [field]: text }).map((issue) => [issue.field, issue.message]);

  await t.test("what is refused, and the message", () => {
    for (const [field, text, message] of [
      ["subject", "", /Enter a subject/],
      ["subject", "{{action.url}}", /cannot be in the subject/],
      ["subject", "Hi {{person.age}}", /\{\{person\.age\}\} is not available/],
      ["subject", "Hi {{constructor}}", /not available/],
      ["subject", "Hi {{__proto__}}", /not available/],
      ["subject", "Hi {{}}", /not available/],
      ["subject", "Hi {{person.name}", /two braces/],
      ["body", " \n\n ", /Enter the text/],
      ["body", `Ends {{end.date}}, {{Person.Name}}.\n\n${link}`, /\{\{Person\.Name\}\} is not available/],
      ["body", `Ends {{end.date}} }}.\n\n${link}`, /two braces/],
      ["body", "Ends {{end.date}}.", /needs its link/],
      ["body", link, /needs \{\{end\.date\}\}/],
      ["body", `Ends {{end.date}}. ${link}`, /paragraph of its own/],
      ["body", `Ends {{end.date}}.\n${link}`, /paragraph of its own/],
      ["body", `Ends {{end.date}}: {{action.url}}\n\n${link}`, /paragraph of its own/],
      ["body", `Ends {{end.date}}.\n\n[Open](https://evil.test)\n\n${link}`, /cannot lead anywhere else/],
      ["body", `Ends {{end.date}}.\n\n[Open]({{action.url}}?next=https://evil.test)\n\n${link}`, /paragraph of its own/],
    ]) {
      const issues = said(field, text);
      assert.deepEqual([issues.length, issues[0]?.[0]], [1, field], `${field}: ${text}`);
      assert.match(issues[0][1], message, text);
    }
    assert.deepEqual(systemEmailIssues(email, { subject: "", body: "" }).map(({ field }) => field), ["subject", "body"]);
    const plain = { ...definition, key: "plain-email", variables: {}, subject: "S", body: "B" };
    assert.match(systemEmailIssues(plain, { subject: "S", body: "[a](b)" })[0].message, /has no link/);
    assert.throws(() => defineSystemEmail({ ...definition, body: "No link" }), /sample-email/);
  });

  await t.test("what is allowed: spaces in braces, Windows line ends, several links, single line breaks", () => {
    assert.deepEqual(said("body", `Ends {{ end.date }}.\r\n\r\n${link}\r\n\r\nLine one\r\nLine two\r\n \r\n[Again]({{ action.url }})`), []);
    const { blocks } = showSystemEmail({ subject, body: `Ends {{ end.date }}.\r\n\r\n${link}\r\n\r\nOne\r\nTwo` }, values);
    assert.deepEqual(blocks, [{ text: "Ends 1 May 2027.", link: false }, { text: "Open", link: true }, { text: "One\nTwo", link: false }]);
  });

  await t.test("markup and variables in the text or in a value stay text", () => {
    const text = { subject: "Hi {{person.name}}", body: `<script>alert(1)</script> {{person.name}} {{end.date}}\nnext\n\n[<b>Open</b>]({{action.url}})` };
    const sent = renderSystemEmail(text, { ...values, "person.name": '<img src=x onerror="a">\r\nBcc: x@evil.test\n\n{{action.url}} [a](https://evil.test)' });
    assert.doesNotMatch(sent.html, /<script|<img|<b>/);
    assert.match(sent.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(sent.html, /1 May 2027<br>next/);
    assert.equal((sent.html.match(/<a /g) ?? []).length, 1);
    assert.match(sent.html, /<a href="https:\/\/app\.test\/x#token=a"/);
    assert.doesNotMatch(sent.subject, /[\r\n]/);
    assert.ok(sent.text.includes("{{action.url}} [a](https://evil.test)"), "a value is put in once and not read again");
    assert.throws(() => renderSystemEmail(text, { ...values, "action.url": "javascript:alert(1)" }), /http or https/);
  });

  await t.test("a long hostile text is judged quickly", () => {
    const started = Date.now();
    for (const piece of ["[", "{{", "[a](", "\n \n", "{{a", "[a]({{ "]) systemEmailIssues(email, { subject, body: piece.repeat(5000 / piece.length) });
    assert.ok(Date.now() - started < 500, `${Date.now() - started} ms`);
  });
});

test("TC-OPS-016 system emails", async (t) => {
  const lines = [];
  logTo({ write: (line) => void lines.push(line) });
  t.after(() => logTo(process.stdout));
  const stack = await startConsole(t, "folio_operator_emails_test", { mail: true });
  const { app, admin, appRole, operator, entries, mail, liftLimits, cleanup } = stack;
  const crm = await client(await app.getUrl());
  const lena = await operator("Operations Admin", "Lena Hartmann");
  const viewer = await operator("Read-only Admin");
  const biller = await operator("Billing Admin");
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 100 });
  cleanup.push(() => worker.close());

  const send = async (who, method, rest = "", body = undefined, key = "password-reset") => {
    await liftLimits();
    return who.call(method, `system-emails${key ? "/{emailKey}" : ""}${rest}`, { path: `system-emails${key ? `/${key}` : ""}${rest}`, body });
  };
  const good = (res) => {
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error;
  };
  const get = async (key) => good(await send(viewer, "GET", "", undefined, key));
  const listed = async (key) => good(await send(viewer, "GET", "", undefined, "")).find((email) => email.key === key);
  const text = (subject, extra = "") => ({ subject, body: `Choose a new password.${extra}\n\n[Choose a password]({{action.url}})` });
  const save = async (content, key, who = lena) => send(who, "PUT", "/draft", { version: (await get(key)).version, ...content }, key);
  const publish = async (note, key) => send(lena, "POST", "/publish", { version: (await get(key)).version, note }, key);
  const newest = async (to, after) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = await mail.messages(to);
      if (found.length > after) return found[0];
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`No email reached ${to}.`);
  };
  /** A real email of Folio: somebody asks for a new password. */
  const people = [];
  const reset = async () => {
    // Only the counter of requests from this address; the worker's queues stay.
    const { stdout } = await stack.redisCommand("--scan", "--pattern", "auth:*");
    const counters = stdout.split(/\r?\n/).filter(Boolean);
    if (counters.length) await stack.redisCommand("del", ...counters);
    const person = await stack.user(`Person ${people.length}`);
    people.push(person);
    assert.equal((await crm("POST", "/api/v1/auth/forgot-password", { body: { email: person.email } })).status, 202);
    return newest(person.email, 0);
  };

  await t.test("the list has every email Folio sends to customers, with the text of the code", async () => {
    const all = good(await send(viewer, "GET", "", undefined, ""));
    assert.deepEqual(all.map(({ key }) => key).sort(), [
      "booking-canceled", "email-verification", "erasure-requested", "invoice-copy", "meeting-booked", "meeting-canceled", "meeting-changed", "meeting-invitation", "password-reset", "payment-failed", "read-only-soon", "recovery-code-used", "smaller-plan", "support-access-request", "support-answer", "task-reminder", "trial-ending", "workspace-erased", "workspace-invitation",
    ]);
    for (const email of all) assert.deepEqual([email.publishedNumber, email.publishedAt, email.hasDraft, email.usable], [0, null, false, true], email.key);
    const email = await get();
    assert.deepEqual([email.version, email.sent.number, email.draft, email.versions], [0, 0, null, []]);
    assert.deepEqual(email.standard, { subject: "Reset your Folio CRM password", body: "Choose a new password within 30 minutes.\n\n[Reset your password]({{action.url}})\n\nIf you did not request this change, ignore this email." });
    assert.equal((await reset()).Subject, "Reset your Folio CRM password");
  });

  await t.test("who may do what", async () => {
    refused(await send(biller, "GET"), 403, "OPERATOR_FORBIDDEN");
    refused(await send(biller, "POST", "/preview", text("S")), 403, "OPERATOR_FORBIDDEN");
    good(await send(viewer, "POST", "/preview", text("S")));
    for (const [method, rest, body] of [
      ["PUT", "/draft", { version: 0, ...text("S") }], ["POST", "/discard-draft", { version: 0 }], ["POST", "/publish", { version: 0, note: "Note" }], ["POST", "/restore", { version: 0, number: 0 }], ["POST", "/test", { version: 0 }],
    ]) refused(await send(viewer, method, rest, body), 403, "OPERATOR_FORBIDDEN");
    for (const key of ["no-such-email", "constructor", "UPPER", "a".repeat(51)]) assert.equal((await send(lena, "GET", "", undefined, key)).status, 404, key);
    assert.equal((await get()).version, 0, "nothing was changed");
  });

  await t.test("input that is wrong is a 400 that names the field", async () => {
    for (const [body, field] of [
      [{ version: 0, subject: " ", body: "B" }, "subject"],
      [{ version: 0, subject: "x".repeat(151), body: "B" }, "subject"],
      [{ version: 0, subject: "a\nb", body: "B" }, "subject"],
      [{ version: 0, subject: "S", body: "" }, "body"],
      [{ version: 0, subject: "S", body: "x".repeat(5001) }, "body"],
      [{ version: 0, subject: "S", body: "a\u0000b" }, "body"],
      [{ version: -1, subject: "S", body: "B" }, "version"],
      [{ subject: "S", body: "B" }, "version"],
    ]) assert.ok(refused(await send(lena, "PUT", "/draft", body), 400, "INVALID_INPUT").details[field], JSON.stringify(body).slice(0, 60));
    refused(await send(lena, "PUT", "/draft", { version: 0, ...text("S"), to: "x@evil.test" }), 400, "INVALID_INPUT");
    for (const note of ["", "  ", "x".repeat(121), "a\nb"]) refused(await send(lena, "POST", "/publish", { version: 0, note }), 400, "INVALID_INPUT");
  });

  await t.test("the longest subject and text are kept", async () => {
    const longest = { subject: "é".repeat(150), body: `${"ü".repeat(4960)}\n\n[Go]({{action.url}})` };
    assert.equal(good(await save(longest, "email-verification")).draft.body, longest.body);
    good(await send(lena, "POST", "/discard-draft", { version: (await get("email-verification")).version }, "email-verification"));
  });

  await t.test("AC-OPS-077: a draft may have issues, but is neither published nor sent as a test", async () => {
    const saved = good(await save({ subject: "Hi {{user.name}}", body: "No link" }));
    assert.deepEqual(saved.draft.issues.map(({ field }) => field), ["subject", "body"]);
    assert.equal(saved.draft.savedBy, "Lena Hartmann");
    const { details } = refused(await publish("Try it"), 409, "EMAIL_NOT_READY");
    assert.match(details.subject, /user\.name/);
    assert.match(details.body, /needs its link/);
    refused(await send(lena, "POST", "/test", { version: saved.version }), 409, "EMAIL_NOT_READY");
    assert.equal((await get()).versions.length, 0);
    assert.equal((await reset()).Subject, "Reset your Folio CRM password");
    assert.equal((await entries("action = 'email.publish' and result <> 'SUCCESS' and resource_id = 'password-reset'")).length, 1);
  });

  await t.test("the preview shows sample values and issues, and changes nothing", async () => {
    const before = await get("workspace-invitation");
    const shown = good(await send(viewer, "POST", "/preview", { subject: "{{inviter.name}} <b>", body: "{{nope}} in {{workspace.name}}" }, "workspace-invitation"));
    assert.equal(shown.subject, "Liam Rossi <b>");
    assert.deepEqual(shown.blocks, [{ text: "{{nope}} in Northwind Studio", link: false }]);
    assert.match(shown.issues[0].message, /nope/);
    assert.deepEqual(good(await send(viewer, "POST", "/preview", { subject: "", body: "" })).issues.length, 2);
    assert.deepEqual(await get("workspace-invitation"), before);
  });

  await t.test("AC-OPS-078: the next email says what was published, and only that", async () => {
    good(await save(text("Time for a new password")));
    assert.equal((await reset()).Subject, "Reset your Folio CRM password", "a draft is not sent");
    const published = good(await publish("Shorter"));
    assert.deepEqual([published.sent.number, published.draft, published.versions[0].note, published.versions[0].publishedBy], [1, null, "Shorter", "Lena Hartmann"]);
    const sent = await reset();
    assert.equal(sent.Subject, "Time for a new password");
    assert.match(sent.Text, /^Choose a new password\.\r?\n\r?\nChoose a password: http:\/\/\S+\/reset-password#token=[\w-]{43}/);
    const row = await listed("password-reset");
    assert.deepEqual([row.subject, row.publishedNumber, row.publishedBy, row.hasDraft], ["Time for a new password", 1, "Lena Hartmann", false]);
    const [entry] = await entries("action = 'email.publish' and result = 'SUCCESS'");
    assert.deepEqual([entry.resource_id, entry.before.version, entry.after.version, entry.details.note], ["password-reset", 0, 1, "Shorter"]);
    refused(await publish("Again"), 409, "NO_DRAFT");
    good(await save(text("Time for a new password")));
    refused(await publish("Again"), 409, "NOTHING_CHANGED");
  });

  await t.test("AC-OPS-078: restoring makes a draft and sends nothing", async () => {
    good(await save(text("Second")));
    good(await publish("Second text"));
    const waiting = async () => Number((await admin.query("select count(*) from outbox_events where type like 'operator-console.system%'")).rows[0].count);
    const events = await waiting();
    const restored = good(await send(lena, "POST", "/restore", { version: (await get()).version, number: 1 }));
    assert.deepEqual([restored.draft.subject, restored.sent.subject, restored.versions.length], ["Time for a new password", "Second", 2]);
    assert.equal(await waiting(), events);
    assert.equal((await reset()).Subject, "Second");
    const standard = good(await send(lena, "POST", "/restore", { version: restored.version, number: 0 }));
    assert.deepEqual({ subject: standard.draft.subject, body: standard.draft.body }, standard.standard);
    refused(await send(lena, "POST", "/restore", { version: standard.version, number: 9 }), 409, "VERSION_NOT_FOUND");
    good(await send(lena, "POST", "/discard-draft", { version: standard.version }));
    refused(await send(lena, "POST", "/discard-draft", { version: (await get()).version }), 409, "NO_DRAFT");
  });

  await t.test("two people at once: one wins, the other is told", async () => {
    const { version } = await get("trial-ending");
    const { standard } = await get("trial-ending");
    const both = await Promise.all(["One", "Two"].map((subject) => send(lena, "PUT", "/draft", { version, subject, body: standard.body }, "trial-ending")));
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    refused(both.find(({ status }) => status === 409), 409, "VERSION_CONFLICT");
    const seen = (await get("trial-ending")).version;
    const twice = await Promise.all([1, 2].map(() => send(lena, "POST", "/publish", { version: seen, note: "Twice" }, "trial-ending")));
    assert.deepEqual(twice.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await get("trial-ending")).versions.length, 1);
    for (const [rest, more] of [["/discard-draft", {}], ["/publish", { note: "Old" }], ["/restore", { number: 0 }], ["/test", {}]]) refused(await send(lena, "POST", rest, { version, ...more }, "trial-ending"), 409, "VERSION_CONFLICT");
  });

  await t.test("AC-OPS-079: a test goes only to the operator's own address", async () => {
    good(await save({ subject: "{{inviter.name}} asks you in", body: 'Join "{{workspace.name}}".\n\n[Join]({{action.url}})' }, "workspace-invitation"));
    const { version } = await get("workspace-invitation");
    refused(await send(lena, "POST", "/test", { version, to: "someone@else.test" }, "workspace-invitation"), 400, "INVALID_INPUT");
    assert.deepEqual(good(await send(lena, "POST", "/test", { version }, "workspace-invitation")), { to: lena.email });
    const sent = await newest(lena.email, 0);
    assert.equal(sent.Subject, "[Test] Liam Rossi asks you in");
    assert.deepEqual([sent.To.map(({ Address }) => Address), sent.Cc, sent.Bcc], [[lena.email], [], []]);
    assert.match(sent.Text, /Join "Northwind Studio"/);
    assert.doesNotMatch(sent.Text, /token=/);
    // Without a draft it is the published text.
    good(await send(lena, "POST", "/test", { version: (await get("payment-failed")).version }, "payment-failed"));
    assert.equal((await newest(lena.email, 1)).Subject, "[Test] A payment for your Folio CRM workspace failed");
    assert.equal((await entries("action = 'email.send-test' and result = 'SUCCESS'")).length, 2);
  });

  await t.test("a test for someone suspended meanwhile is not sent", async () => {
    const gone = await operator("Operations Admin", "Gone Soon");
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [gone.id]);
    await admin.query("insert into outbox_events (type, version, payload, actor_kind) values ('operator-console.system-email-test-requested', 1, jsonb_build_object('operatorId', $1::text, 'key', 'payment-failed'), 'SYSTEM')", [gone.id]);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if ((await admin.query("select 1 from processed_events p join outbox_events o on o.id = p.event_id where o.payload->>'operatorId' = $1", [gone.id])).rowCount) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal((await mail.messages(gone.email)).length, 0);
  });

  await t.test("AC-OPS-080: a published text that no longer fits is not used, and the console says so", async () => {
    // As after a release in which the email lost one of its variables.
    await admin.query("insert into system_email_versions (key, number, subject, body, note, published_by) values ('password-reset', 3, 'Hello {{user.old}}', 'Text without a link', 'From before', $1)", [lena.id]);
    lines.length = 0;
    const sent = await reset();
    assert.equal(sent.Subject, "Reset your Folio CRM password");
    assert.match(sent.Text, /reset-password#token=/);
    const logged = lines.find((line) => line.includes("SYSTEM_EMAIL_UNUSABLE"));
    assert.ok(logged?.includes("password-reset"));
    assert.doesNotMatch(lines.join(""), new RegExp(people.at(-1).email));
    const row = await listed("password-reset");
    assert.deepEqual([row.usable, row.subject, row.publishedNumber], [false, "Reset your Folio CRM password", 3]);
    const email = await get();
    assert.deepEqual([email.sent.number, email.issues.length], [0, 2]);
    good(await save(text("Repaired")));
    const repaired = good(await publish("Repaired"));
    assert.deepEqual([repaired.sent.number, repaired.issues], [4, []]);
    assert.equal((await reset()).Subject, "Repaired");
  });

  await t.test("the application reads what is published and nothing else; versions never change", async () => {
    const tries = async (query) => appRole.query(query).then(() => "done", ({ code }) => code);
    assert.equal(await tries("select key, number, subject, body from system_email_versions"), "done");
    for (const query of [
      "select * from system_email_templates", "select published_by from system_email_versions", "update system_email_versions set subject = 'x'", "delete from system_email_versions",
      "insert into system_email_versions (key, number, subject, body, note, published_by) values ('password-reset', 99, 'a', 'b', 'c', gen_random_uuid())",
    ]) assert.equal(await tries(query), "42501", query);
  });
});
