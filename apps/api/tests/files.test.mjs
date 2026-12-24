import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Merges } from "../dist/customers/merges.js";
import { FileIntake, statusOf } from "../dist/files/public.js";
import { FileSettling } from "../dist/files/settling.js";
import { BlobStore, Database, WorkspaceErasure } from "../dist/platform/public.js";
import { fakeScanner, office, samples } from "./file-samples.mjs";
import { client, origin, startStack, validateResponse } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  files: `${W}/{parentType}/{parentId}/files`,
  file: `${W}/files/{fileId}`,
  content: `${W}/files/{fileId}/content`,
  rescan: `${W}/files/{fileId}/rescan`,
  usage: `${W}/files/usage`,
  merge: `${W}/contacts/merge`,
};
const MIB = 1024 * 1024;

// TC-FIL-002 and TC-FIL-003 Integration against PostgreSQL, Redis, a real folder and a stand-in for ClamAV that speaks
// its protocol; every response is validated against the bundled contract. Covers AC-FIL-001 to AC-FIL-009.
test("TC-FIL-002 and TC-FIL-003 files against PostgreSQL, Redis and a file store", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-files-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "1", FILE_WORKSPACE_MIB: "3", ERASURE_LEDGER_FILE: join(blobDir, "erasures.jsonl") };
  Object.assign(process.env, settings);
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_files_test", { mail: true });
  cleanup.push(
    () => rmSync(blobDir, { recursive: true, force: true }),
    () => scanner.close(),
    () => {
      for (const name of Object.keys(settings)) delete process.env[name];
    },
  );
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const settling = app.get(FileSettling);
  const database = app.get(Database);

  const people = {};
  for (const name of ["Olga Owner", "Ada Admin", "Max Manager", "Rae Rep", "Sam Rep", "Cleo Custom", "Ned Else"]) people[name.split(" ")[0].toLowerCase()] = await user(name);
  const { olga, ada, max, rae, sam, cleo, ned } = people;
  const ws = await workspace("Harbour Studio", [
    { user: olga, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: max, role: "MANAGER" }, { user: rae, role: "REP" }, { user: sam, role: "REP" }, { user: cleo, role: "REP" },
  ]);
  const other = await workspace("Else Co", [{ user: ned, role: "OWNER" }]);
  const [olgaId, , maxId, raeId, samId, cleoId] = ws.memberships;
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const team = await one("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, manages] of [[maxId, true], [raeId, false]]) await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, manages]);
  const { id: roleId } = await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Contacts only', $2) returning id", [ws.id, olgaId]);
  await admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, 'contacts.read', 'ALL')", [ws.id, roleId]);
  await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [cleoId, roleId]);

  const contact = async (owner = raeId, name = "Amara", workspaceId = ws.id) => (await one("insert into contacts (workspace_id, first_name, last_name, phone, owner_membership_id) values ($1, $2, 'Okafor', '+14155550100', $3) returning id", [workspaceId, name, owner])).id;
  const pipeline = (await one("insert into pipelines (workspace_id, name) values ($1, 'Sales') returning id", [ws.id])).id;
  const stage = (await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, 'New', 'OPEN', 20, 1) returning id", [ws.id, pipeline])).id;
  const deal = async (owner = raeId) =>
    (await one("insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, 'Brand refresh', 1200, $4, 1024) returning id", [ws.id, pipeline, stage, owner])).id;

  const at = (template, ids = {}) => template.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const refused = (res, status, code, label) => {
    assert.equal(res.status, status, `${label ?? ""} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, label);
    return res.body.error;
  };
  const form = (name, bytes, part = "file") => {
    const data = new FormData();
    data.append(part, new Blob([bytes]), name);
    return data;
  };
  const of = (parentType, parentId, workspaceId = ws.id) => ({ parentType, parentId, workspaceId });
  const upload = (as, parent, name = "Offer.pdf", bytes = samples.pdf, headers = { "Idempotency-Key": randomUUID() }) =>
    call("POST", T.files, { path: at(T.files, parent), as, body: bytes instanceof FormData ? bytes : form(name, bytes), headers });
  const list = (as, parent, query = "") => call("GET", T.files, { path: `${at(T.files, parent)}${query}`, as });
  const rename = (as, fileId, name, expectedVersion = 1) => call("PATCH", T.file, { path: at(T.file, { fileId }), as, body: { name, expectedVersion } });
  const remove = (as, fileId, version = 1) => call("DELETE", T.file, { path: `${at(T.file, { fileId })}?expectedVersion=${version}`, as });
  const rescan = (as, fileId) => call("POST", T.rescan, { path: at(T.rescan, { fileId }), as });
  const usage = (as, workspaceId = ws.id) => call("GET", T.usage, { path: at(T.usage, { workspaceId }), as });
  const download = async (as, fileId, workspaceId = ws.id) => {
    const res = await fetch(`${base}${at(T.content, { fileId, workspaceId })}`, { headers: { Cookie: as.cookie } });
    if (res.status === 200) return { status: 200, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
    const body = await res.json();
    validateResponse("GET", T.content, res.status, body);
    return { status: res.status, body };
  };
  const scan = (fileId, workspaceId = ws.id) => settling.scan({ workspaceId, id: fileId });
  const row = (fileId) => one("select * from files where id = $1", [fileId]);
  const stored = (workspaceId = ws.id) => {
    const dir = join(blobDir, "workspaces", workspaceId);
    return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length : 0;
  };
  const audit = async (fileId) => (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [fileId])).rows;
  /** Removes every file, so that each part starts with an empty quota. */
  const clear = async () => {
    await admin.query("update files set scan_status = 'PENDING_DELETE'");
    await settling.sweep();
    assert.equal(await count("select count(*) from files"), 0);
    assert.equal(stored(), 0);
  };
  const clean = async (as, parent, name, bytes) => {
    const file = ok(await upload(as, parent, name, bytes), 201);
    await scan(file.id);
    return file;
  };

  await t.test("AC-FIL-004 a file waits for its check, then downloads", async () => {
    const onDeal = of("deals", await deal());
    assert.deepEqual(ok(await list(rae, onDeal)), []);
    const file = ok(await upload(rae, onDeal, "Signed offer.pdf"), 201);
    assert.deepEqual(
      { ...file, id: undefined, createdAt: undefined },
      {
        id: undefined, createdAt: undefined, name: "Signed offer.pdf", size: samples.pdf.length, type: "application/pdf", origin: "UPLOADED", scanStatus: "PENDING",
        uploadedBy: { membershipId: raeId, name: "Rae Rep" }, version: 1, can: { rename: true, delete: true, rescan: false },
      },
    );
    assert.deepEqual(refused(await download(rae, file.id), 409, "FILE_NOT_CLEAN").details, { status: "PENDING" });
    await scan(file.id);
    const got = await download(rae, file.id);
    assert.equal(got.status, 200);
    assert.deepEqual(got.bytes, samples.pdf);
    const page = await list(rae, onDeal);
    assert.equal(ok(page)[0].scanStatus, "CLEAN");
    assert.deepEqual(page.body.upload, { offered: true, allowed: true, maxBytes: MIB });
    const [entry] = await audit(file.id);
    assert.equal(entry.action, "file.uploaded");
    assert.equal(entry.actor_membership_id, raeId);
    assert.deepEqual(entry.changes, { name: "Signed offer.pdf", size: samples.pdf.length, type: "application/pdf", origin: "UPLOADED", target: { type: "deal", id: onDeal.parentId } });
    const scans = scanner.scans;
    await scan(file.id);
    assert.equal(scanner.scans, scans, "a second run of the job does nothing");
    await clear();
  });

  await t.test("AC-FIL-004 an infected file loses its bytes and stays to say why", async () => {
    const onContact = of("contacts", await contact());
    const file = ok(await upload(rae, onContact, "notes.txt", Buffer.from("MALWARE sample")), 201);
    assert.equal(stored(), 1);
    await scan(file.id);
    assert.equal(stored(), 0);
    const [shown] = ok(await list(rae, onContact));
    assert.deepEqual([shown.scanStatus, shown.can], ["INFECTED", { rename: false, delete: true, rescan: false }]);
    assert.deepEqual(refused(await download(rae, file.id), 409, "FILE_NOT_CLEAN").details, { status: "INFECTED" });
    refused(await rename(rae, file.id, "other.txt"), 409, "FILE_NOT_CLEAN");
    refused(await rescan(rae, file.id), 409, "SCAN_NOT_FAILED");
    assert.deepEqual((await audit(file.id)).map((entry) => [entry.action, entry.changes.threat, entry.actor_membership_id]), [["file.uploaded", undefined, raeId], ["file.scan-infected", "Folio.Test.Sample", null]]);
    assert.equal(ok(await usage(olga)).usedBytes, 0, "it takes no storage");
    await settling.sweep();
    assert.ok(await row(file.id), "kept for 30 days");
    await admin.query("update files set updated_at = now() - interval '31 days' where id = $1", [file.id]);
    await settling.sweep();
    assert.equal(await row(file.id), undefined);
  });

  await t.test("AC-FIL-008 a scanner that keeps failing, and the retry", async () => {
    const onContact = of("contacts", await contact());
    const file = ok(await upload(rae, onContact), 201);
    for (const mode of ["refuse", "silent", "refuse", "silent"]) {
      scanner.mode = mode;
      await assert.rejects(scan(file.id), mode);
      assert.equal((await row(file.id)).scan_status, "PENDING");
    }
    await scan(file.id);
    const [failed] = ok(await list(rae, onContact));
    assert.deepEqual([failed.scanStatus, failed.can.rescan], ["FAILED", true]);
    assert.deepEqual(refused(await download(rae, file.id), 409, "FILE_NOT_CLEAN").details, { status: "FAILED" });
    refused(await rescan(sam, file.id), 404, "NOT_FOUND", "someone who cannot see the contact");
    refused(await rescan(cleo, file.id), 403, "FORBIDDEN", "someone who can only look");
    assert.equal(ok(await rescan(rae, file.id), 202).scanStatus, "PENDING");
    refused(await rescan(rae, file.id), 409, "SCAN_NOT_FAILED");
    scanner.mode = "scan";
    await scan(file.id);
    assert.equal((await download(rae, file.id)).status, 200);
    // Without its bytes there is no verdict either.
    const lost = ok(await upload(rae, onContact), 201);
    await app.get(BlobStore).delete((await row(lost.id)).blob_key);
    await assert.rejects(scan(lost.id));
    assert.equal((await row(lost.id)).scan_status, "PENDING");
    await clear();
  });

  await t.test("AC-FIL-001 only allowed content is kept", async () => {
    const onContact = of("contacts", await contact());
    const bad = {
      "page.html": Buffer.from("<html></html>"),
      "drawing.svg": Buffer.from("<svg/>"),
      "setup.exe": Buffer.from("MZ\x90\0", "latin1"),
      "page.txt": Buffer.from("<html><script>1</script></html>"),
      "picture.pdf": samples.png,
      "setup.pdf": Buffer.from("MZ\x90\0", "latin1"),
      "macro.docx": office("docx", { extra: [["word/vbaProject.bin", "x"]] }),
      "macro.docm": office("docx", { type: "application/vnd.ms-word.document.macroEnabled.main+xml" }),
      "empty.pdf": Buffer.alloc(0),
    };
    for (const [name, bytes] of Object.entries(bad)) assert.ok(refused(await upload(rae, onContact, name, bytes), 400, "FILE_TYPE_NOT_ALLOWED", name).details.file);
    assert.equal(await count("select count(*) from files"), 0);
    assert.equal(stored(), 0);
    for (const kind of ["docx", "xlsx", "pptx"]) ok(await upload(rae, onContact, `Plan.${kind.toUpperCase()}`, office(kind)), 201);
    assert.equal(ok(await upload(rae, onContact, "../../etc/pass\u202ewd.txt", samples.txt), 201).name, "passwd.txt");
    refused(await upload(rae, onContact, `${"a".repeat(200)}.pdf`), 400, "INVALID_INPUT", "a name that is too long");
    await clear();
  });

  await t.test("a body that is not one file is refused", async () => {
    const onContact = of("contacts", await contact());
    refused(await upload(rae, onContact, "", form("a.pdf", samples.pdf, "document")), 400, "INVALID_INPUT", "another part name");
    const two = form("a.pdf", samples.pdf);
    two.append("file", new Blob([samples.pdf]), "b.pdf");
    refused(await upload(rae, onContact, "", two), 400, "INVALID_INPUT", "two files");
    const withField = form("a.pdf", samples.pdf);
    withField.append("name", "x");
    refused(await upload(rae, onContact, "", withField), 400, "INVALID_INPUT", "a field");
    refused(await upload(rae, onContact, "", new FormData()), 400, "INVALID_INPUT", "no part");
    refused(await upload(rae, onContact, undefined, undefined, {}), 400, "IDEMPOTENCY_KEY_REQUIRED");
    refused(await upload(rae, onContact, undefined, undefined, { "Idempotency-Key": "no spaces" }), 400, "INVALID_INPUT");
    refused(await call("POST", T.files, { path: at(T.files, onContact), as: rae, body: { file: "x" }, headers: { "Idempotency-Key": randomUUID() } }), 400, "INVALID_INPUT", "JSON");
    refused(await upload(rae, of("invoices", randomUUID())), 400, "INVALID_INPUT", "another kind of record");
    refused(await upload(rae, of("contacts", "1")), 400, "INVALID_INPUT");
    assert.equal(await count("select count(*) from files"), 0);
    assert.equal(stored(), 0);
  });

  await t.test("AC-FIL-002 an upload that is cut off leaves nothing", async () => {
    const onContact = of("contacts", await contact());
    const csrf = await fetch(`${base}/api/v1/auth/csrf`);
    const token = (await csrf.json()).data.token;
    await new Promise((resolve) => {
      const req = request(`${base}${at(T.files, onContact)}`, {
        method: "POST",
        headers: {
          Cookie: `${csrf.headers.get("set-cookie").split(";")[0]}; ${rae.cookie}`, Origin: origin, "X-CSRF-Token": token, "Idempotency-Key": randomUUID(),
          "Content-Type": "multipart/form-data; boundary=cut", "Content-Length": "100000",
        },
      });
      req.on("error", () => {});
      req.on("close", resolve);
      req.write('--cut\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n%PDF-1.7 the rest never comes');
      setTimeout(() => req.destroy(), 500);
    });
    for (let attempt = 0; attempt < 50 && (await count("select count(*) from files")); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await count("select count(*) from files"), 0);
    assert.equal(stored(), 0);
  });

  await t.test("AC-FIL-002 size, quota and number of files", async () => {
    const onContact = of("contacts", await contact());
    const text = (bytes) => Buffer.alloc(bytes, 97);
    const exact = ok(await upload(rae, onContact, "exact.txt", text(MIB)), 201);
    assert.equal(exact.size, MIB);
    refused(await upload(rae, onContact, "over.txt", text(MIB + 1)), 413, "PAYLOAD_TOO_LARGE");
    refused(await upload(rae, onContact, "far-over.txt", text(4 * MIB)), 413, "PAYLOAD_TOO_LARGE");
    assert.equal(stored(), 1, "nothing of a refused file remains");
    ok(await upload(rae, onContact, "second.txt", text(MIB)), 201);
    assert.deepEqual(ok(await usage(ada)), { usedBytes: 2 * MIB, quotaBytes: 3 * MIB });
    // Room for one more: of several at once exactly one gets it.
    const race = await Promise.all(Array.from({ length: 4 }, (_, index) => upload(rae, onContact, `race-${index}.txt`, text(MIB - 10))));
    assert.deepEqual(race.map((res) => res.status).sort(), [201, 409, 409, 409]);
    for (const res of race.filter((res) => res.status === 409)) assert.equal(res.body.error.code, "QUOTA_EXCEEDED");
    ok(await upload(rae, onContact, "last.txt", text(10)), 201);
    refused(await upload(rae, onContact, "one-more.txt", text(1)), 409, "QUOTA_EXCEEDED");
    assert.equal(stored(), 4);
    assert.equal(await count("select count(*) from files"), 4);
    await clear();

    await admin.query(
      `insert into files (workspace_id, parent_type, parent_id, name, detected_type, byte_size, sha256, blob_key, origin, scan_status)
       select $1::uuid, 'CONTACT', $2, 'f' || n || '.txt', 'text/plain', 1, repeat('a', 64), 'workspaces/' || $1::text || '/attachment/' || gen_random_uuid(), 'RECEIVED', 'CLEAN' from generate_series(1, 99) n`,
      [ws.id, onContact.parentId],
    );
    const last = await Promise.all([upload(rae, onContact), upload(rae, onContact)]);
    assert.deepEqual(last.map((res) => res.status).sort(), [201, 409]);
    assert.equal(last.find((res) => res.status === 409).body.error.code, "FILE_LIMIT");
    assert.equal(stored(), 1);
    // Newest first, in pages bound to the record.
    const seen = [];
    let cursor = "";
    do {
      const page = await list(rae, onContact, `?limit=40${cursor && `&cursor=${cursor}`}`);
      seen.push(...ok(page).map((file) => file.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.deepEqual([seen.length, new Set(seen).size], [100, 100]);
    const first = await list(rae, onContact, "?limit=1");
    refused(await list(rae, of("contacts", await contact()), `?cursor=${first.body.nextCursor}`), 400, "INVALID_INPUT", "a cursor of another record");
    for (const query of ["?limit=0", "?limit=101", "?cursor=", "?extra=1"]) assert.equal((await list(rae, onContact, query)).status, 400, query);
    await clear();
  });

  await t.test("a repeated request attaches one file", async () => {
    const onContact = of("contacts", await contact());
    const headers = { "Idempotency-Key": randomUUID() };
    const first = ok(await upload(rae, onContact, "a.pdf", samples.pdf, headers), 201);
    assert.deepEqual(ok(await upload(rae, onContact, "a.pdf", samples.pdf, headers), 201), first);
    refused(await upload(rae, onContact, "b.pdf", samples.pdf, headers), 409, "IDEMPOTENCY_CONFLICT");
    assert.equal(await count("select count(*) from files"), 1);
    assert.equal(stored(), 1);
    await clear();
  });

  await t.test("AC-FIL-003 and AC-FIL-005 who may add, see and download", async () => {
    const mine = of("contacts", await contact(raeId));
    const file = await clean(rae, mine);
    for (const who of [olga, ada, max, cleo]) assert.equal((await download(who, file.id)).status, 200, who.name);
    const hidden = refused(await download(sam, file.id), 404, "NOT_FOUND", "a rep who cannot see the contact");
    const missing = refused(await download(sam, randomUUID()), 404, "NOT_FOUND");
    assert.equal(hidden.message, missing.message, "the two look the same");
    refused(await download(ned, file.id), 404, "NOT_FOUND", "not a member");
    refused(await download(ned, file.id, other.id), 404, "NOT_FOUND", "a member elsewhere");
    refused(await list(sam, mine), 404, "NOT_FOUND");
    refused(await upload(sam, mine), 404, "NOT_FOUND");
    refused(await upload(cleo, mine), 403, "FORBIDDEN", "may only look");
    const seen = await list(cleo, mine);
    assert.deepEqual([seen.body.upload.allowed, seen.body.data[0].can], [false, { rename: false, delete: false, rescan: false }]);
    refused(await upload(ned, of("contacts", mine.parentId, other.id)), 404, "NOT_FOUND", "a contact of another workspace");
    // The kind in the path must be what the record is; a role without deals sees none of theirs.
    refused(await list(olga, of("companies", mine.parentId)), 404, "NOT_FOUND");
    const onDeal = of("deals", await deal());
    refused(await list(cleo, onDeal), 404, "NOT_FOUND");
    refused(await usage(max), 403, "FORBIDDEN");
    refused(await usage(ned), 404, "NOT_FOUND");
    refused(await call("GET", T.files, { path: at(T.files, mine) }), 401, "UNAUTHORIZED");
    // The contact changes hands: who sees it now decides, not who uploaded the file.
    await admin.query("update contacts set owner_membership_id = $2 where id = $1", [mine.parentId, samId]);
    refused(await download(rae, file.id), 404, "NOT_FOUND");
    refused(await remove(rae, file.id), 404, "NOT_FOUND");
    assert.equal((await download(sam, file.id)).status, 200);
    // Another workspace's rows stay out of reach of the database role itself.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    assert.equal((await appRole.query("select 1 from files")).rowCount, 0);
    await appRole.query("rollback");
    await clear();
  });

  await t.test("AC-FIL-006 a download can only be saved", async () => {
    const onContact = of("contacts", await contact());
    const file = await clean(rae, onContact, "a.csv", samples.csv);
    ok(await rename(rae, file.id, 'Angébot "2" (v1); 見積.csv'));
    const { headers, bytes } = await download(rae, file.id);
    assert.deepEqual(bytes, samples.csv);
    assert.equal(headers.get("content-disposition"), `attachment; filename="Ang_bot _2_ _v1__ __.csv"; filename*=UTF-8''Ang%C3%A9bot%20%222%22%20%28v1%29%3B%20%E8%A6%8B%E7%A9%8D.csv`);
    assert.match(headers.get("content-type"), /^text\/csv/);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("cache-control"), "private, no-store");
    assert.equal(headers.get("content-length"), String(samples.csv.length));
    assert.ok(headers.get("x-request-id"));
    await clear();
  });

  await t.test("AC-FIL-007 rename and delete", async () => {
    const parentId = await contact();
    const onContact = of("contacts", parentId);
    const file = await clean(rae, onContact, "Offer.pdf");
    const renamed = ok(await rename(max, file.id, " Signed   offer.PDF "));
    assert.deepEqual([renamed.name, renamed.version], ["Signed offer.PDF", 2]);
    refused(await rename(rae, file.id, "x.pdf", 1), 409, "VERSION_CONFLICT");
    for (const name of ["Offer.docx", "Offer", "Offer.pdf.exe", "Offer.html"]) assert.ok(refused(await rename(rae, file.id, name, 2), 400, "INVALID_INPUT", name).details.name);
    refused(await rename(rae, file.id, "", 2), 400, "INVALID_INPUT");
    assert.equal(ok(await rename(rae, file.id, "Signed offer.PDF", 2)).version, 2, "the same name changes nothing");
    refused(await rename(cleo, file.id, "x.pdf", 2), 403, "FORBIDDEN");
    refused(await rename(sam, file.id, "x.pdf", 2), 404, "NOT_FOUND");

    // Cleo may only look at contacts, yet changes a file that Cleo uploaded.
    await admin.query("update files set uploaded_by_membership_id = $2 where id = $1", [file.id, cleoId]);
    assert.deepEqual(ok(await list(cleo, onContact))[0].can, { rename: true, delete: true, rescan: false }, "the uploader");
    assert.equal(ok(await rename(cleo, file.id, "Mine.pdf", 2)).version, 3);

    refused(await remove(rae, file.id, 2), 409, "VERSION_CONFLICT");
    assert.equal((await call("DELETE", T.file, { path: at(T.file, { fileId: file.id }), as: rae })).status, 400, "no version");
    // The bytes cannot be deleted at first: the file is gone for everyone, and the sweep finishes the job.
    const blobs = app.get(BlobStore);
    blobs.delete = () => Promise.reject(new Error("disk"));
    assert.equal((await remove(rae, file.id, 3)).status, 204);
    delete blobs.delete;
    assert.equal(stored(), 1);
    refused(await download(rae, file.id), 404, "NOT_FOUND");
    refused(await remove(rae, file.id, 4), 404, "NOT_FOUND");
    assert.deepEqual(ok(await list(rae, onContact)), []);
    assert.equal(ok(await usage(olga)).usedBytes, 0);
    await settling.sweep();
    assert.equal(stored(), 0);
    assert.equal(await row(file.id), undefined);
    assert.deepEqual((await audit(file.id)).map((entry) => entry.action), ["file.uploaded", "file.renamed", "file.renamed", "file.deleted"]);
    assert.deepEqual((await audit(file.id))[1].changes.name, { old: "Offer.pdf", new: "Signed offer.PDF" });

    // Two at once: one delete, one that finds nothing.
    const twice = await clean(rae, onContact);
    assert.deepEqual((await Promise.all([remove(rae, twice.id), remove(max, twice.id)])).map((res) => res.status).sort(), [204, 404]);
  });

  await t.test("an archived record keeps its files as they are", async () => {
    const parentId = await contact();
    const onContact = of("contacts", parentId);
    const file = await clean(rae, onContact);
    await admin.query("update contacts set archived_at = now() where id = $1", [parentId]);
    assert.equal((await download(rae, file.id)).status, 200);
    const page = await list(rae, onContact);
    assert.deepEqual([page.body.upload.allowed, page.body.data[0].can], [false, { rename: false, delete: false, rescan: false }]);
    refused(await upload(rae, onContact), 409, "RECORD_ARCHIVED");
    refused(await rename(rae, file.id, "x.pdf"), 409, "RECORD_ARCHIVED");
    refused(await remove(rae, file.id), 409, "RECORD_ARCHIVED");
    assert.equal(stored(), 1);
    assert.equal((await remove(olga, file.id)).status, 204, "an Owner may still delete");
  });

  await t.test("the sweep takes up what was left", async () => {
    const onContact = of("contacts", await contact());
    const intake = app.get(FileIntake);
    const parent = { type: "CONTACT", id: onContact.parentId };
    const left = await intake.store({ workspaceId: ws.id, parent, name: "left.pdf", origin: "UPLOADED", membershipId: raeId }, Readable.from([samples.pdf]));
    assert.deepEqual(ok(await list(rae, onContact)), [], "not shown before it is registered");
    await settling.sweep();
    assert.equal(stored(), 1, "it may still be on its way");
    await admin.query("update files set updated_at = now() - interval '2 hours' where id = $1", [left.id]);
    await settling.sweep();
    assert.equal(stored(), 0);
    await assert.rejects(database.run({ workspaceId: ws.id }, (tx) => intake.register(tx, left, { type: "SYSTEM", workspaceId: ws.id })));
    assert.equal(await count("select count(*) from files"), 0);
  });

  await t.test("AC-FIL-009 files of other modules, a merge and an erasure", async () => {
    const intake = app.get(FileIntake);
    const parent = { type: "QUOTE", id: randomUUID() };
    const keep = async (name, bytes, asOrigin) => {
      const file = await intake.store({ workspaceId: ws.id, parent, name, origin: asOrigin }, Readable.from([bytes]));
      return database.run({ workspaceId: ws.id }, (tx) => intake.register(tx, file, { type: "SYSTEM", workspaceId: ws.id }));
    };
    const written = await keep("Q-0001.pdf", samples.pdf, "GENERATED");
    const received = await keep("reply.txt", Buffer.from("MALWARE"), "RECEIVED");
    await assert.rejects(keep("page.txt", Buffer.from("<html>"), "RECEIVED"), (error) => error.getStatus() === 400);
    const status = () => database.run({ workspaceId: ws.id }, (tx) => statusOf(tx, ws.id, [written.id, received.id, randomUUID()]));
    assert.deepEqual([...(await status()).values()].map((file) => [file.name, file.status]).sort(), [["Q-0001.pdf", "CLEAN"], ["reply.txt", "PENDING"]]);
    await scan(received.id);
    assert.equal((await status()).get(received.id).status, "INFECTED");
    refused(await download(olga, written.id), 404, "NOT_FOUND", "nobody answers for quotes yet");

    const [keepId, goneId] = [await contact(raeId, "Ann"), await contact(raeId, "Ann B")];
    const moved = await clean(rae, of("contacts", goneId), "Contract.pdf");
    const merged = await call("POST", T.merge, { path: at(T.merge), as: olga, body: { survivorId: keepId, loserId: goneId, resolution: {}, expectedVersions: { survivor: 1, loser: 1 } }, headers: { "Idempotency-Key": randomUUID().replaceAll("-", "") } });
    ok(merged, 202);
    await app.get(Merges).run({ workspaceId: ws.id, jobId: merged.body.data.id });
    assert.deepEqual(ok(await list(rae, of("contacts", keepId))).map((file) => file.id), [moved.id]);
    assert.equal((await download(rae, moved.id)).status, 200);

    const bystander = ok(await call("POST", T.files, { path: at(T.files, of("contacts", await contact(other.memberships[0], "Eve", other.id), other.id)), as: ned, body: form("a.pdf", samples.pdf), headers: { "Idempotency-Key": randomUUID() } }), 201);
    assert.equal(stored(other.id), 1);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now(), erasure_requested_by = $2 where id = $1", [ws.id, olgaId]);
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.equal(stored(), 0, "every stored file of the workspace is gone");
    assert.equal(await count("select count(*) from files where workspace_id = $1", [ws.id]), 0);
    assert.equal(stored(other.id), 1);
    assert.ok(await row(bystander.id), "another workspace keeps its files");
  });
});

test("TC-FIL-002 a server without a scanner offers no files", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-files-"));
  process.env.BLOB_DIR = blobDir;
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_files_off_test");
  cleanup.push(() => rmSync(blobDir, { recursive: true, force: true }), () => delete process.env.BLOB_DIR);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const olga = await user("Olga Owner");
  const ws = await workspace("Harbour Studio", [{ user: olga, role: "OWNER" }]);
  const { rows: [contact] } = await admin.query("insert into contacts (workspace_id, first_name) values ($1, 'Ann') returning id", [ws.id]);
  const path = `/api/v1/workspaces/${ws.id}/contacts/${contact.id}/files`;
  const page = await call("GET", T.files, { path, as: olga });
  assert.deepEqual([page.status, page.body.data, page.body.upload.offered, page.body.upload.allowed], [200, [], false, false]);
  const data = new FormData();
  data.append("file", new Blob([samples.pdf]), "a.pdf");
  const res = await call("POST", T.files, { path, as: olga, body: data, headers: { "Idempotency-Key": randomUUID() } });
  assert.deepEqual([res.status, res.body.error.code], [503, "FILES_UNAVAILABLE"]);
  assert.equal(await count("select count(*) from files"), 0);
});
