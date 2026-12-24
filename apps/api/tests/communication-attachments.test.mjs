import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { AttachmentTooLarge } from "../dist/communication/adapters.js";
import { Attachments } from "../dist/communication/attachments.js";
import { mailPayload, normalizeMail } from "../dist/communication/mail.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { FileIntake } from "../dist/files/public.js";
import { FileSettling } from "../dist/files/settling.js";
import { GrantRefused, ProviderThrottled, ProviderUnavailable } from "../dist/integrations/public.js";
import { Entitlements, EventConsumer } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { fakeScanner, samples } from "./file-samples.mjs";
import { client, startStack, validateResponse } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  connect: `${W}/channel-accounts/connect`,
  accounts: `${W}/channel-accounts`,
  sending: `${W}/channel-accounts/sending`,
  pause: `${W}/channel-accounts/{accountId}/pause`,
  resume: `${W}/channel-accounts/{accountId}/resume`,
  inboxes: `${W}/inboxes`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  start: `${W}/conversations`,
  one: `${W}/conversations/{conversationId}`,
  reply: `${W}/conversations/{conversationId}/messages`,
  sendAgain: `${W}/messages/{messageId}/retry`,
  contacts: `${W}/contacts`,
  files: `${W}/{parentType}/{parentId}/files`,
  file: `${W}/files/{fileId}`,
  content: `${W}/files/{fileId}/content`,
  attachments: `${W}/email-attachments`,
  copy: `${W}/email-attachments/from-file`,
  attachment: `${W}/email-attachments/{attachmentId}`,
  retry: `${W}/email-attachments/{attachmentId}/retry`,
};
const MIB = 1024 * 1024;

test("the files of a received email are bounded before they are kept", () => {
  const base = { externalId: "m", from: { address: "a@x.test" }, to: [], cc: [], subject: "S", sentAt: new Date().toISOString(), text: "T", sent: false };
  const names = (attachments) => normalizeMail({ ...base, attachments }).attachments?.map((file) => file.name);
  const file = (name, change = {}) => ({ externalId: "1", name, size: 1, ...change });
  const reversed = "evil\u202Efdp.exe";
  assert.deepEqual(names([file("C:\\docs\\Offer.pdf"), file("../../etc/passwd"), file(reversed), file("a\u0000b\r\n.txt"), file("")]), ["Offer.pdf", "passwd", "evilfdp.exe", "ab.txt", "Attachment"]);
  const [long] = names([file(`${"ü".repeat(400)}.docx`)]);
  assert.deepEqual([Array.from(long).length, long.endsWith("ü.docx")], [200, true], "a cut name keeps its ending");
  assert.equal(names([file("x.txt", { externalId: "" })]), undefined);
  assert.equal(names([file("x.txt", { externalId: "i".repeat(1025) })]), undefined);
  assert.equal(names(Array.from({ length: 80 }, () => file("x.txt"))).length, 50);
  assert.deepEqual(normalizeMail({ ...base, attachments: [file("x.txt", { size: -5 }), file("x.txt", { size: Number.NaN }), file("x.txt", { size: 1.5 })] }).attachments.map((entry) => entry.size), [0, 0, 0]);
  assert.equal(normalizeMail({ ...base, attachments: "ASK" }).attachments, undefined);
  const large = normalizeMail({
    ...base,
    text: "x".repeat(190_000),
    to: Array.from({ length: 250 }, (_, i) => ({ address: `${"p".repeat(60)}${i}@${"d".repeat(180)}.test` })),
    cc: Array.from({ length: 250 }, (_, i) => ({ address: `${"c".repeat(60)}${i}@${"d".repeat(180)}.test` })),
    attachments: Array.from({ length: 50 }, (_, i) => file(`${"日".repeat(190)}${i}.pdf`, { externalId: "i".repeat(1024) })),
  });
  const kept = JSON.parse(mailPayload(large).toString());
  assert.ok(mailPayload(large).length <= 262_144);
  assert.equal(kept.attachments.length, 50, "the files stay when the text can go instead");
});

// TC-COM-009 (AC-COM-022) Integration against PostgreSQL, Redis, a real folder, a fake mailbox and a stand-in for ClamAV:
// received files are fetched, checked and offered only when clean; sent ones are drafts of their author, then the email's.
test("TC-COM-009 AC-COM-022 files of emails", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-mail-files-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "2", FILE_WORKSPACE_MIB: "6" };
  Object.assign(process.env, settings, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1", FAKEMAIL_APP_ID: "fake-app", FAKEMAIL_WEBHOOK_SECRET: FAKEMAIL_SECRET });
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_mail_files_test");
  cleanup.push(
    () => rmSync(blobDir, { recursive: true, force: true }),
    () => scanner.close(),
    () => {
      for (const name of Object.keys(settings)) delete process.env[name];
    },
  );
  const fake = fakeMailbox();
  const { inbound, outbound } = fake;
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const attachments = app.get(Attachments);
  const settling = app.get(FileSettling);
  const sync = app.get(MailboxSync);
  const sender = app.get(Sending);
  const consumer = app.get(EventConsumer);

  const [owner, ada, rae, tom, outsider] = [await user("Olga Owner"), await user("Ada Admin"), await user("Rae Rep"), await user("Tom Rep"), await user("Otis Out")];
  const ws = await workspace("Lantern Bay", [{ user: owner, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: rae, role: "REP" }, { user: tom, role: "REP" }]);
  const other = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [, , raeId, tomId] = ws.memberships;
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const refused = (res, status, code, label = "") => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], `${label} ${JSON.stringify(res.body)}`);
    return res.body.error;
  };
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const drain = async () => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id)");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };
  const receive = async (account, ...mails) => {
    fake.box(account.address).push(...mails);
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
    await drain();
  };
  const connect = async (as, kind, code) => {
    const started = ok(await call("POST", T.connect, { path: path(T.connect), as, body: { provider: "fakemail", kind } }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code })}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    return ok(await call("GET", T.accounts, { path: path(T.accounts), as })).find((entry) => entry.address === `${code}@lanternbay.test`);
  };
  const form = (name, bytes) => {
    const data = new FormData();
    data.append("file", new Blob([bytes]), name);
    return data;
  };
  const upload = (as, name = "Offer.pdf", bytes = samples.pdf) => call("POST", T.attachments, { path: path(T.attachments), as, body: form(name, bytes) });
  const at = (as, method, template, attachmentId) => call(method, template, { path: path(template, { attachmentId }), as });
  const look = async (as, attachmentId) => ok(await at(as, "GET", T.attachment, attachmentId));
  const download = async (as, fileId) => {
    const res = await fetch(`${base}${path(T.content, { fileId })}`, { headers: { Cookie: as.cookie } });
    if (res.status === 200) return { status: 200, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    const body = await res.json();
    validateResponse("GET", T.content, res.status, body);
    return { status: res.status, body };
  };
  const scanAll = async () => {
    const { rows } = await admin.query("select id, workspace_id from files where scan_status = 'PENDING'");
    for (const row of rows) await settling.scan({ workspaceId: row.workspace_id, id: row.id }).catch(() => {});
  };
  const ready = async (as, name, bytes) => {
    const draft = ok(await upload(as, name, bytes), 201);
    await scanAll();
    return draft.id;
  };
  const row = (id) => one("select * from message_attachments where id = $1", [id]);
  const rowsOf = async (externalId) => (await admin.query("select a.* from message_attachments a join messages m on m.id = a.message_id where m.external_message_id = $1 order by a.position", [externalId])).rows;
  const fetchOne = (id, workspaceId = ws.id) => attachments.fetch({ workspaceId, id });
  const stored = () => {
    const dir = join(blobDir, "workspaces", ws.id);
    return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length : 0;
  };
  const conversationOf = async (externalId) => (await one("select conversation_id from messages where external_message_id = $1", [externalId])).conversation_id;
  const viewOf = async (as, conversationId, externalId) => {
    const detail = ok(await call("GET", T.one, { path: path(T.one, { conversationId }), as }));
    const { id } = await one("select id from messages where external_message_id = $1", [externalId]);
    return detail.messages.find((message) => message.id === id).attachments;
  };
  /** An email from Mei with these files, stored, and its rows. */
  const withFiles = async (account, files, change = {}) => {
    const mail = fake.mail({
      from: { address: "mei@harborline.test" },
      to: [{ address: account.address }],
      threadId: "t-1",
      attachments: files.map(({ name, size, content }, index) => ({ externalId: `f${index}`, name, size: size ?? content?.length ?? 1 })),
      ...change,
    });
    for (const [index, { content, answer }] of files.entries()) inbound.contents.set(`${mail.externalId}/f${index}`, answer ?? content ?? null);
    await receive(account, mail);
    return { mail, rows: await rowsOf(mail.externalId), conversationId: await conversationOf(mail.externalId).catch(() => null) };
  };
  const clear = async () => {
    await admin.query("delete from message_attachments");
    await admin.query("update files set scan_status = 'PENDING_DELETE'");
    await settling.sweep();
    assert.equal(stored(), 0);
  };

  const shared = await connect(owner, "SHARED", "sales");
  const personal = await connect(rae, "PERSONAL", "rae");
  const inbox = ok(await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Sales" } }), 201);
  const fed = ok(await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, channelAccountIds: [shared.id] } }));
  ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: fed.version, membershipIds: [raeId] } }));
  const mei = ok(await call("POST", T.contacts, { path: path(T.contacts), as: rae, body: { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test" } }), 201);
  const letter = (change = {}) => ({ fromAccountId: shared.id, to: ["mei@harborline.test"], body: "See the files.", ...change });
  const post = (as, template, values, body, key = randomUUID()) => call("POST", template, { path: path(template, values), as, body, headers: { "Idempotency-Key": key } });

  let conversationId;
  await t.test("a received file waits, is fetched and checked, and downloads only when it is clean", async () => {
    const found = await withFiles(shared, [{ name: "Größe.pdf", content: samples.pdf }, { name: "photo.png", content: samples.png }]);
    conversationId = found.conversationId;
    const id = found.mail.externalId;
    assert.deepEqual((await viewOf(rae, conversationId, id)).map((file) => [file.name, file.size, file.status, file.fileId, file.canRetry, file.canDelete]), [
      ["Größe.pdf", samples.pdf.length, "WAITING", null, false, false],
      ["photo.png", samples.png.length, "WAITING", null, false, false],
    ]);
    const [pdf] = found.rows;
    await fetchOne(pdf.id);
    const checking = await look(rae, pdf.id);
    assert.deepEqual([checking.status, checking.fileId], ["CHECKING", null], "no address of the file yet");
    const { file_id: fileId } = await row(pdf.id);
    refused(await download(rae, fileId), 409, "FILE_NOT_CLEAN");
    await scanAll();
    const clean = await look(rae, pdf.id);
    assert.deepEqual([clean.status, clean.fileId], ["READY", fileId]);
    const got = await download(rae, fileId);
    assert.deepEqual(got.bytes, samples.pdf);
    assert.match(got.headers.get("content-disposition"), /^attachment; /);
    assert.equal(got.headers.get("x-content-type-options"), "nosniff");
    const file = await one("select parent_type, parent_id, origin, uploaded_by_membership_id from files where id = $1", [fileId]);
    assert.deepEqual(file, { parent_type: "MESSAGE", parent_id: pdf.id, origin: "RECEIVED", uploaded_by_membership_id: null });
    assert.equal(await count("select count(*) from audit_logs where entity_id = $1", [fileId]), 0, "nobody did this");
    const fetched = inbound.fetched.length;
    await fetchOne(pdf.id);
    assert.equal(inbound.fetched.length, fetched, "a repeated job fetches nothing");
  });

  await t.test("a file is seen by whoever sees the conversation, and by nobody else", async () => {
    const [{ id, file_id: fileId }] = await rowsOf((await one("select external_message_id e from messages where conversation_id = $1", [conversationId])).e);
    for (const as of [tom, outsider]) {
      refused(await at(as, "GET", T.attachment, id), 404, "NOT_FOUND", as.name);
      refused(await at(as, "DELETE", T.attachment, id), 404, "NOT_FOUND", as.name);
      refused(await at(as, "POST", T.retry, id), 404, "NOT_FOUND", as.name);
      refused(await download(as, fileId), 404, "NOT_FOUND", as.name);
      refused(await call("POST", T.copy, { path: path(T.copy), as, body: { fileId } }), 404, "NOT_FOUND", as.name);
    }
    const elsewhere = await fetch(`${base}${path(T.content, { fileId, workspaceId: other.id }).replace(ws.id, other.id)}`, { headers: { Cookie: outsider.cookie } });
    assert.equal(elsewhere.status, 404, "nor through another workspace");
    assert.equal((await look(owner, id)).status, "READY", "an Owner sees shared mailboxes");
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [raeId]);
    refused(await at(rae, "DELETE", T.attachment, id), 403, "FORBIDDEN", "a member reads, but does not delete");
    refused(await call("DELETE", T.file, { path: `${path(T.file, { fileId })}?expectedVersion=1`, as: rae }), 403, "FORBIDDEN", "nor through Files");
    refused(await call("PATCH", T.file, { path: path(T.file, { fileId }), as: ada, body: { name: "Other.pdf", expectedVersion: 1 } }), 409, "RECORD_ARCHIVED", "an email does not change");
  });

  await t.test("private mail: its files are never asked for, listed or stored", async () => {
    const before = [inbound.listed.length, inbound.fetched.length, await count("select count(*) from message_attachments")];
    const mail = fake.mail({ from: { address: "doctor@clinic.test" }, to: [{ address: personal.address }], attachments: "ASK" });
    inbound.files.set(mail.externalId, [{ externalId: "secret", name: "Results.pdf", size: 9 }]);
    const named = fake.mail({ from: { address: "bank@bank.test" }, to: [{ address: personal.address }], attachments: [{ externalId: "x", name: "Statement.pdf", size: 9 }] });
    await receive(personal, mail, named);
    assert.deepEqual([inbound.listed.length, inbound.fetched.length, await count("select count(*) from message_attachments")], before);
    assert.equal(await count("select count(*) from inbound_deliveries where convert_from(payload, 'UTF8') ~ 'Results|Statement'"), 0);
    const kept = fake.mail({ from: { address: "mei@harborline.test" }, to: [{ address: personal.address }], attachments: "ASK" });
    inbound.files.set(kept.externalId, [{ externalId: "f0", name: "Plan.pdf", size: 9 }]);
    await receive(personal, kept);
    assert.equal(inbound.listed.at(-1), kept.externalId);
    assert.deepEqual((await rowsOf(kept.externalId)).map((entry) => entry.name), ["Plan.pdf"]);
    const asked = inbound.listed.length;
    await admin.query("update channel_sync_states set cursor = null");
    await sync.sync({ workspaceId: ws.id, accountId: personal.id });
    assert.equal(inbound.listed.length, asked, "a message already stored is not asked about again");
  });

  await t.test("what Folio does not keep says so: type, size, malware, no longer there", async () => {
    const { rows, mail, conversationId: at0 } = await withFiles(shared, [
      { name: "setup.exe", content: Buffer.from("MZ") },
      { name: "noending", content: Buffer.from("x") },
      { name: "fake.pdf", content: Buffer.from("MZ not a pdf") },
      { name: "said-large.pdf", size: 3 * MIB, content: samples.pdf },
      { name: "is-large.txt", size: 10, content: Buffer.alloc(2 * MIB + 1, 97) },
      { name: "too-large-to-read.pdf", answer: () => Promise.reject(new AttachmentTooLarge("large")) },
      { name: "gone.pdf" },
      { name: "virus.txt", content: Buffer.from("MALWARE") },
      { name: "empty.txt", content: Buffer.alloc(0) },
    ]);
    const before = stored();
    for (const entry of rows) await fetchOne(entry.id);
    await scanAll();
    const views = await viewOf(rae, at0, mail.externalId);
    assert.deepEqual(Object.fromEntries(views.map((file) => [file.name, file.status])), {
      "setup.exe": "REFUSED", noending: "REFUSED", "fake.pdf": "REFUSED", "said-large.pdf": "TOO_LARGE", "is-large.txt": "TOO_LARGE",
      "too-large-to-read.pdf": "TOO_LARGE", "gone.pdf": "FAILED", "virus.txt": "BLOCKED", "empty.txt": views.at(-1).status,
    });
    assert.ok(["READY", "REFUSED"].includes(views.at(-1).status), views.at(-1).status);
    assert.ok(views.every((file) => (file.fileId !== null) === (file.status === "READY")));
    assert.deepEqual(views.filter((file) => file.canRetry).map((file) => file.name), ["gone.pdf"]);
    const deletable = (await viewOf(ada, at0, mail.externalId)).filter((file) => file.canDelete);
    assert.ok(deletable.every((file) => file.status === "READY"), "an Admin deletes only what is still kept");
    const fetched = inbound.fetched.filter((key) => key.startsWith(`${mail.externalId}/`));
    assert.deepEqual(fetched.map((key) => key.split("/")[1]), ["f2", "f4", "f5", "f6", "f7", "f8"], "a wrong name or size is not even downloaded");
    assert.equal(stored(), before + (views.at(-1).status === "READY" ? 1 : 0), "no bytes of a refused file stay");
    refused(await at(rae, "POST", T.retry, rows[0].id), 409, "ATTACHMENT_NOT_FAILED");
  });

  await t.test("a failure that may pass is tried again, longer apart, and a member can ask once more", async () => {
    const { rows: [entry], mail } = await withFiles(shared, [{ name: "plan.pdf", answer: () => Promise.reject(new ProviderUnavailable("down")) }]);
    const waits = [];
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await fetchOne(entry.id);
      const now = await one("select state, attempts, round(extract(epoch from next_attempt_at - now()) / 60)::int as minutes from message_attachments where id = $1", [entry.id]);
      assert.deepEqual([now.state, now.attempts], ["WAITING", attempt]);
      waits.push(now.minutes);
    }
    assert.deepEqual(waits, [5, 10, 20, 40]);
    await fetchOne(entry.id);
    const failed = await look(rae, entry.id);
    assert.deepEqual([failed.status, failed.canRetry], ["FAILED", true]);
    inbound.contents.set(`${mail.externalId}/f0`, samples.pdf);
    const again = ok(await at(rae, "POST", T.retry, entry.id), 202);
    assert.deepEqual([again.status, again.canRetry], ["WAITING", false]);
    refused(await at(rae, "POST", T.retry, entry.id), 409, "ATTACHMENT_NOT_FAILED", "once is enough");
    await fetchOne(entry.id);
    await scanAll();
    assert.equal((await look(rae, entry.id)).status, "READY");
  });

  await t.test("a failed malware check is repeated with a fresh copy, and the old one goes", async () => {
    const { rows: [entry] } = await withFiles(shared, [{ name: "plan.pdf", content: samples.pdf }]);
    await fetchOne(entry.id);
    const { file_id: first } = await row(entry.id);
    scanner.mode = "refuse";
    for (let i = 0; i < 5; i += 1) await scanAll();
    scanner.mode = "scan";
    assert.deepEqual([(await look(rae, entry.id)).status, (await look(rae, entry.id)).canRetry], ["FAILED", true]);
    ok(await at(rae, "POST", T.retry, entry.id), 202);
    assert.equal(await count("select count(*) from files where id = $1", [first]), 0);
    await fetchOne(entry.id);
    await scanAll();
    assert.equal((await look(rae, entry.id)).status, "READY");
  });

  await t.test("waiting costs no attempt: a slow provider, a paused mailbox, a refused grant, a locked workspace", async () => {
    const { rows: [entry], mail } = await withFiles(shared, [{ name: "plan.pdf", answer: () => Promise.reject(new ProviderThrottled("slow down")) }]);
    const waiting = async (why) => {
      const now = await one("select state, attempts, next_attempt_at > now() + interval '4 minutes' as later from message_attachments where id = $1", [entry.id]);
      assert.deepEqual(now, { state: "WAITING", attempts: 0, later: true }, why);
      await admin.query("update message_attachments set next_attempt_at = now() where id = $1", [entry.id]);
    };
    await fetchOne(entry.id);
    await waiting("throttled");
    inbound.contents.set(`${mail.externalId}/f0`, samples.pdf);
    const version = async () => (await one("select version from channel_accounts where id = $1", [shared.id])).version;
    ok(await call("POST", T.pause, { path: path(T.pause, { accountId: shared.id }), as: owner, body: { expectedVersion: await version() } }));
    const calls = inbound.fetched.length;
    await fetchOne(entry.id);
    await waiting("paused");
    ok(await call("POST", T.resume, { path: path(T.resume, { accountId: shared.id }), as: owner, body: { expectedVersion: await version() } }));
    const entitlements = app.get(Entitlements);
    const original = entitlements.isLocked;
    entitlements.isLocked = async (id) => id === ws.id;
    await fetchOne(entry.id);
    entitlements.isLocked = original;
    await waiting("locked");
    assert.equal(inbound.fetched.length, calls, "nothing was read meanwhile");
    inbound.contents.set(`${mail.externalId}/f0`, () => Promise.reject(new GrantRefused("revoked")));
    await fetchOne(entry.id);
    await waiting("the grant was refused");
    const connection = await one("select c.id, c.status from integration_connections c join channel_accounts a on a.connection_id = c.id where a.id = $1", [shared.id]);
    assert.notEqual(connection.status, "ACTIVE", "the member is asked to sign in again");
    inbound.contents.set(`${mail.externalId}/f0`, samples.pdf);
    await fetchOne(entry.id);
    await waiting("until they did");
    await admin.query("update integration_connections set status = 'ACTIVE' where id = $1", [connection.id]);
    await fetchOne(entry.id);
    assert.equal((await row(entry.id)).state, "STORED");
  });

  await t.test("a file waits for room; one of a disconnected mailbox fails", async () => {
    await clear();
    const filler = await ready(rae, "filler.txt", Buffer.alloc(2 * MIB, 97));
    await ready(rae, "filler2.txt", Buffer.alloc(2 * MIB, 97));
    await ready(rae, "filler3.txt", Buffer.alloc(2 * MIB - 100, 97));
    const { rows: [entry, second] } = await withFiles(shared, [{ name: "plan.txt", content: Buffer.alloc(200, 97) }, { name: "late.txt", content: Buffer.from("x") }]);
    await fetchOne(entry.id);
    assert.deepEqual([(await look(rae, entry.id)).status, (await look(rae, entry.id)).canRetry], ["NO_ROOM", true]);
    refused(await upload(rae, "more.txt", Buffer.alloc(200, 97)), 409, "QUOTA_EXCEEDED");
    ok(await at(rae, "DELETE", T.attachment, filler), 204);
    ok(await at(rae, "POST", T.retry, entry.id), 202);
    await fetchOne(entry.id);
    assert.equal((await row(entry.id)).state, "STORED");
    await admin.query("update channel_accounts set status = 'DISCONNECTED' where id = $1", [shared.id]);
    await fetchOne(second.id);
    assert.equal((await row(second.id)).state, "FAILED");
    await admin.query("update channel_accounts set status = 'ACTIVE' where id = $1", [shared.id]);
    await clear();
  });

  await t.test("two runs of one fetch keep one file; a message deleted meanwhile keeps none", async () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const { rows: [entry] } = await withFiles(shared, [{ name: "plan.pdf", answer: () => held.then(() => samples.pdf) }]);
    const runs = [fetchOne(entry.id), fetchOne(entry.id)];
    release();
    await Promise.all(runs);
    assert.equal(await count("select count(*) from files where parent_id = $1", [entry.id]), 1);
    assert.equal(stored(), 1);
    let answer;
    const slow = new Promise((resolve) => {
      answer = resolve;
    });
    const { rows: [gone], mail } = await withFiles(shared, [{ name: "plan.pdf", answer: () => slow.then(() => samples.pdf) }]);
    const run = fetchOne(gone.id);
    await admin.query("delete from messages where external_message_id = $1", [mail.externalId]);
    answer();
    await run;
    assert.equal(stored(), 1, "its bytes are dropped");
    assert.equal(await count("select count(*) from files where parent_id = $1", [gone.id]), 0);
  });

  await t.test("the sweep finds what is due in every workspace, and nothing else", async () => {
    await clear();
    const { rows: [due, later] } = await withFiles(shared, [{ name: "a.pdf", content: samples.pdf }, { name: "b.pdf", content: samples.pdf }]);
    await admin.query("update message_attachments set next_attempt_at = now() - interval '1 second' where id = $1", [due.id]);
    await appRole.query("begin");
    await appRole.query("select set_config('app.system_job', 'mail-attachments', true)");
    const { rows: seen } = await appRole.query("select id, state from message_attachments");
    assert.deepEqual(seen.map((entry) => entry.state), ["WAITING", "WAITING"]);
    assert.equal((await appRole.query("update message_attachments set attempts = 1")).rowCount, 0, "the job context only reads");
    await appRole.query("rollback");
    assert.equal((await appRole.query("select 1 from message_attachments")).rowCount, 0, "no context, no rows");
    const queued = [];
    const original = attachments.queues.restore;
    attachments.queues.restore = async (job) => queued.push(job.data.id);
    await attachments.sweep();
    attachments.queues.restore = original;
    assert.deepEqual(queued, [due.id]);
    assert.ok(later);
  });

  // Sending.

  await t.test("an upload is its author's draft: the same checks as any file, and nobody else sees it", async () => {
    await clear();
    const limits = Object.fromEntries(ok(await call("GET", T.sending, { path: path(T.sending), as: rae })).map((account) => [account.address, account.maxAttachmentBytes]));
    assert.deepEqual(limits, { [shared.address]: MIB, [personal.address]: MIB });
    refused(await upload(rae, "setup.exe", Buffer.from("MZ")), 400, "FILE_TYPE_NOT_ALLOWED");
    refused(await upload(rae, "large.txt", Buffer.alloc(2 * MIB + 1, 97)), 413, "PAYLOAD_TOO_LARGE");
    refused(await call("POST", T.attachments, { path: path(T.attachments), as: rae, body: { name: "x" } }), 400, "INVALID_INPUT");
    refused(await call("POST", T.attachments, { path: path(T.attachments), as: outsider, body: form("Offer.pdf", samples.pdf) }), 404, "NOT_FOUND");
    assert.equal(stored(), 0);
    const draft = ok(await upload(rae), 201);
    assert.deepEqual(draft, { id: draft.id, name: "Offer.pdf", size: samples.pdf.length, status: "CHECKING", fileId: null, canRetry: false, canDelete: true });
    await scanAll();
    const clean = await look(rae, draft.id);
    assert.equal(clean.status, "READY");
    assert.deepEqual((await download(rae, clean.fileId)).bytes, samples.pdf);
    for (const as of [owner, ada, tom]) {
      refused(await at(as, "GET", T.attachment, draft.id), 404, "NOT_FOUND", as.name);
      refused(await at(as, "DELETE", T.attachment, draft.id), 404, "NOT_FOUND", as.name);
      refused(await download(as, clean.fileId), 404, "NOT_FOUND", as.name);
    }
    refused(await at(rae, "POST", T.retry, draft.id), 409, "ATTACHMENT_NOT_FAILED");
    ok(await at(rae, "DELETE", T.attachment, draft.id), 204);
    refused(await at(rae, "GET", T.attachment, draft.id), 404, "NOT_FOUND");
    assert.equal(stored(), 0);
    const actions = (await admin.query("select action from audit_logs where entity_id = $1 order by occurred_at, id", [clean.fileId])).rows.map((entry) => entry.action);
    assert.deepEqual(actions, ["file.uploaded", "file.deleted"]);
  });

  await t.test("a record's file is copied: only a clean one the member sees, and the email keeps its own", async () => {
    const parent = { parentType: "contacts", parentId: mei.id };
    const source = ok(await call("POST", T.files, { path: path(T.files, parent), as: rae, body: form("Price list.pdf", samples.pdf), headers: { "Idempotency-Key": randomUUID() } }), 201);
    const copy = (as, fileId) => call("POST", T.copy, { path: path(T.copy), as, body: { fileId } });
    refused(await copy(rae, source.id), 409, "FILE_NOT_CLEAN");
    await scanAll();
    refused(await copy(tom, source.id), 404, "NOT_FOUND", "Tom does not see Mei");
    refused(await copy(rae, randomUUID()), 404, "NOT_FOUND");
    refused(await copy(rae, "x"), 400, "INVALID_INPUT");
    const draft = ok(await copy(rae, source.id), 201);
    assert.deepEqual([draft.name, draft.status], ["Price list.pdf", "CHECKING"]);
    await scanAll();
    ok(await call("DELETE", T.file, { path: `${path(T.file, { fileId: source.id })}?expectedVersion=1`, as: rae }), 204);
    assert.deepEqual((await download(rae, (await look(rae, draft.id)).fileId)).bytes, samples.pdf);
  });

  await t.test("an email goes with its files, in their order, and only when each is clean and the sender's own", async () => {
    await clear();
    const reply = (as, attachmentIds, key) => post(as, T.reply, { conversationId }, letter({ attachmentIds }), key);
    const first = await ready(rae, "First.pdf");
    const second = await ready(rae, "Second.txt", samples.txt);
    const unchecked = ok(await upload(rae, "New.pdf"), 201).id;
    const before = await count("select count(*) from messages");
    refused(await reply(rae, [first, unchecked]), 409, "ATTACHMENT_NOT_READY");
    await admin.query("update files set scan_status = 'INFECTED' where parent_id = $1", [unchecked]);
    refused(await reply(rae, [unchecked]), 409, "ATTACHMENT_NOT_READY", "malware");
    await admin.query("insert into inbox_members (workspace_id, inbox_id, membership_id) values ($1, $2, $3)", [ws.id, inbox.id, tomId]);
    for (const [as, ids, why] of [
      [tom, [first], "another member's draft"],
      [rae, [randomUUID()], "no such file"],
      [rae, [first, first], "twice"],
      [rae, ["x"], "not an ID"],
      [rae, Array.from({ length: 21 }, () => randomUUID()), "21 files"],
      [rae, first, "not a list"],
    ]) {
      const error = refused(await reply(as, ids), 400, "INVALID_INPUT", why);
      assert.ok(Object.keys(error.details).some((key) => key.startsWith("attachmentIds")), why);
    }
    const heavy = [await ready(rae, "a.txt", Buffer.alloc(MIB / 2, 97)), await ready(rae, "b.txt", Buffer.alloc(MIB / 2 + 1, 97))];
    assert.match(refused(await reply(rae, heavy), 400, "INVALID_INPUT").details.attachmentIds, /1 MB/);
    assert.equal(await count("select count(*) from messages"), before, "nothing was queued");

    const key = randomUUID();
    const sent = ok(await reply(rae, [second, first], key), 202);
    assert.deepEqual(sent.message.attachments.map((file) => [file.name, file.status, file.canDelete]), [["Second.txt", "READY", false], ["First.pdf", "READY", false]]);
    assert.equal(ok(await reply(rae, [second, first], key), 202).message.id, sent.message.id, "a repeat is the same email");
    refused(await reply(rae, [first]), 400, "INVALID_INPUT", "a file belongs to one email");
    refused(await at(rae, "DELETE", T.attachment, first), 403, "FORBIDDEN", "it is part of the email now");
    await sender.send({ workspaceId: ws.id, messageId: sent.message.id });
    const { mail } = outbound.calls.at(-1);
    assert.deepEqual(mail.attachments.map((file) => [file.name, file.type]), [["Second.txt", "text/plain"], ["First.pdf", "application/pdf"]]);
    assert.deepEqual(mail.attachments.map((file) => file.content), [samples.txt, samples.pdf]);
    const seen = ok(await call("GET", T.one, { path: path(T.one, { conversationId }), as: owner })).messages.find((message) => message.id === sent.message.id);
    assert.deepEqual([seen.status, seen.attachments.map((file) => file.canDelete)], ["SENT", [true, true]]);
    assert.deepEqual((await download(owner, seen.attachments[1].fileId)).bytes, samples.pdf, "now whoever sees the conversation reads them");

    const started = ok(await post(rae, T.start, {}, letter({ subject: "Offer", attachmentIds: [await ready(rae, "Third.pdf")] })), 202);
    assert.deepEqual(started.message.attachments.map((file) => file.name), ["Third.pdf"]);
    const plain = ok(await post(rae, T.reply, { conversationId }, letter()), 202);
    await sender.send({ workspaceId: ws.id, messageId: plain.message.id });
    assert.equal("attachments" in outbound.calls.at(-1).mail, false);
  });

  await t.test("two emails can't take one file, however close they are", async () => {
    const id = await ready(rae, "Once.pdf");
    const answers = await Promise.all([1, 2, 3].map(() => post(rae, T.reply, { conversationId }, letter({ attachmentIds: [id] }))));
    assert.deepEqual(answers.map((res) => res.status).sort(), [202, 400, 400]);
  });

  await t.test("an email whose file is gone is not sent without it", async () => {
    const id = await ready(rae, "Contract.pdf");
    const { message } = ok(await post(rae, T.reply, { conversationId }, letter({ attachmentIds: [id] })), 202);
    ok(await at(ada, "DELETE", T.attachment, id), 204);
    const calls = outbound.calls.length;
    await sender.send({ workspaceId: ws.id, messageId: message.id });
    assert.equal(outbound.calls.length, calls);
    const failed = ok(await call("GET", T.one, { path: path(T.one, { conversationId }), as: rae })).messages.find((entry) => entry.id === message.id);
    assert.deepEqual([failed.status, failed.failureCode, failed.attachments[0].name, failed.attachments[0].status], ["FAILED", "ATTACHMENT_MISSING", "Contract.pdf", "DELETED"]);
    ok(await call("POST", T.sendAgain, { path: path(T.sendAgain, { messageId: message.id }), as: rae }), 202);
    await sender.send({ workspaceId: ws.id, messageId: message.id });
    assert.equal((await one("select failure_code c from messages where id = $1", [message.id])).c, "ATTACHMENT_MISSING");
  });

  await t.test("the sent email coming back from the mailbox brings no second copy of its files", async () => {
    await clear();
    const id = await ready(rae, "Offer.pdf");
    const { message } = ok(await post(rae, T.reply, { conversationId }, letter({ attachmentIds: [id] })), 202);
    const rfc = (await one("select rfc_message_id r from messages where id = $1", [message.id])).r;
    const copy = fake.mail({ externalId: "sent-copy-1", rfcMessageId: `<${rfc}>`, from: { address: shared.address }, to: [{ address: "mei@harborline.test" }], sent: true, threadId: "t-1", attachments: [{ externalId: "f0", name: "Offer.pdf", size: 9 }] });
    await receive(shared, copy);
    assert.deepEqual((await rowsOf("sent-copy-1")).map((entry) => entry.id), [id]);

    // A provider that replaces the Message-ID: the sync stores the copy and its files before the send's answer arrives.
    const other = await ready(rae, "Second.pdf");
    const sent = ok(await post(rae, T.reply, { conversationId }, letter({ attachmentIds: [other] })), 202);
    const duplicate = fake.mail({ externalId: "sent-copy-2", from: { address: shared.address }, to: [{ address: "mei@harborline.test" }], sent: true, threadId: "t-1", attachments: [{ externalId: "f0", name: "Second.pdf", size: 9 }] });
    inbound.contents.set("sent-copy-2/f0", samples.pdf);
    outbound.next = async () => {
      await receive(shared, duplicate);
      await fetchOne((await rowsOf("sent-copy-2"))[0].id);
      assert.equal(stored(), 3);
      return { externalId: "sent-copy-2" };
    };
    await sender.send({ workspaceId: ws.id, messageId: sent.message.id });
    assert.deepEqual((await rowsOf("sent-copy-2")).map((entry) => entry.id), [other], "the email Folio wrote stays, with its own file");
    assert.equal(stored(), 2, "the copy's file is gone");
  });

  await t.test("an Owner or Admin deletes a file of an email: the content goes, the name stays, and it is audited", async () => {
    const { rows: [entry], mail, conversationId: at0 } = await withFiles(shared, [{ name: "Passport.pdf", content: samples.pdf }]);
    await fetchOne(entry.id);
    await scanAll();
    const [view] = await viewOf(ada, at0, mail.externalId);
    assert.equal(view.canDelete, true);
    const before = stored();
    ok(await at(ada, "DELETE", T.attachment, entry.id), 204);
    assert.equal(stored(), before - 1);
    const [after] = await viewOf(ada, at0, mail.externalId);
    assert.deepEqual([after.name, after.status, after.fileId, after.canDelete, after.canRetry], ["Passport.pdf", "DELETED", null, false, false]);
    refused(await download(ada, view.fileId), 404, "NOT_FOUND");
    const logged = await one("select action, changes from audit_logs where entity_id = $1", [view.fileId]);
    assert.deepEqual([logged.action, logged.changes.target], ["file.deleted", { type: "message", id: entry.id }]);
    ok(await at(ada, "DELETE", T.attachment, entry.id), 204);
  });

  await t.test("files of an email that was never sent go after a day", async () => {
    await clear();
    const old = await ready(rae, "Old.pdf");
    const fresh = await ready(rae, "Fresh.pdf");
    const used = await ready(rae, "Used.pdf");
    ok(await post(rae, T.reply, { conversationId }, letter({ attachmentIds: [used] })), 202);
    await admin.query("update message_attachments set created_at = now() - interval '25 hours' where id = any($1)", [[old, used]]);
    await attachments.sweep();
    assert.deepEqual([await row(old), Boolean(await row(fresh)), Boolean(await row(used)), stored()], [undefined, true, true, 2]);
  });

  await t.test("the database refuses a file that is not what it says", async () => {
    const insert = (columns) =>
      admin.query(`insert into message_attachments (${["workspace_id", "name", "size", ...Object.keys(columns)].join(", ")}) values ($1, 'x.txt', 1${Object.keys(columns).map((_, i) => `, $${i + 2}`).join("")})`, [ws.id, ...Object.values(columns)]);
    const { id: messageId } = await one("select id from messages limit 1", []);
    for (const [columns, constraint] of [
      [{ state: "STORED" }, "message_attachments_source"],
      [{ state: "WAITING", message_id: messageId, external_id: "a" }, "message_attachments_waiting"],
      [{ state: "NEW", message_id: messageId, external_id: "a" }, "message_attachments_state"],
      [{ state: "FAILED", message_id: messageId, external_id: "a", created_by_membership_id: raeId }, "message_attachments_source"],
      [{ state: "FAILED", message_id: randomUUID(), external_id: "a" }, "message_attachments_message_fk"],
      [{ state: "FAILED", message_id: messageId, external_id: "a", attempts: 6 }, "message_attachments_attempts"],
    ]) {
      await assert.rejects(insert(columns), { constraint }, JSON.stringify(columns));
    }
  });

  await t.test("a server without a scanner: email works, files wait and none can be added", async () => {
    const intake = app.get(FileIntake);
    Object.defineProperty(intake, "offered", { configurable: true, value: false });
    try {
      const { rows: [entry], mail, conversationId: at0 } = await withFiles(shared, [{ name: "plan.pdf", content: samples.pdf }]);
      assert.deepEqual((await viewOf(rae, at0, mail.externalId)).map((file) => [file.name, file.status]), [["plan.pdf", "UNAVAILABLE"]]);
      const calls = inbound.fetched.length;
      await fetchOne(entry.id);
      await attachments.sweep();
      assert.equal(inbound.fetched.length, calls);
      assert.ok(ok(await call("GET", T.sending, { path: path(T.sending), as: rae })).every((account) => account.maxAttachmentBytes === 0));
      refused(await upload(rae), 503, "FILES_UNAVAILABLE");
      ok(await post(rae, T.reply, { conversationId }, letter()), 202);
    } finally {
      delete intake.offered;
    }
  });
});
