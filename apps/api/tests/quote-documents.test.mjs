import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { createApp } from "../dist/app.js";
import { FileSettling } from "../dist/files/settling.js";
import { JobQueues, WorkspaceErasure } from "../dist/platform/public.js";
import { PdfRenderer } from "../dist/sales-operations/pdf/renderer.js";
import { QuoteLinks } from "../dist/sales-operations/quote-links.js";
import { QuotePdfs } from "../dist/sales-operations/quote-pdfs.js";
import { fakeScanner, samples } from "./file-samples.mjs";
import { client, origin, startStack, validateResponse } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  ofDeal: `${W}/deals/{dealId}/quotes`,
  quote: `${W}/quotes/{quoteId}`,
  send: `${W}/quotes/{quoteId}/send`,
  revise: `${W}/quotes/{quoteId}/revise`,
  accept: `${W}/quotes/{quoteId}/accept`,
  decline: `${W}/quotes/{quoteId}/decline`,
  links: `${W}/quotes/{quoteId}/links`,
  link: `${W}/quotes/{quoteId}/links/{linkId}`,
  documents: `${W}/quote-documents`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  pipelines: `${W}/pipelines`,
  contacts: `${W}/contacts`,
  companies: `${W}/companies`,
  products: `${W}/products`,
  file: `${W}/files/{fileId}`,
  content: `${W}/files/{fileId}/content`,
  files: `${W}/{parentType}/{parentId}/files`,
  copy: `${W}/email-attachments/from-file`,
  shared: "/public/quotes/{token}",
  sharedPdf: "/public/quotes/{token}/pdf",
};
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const zoneDay = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
const unknown = () => randomBytes(32).toString("base64url");
const tokenOf = (url) => url.slice(url.lastIndexOf("/") + 1);

/** The names of the fonts in a PDF: a script without its font would only show boxes. */
function fontsIn(pdf) {
  const text = [pdf.toString("latin1")];
  for (let from = pdf.indexOf("stream\n"); from >= 0; from = pdf.indexOf("stream\n", from + 7)) {
    try {
      text.push(inflateSync(pdf.subarray(from + 7), { finishFlush: 2 }).toString("latin1"));
    } catch {
      // Not every stream is compressed.
    }
  }
  return new Set(text.join("\n").match(/\/BaseFont\s*\/[A-Z]{6}\+[A-Za-z]+/g)?.map((name) => name.slice(name.indexOf("+") + 1)));
}

// TC-SOP-004 Integration against PostgreSQL, Redis and a real folder, with the real PDF engine; every response is
// validated against the bundled contract. Covers AC-SOP-008 to 010 and the links and PDFs of AC-SOP-013.
test("TC-SOP-004 quote PDFs and share links", async (t) => {
  const blobDir = mkdtempSync(join(tmpdir(), "folio-quote-pdfs-"));
  const scanner = await fakeScanner();
  const settings = { BLOB_DIR: blobDir, CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(scanner.port), FILE_MAX_MIB: "2", FILE_WORKSPACE_MIB: "3", ERASURE_LEDGER_FILE: join(blobDir, "erasures.jsonl") };
  Object.assign(process.env, settings);
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_quote_documents_test", { mail: true });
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
  const [pdfs, renderer, queues, settling] = [app.get(QuotePdfs), app.get(PdfRenderer), app.get(JobQueues), app.get(FileSettling)];

  const [owner, rep, otherRep, outsider] = [await user("Olga Owner"), await user("Rae Rep"), await user("Otto Rep"), await user("Ned Else")];
  const ws = await workspace("Lantern & Søn <Supply>", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const other = await workspace("Other Co", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, repId, otherRepId] = ws.memberships;

  const at = (tpl, ids = {}) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const refused = (res, status, code, label) => {
    assert.equal(res.status, status, `${label ?? ""} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, label);
    return res.body.error;
  };
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const post = async (tpl, body, as = rep) => ok(await call("POST", tpl, { path: at(tpl), as, body }), 201);
  const pipeline = await post(T.pipelines, { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] }, owner);
  const company = await post(T.companies, { name: "Atlas Freight" });
  const product = await post(T.products, { sku: "IN-1", name: "Installation", description: "On site.", unit: "day", unitPrice: "125.50" }, owner);
  const contact = await post(T.contacts, { firstName: "Kwame", lastName: "Mensah", email: "kwame@atlas.example", companyId: company.id });
  const deal = (extra = {}, as = rep) => post(T.deals, { title: "Secret margin 40%", amount: "777", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ...extra }, as);
  const line = (extra = {}) => ({ name: "Installation", quantity: "2", unitPrice: "125.50", ...extra });
  const act = (name) => (as, quoteId, expectedVersion) => call("POST", T[name], { path: at(T[name], { quoteId }), as, body: { expectedVersion } });
  const [send, revise, accept, decline] = ["send", "revise", "accept", "decline"].map(act);
  const get = async (quoteId, as = rep) => ok(await call("GET", T.quote, { path: at(T.quote, { quoteId }), as }));
  const draft = async (body = {}, dealId) => {
    const id = dealId ?? (await deal()).id;
    return ok(await call("POST", T.ofDeal, { path: at(T.ofDeal, { dealId: id }), as: rep, body: { lines: [line()], ...body }, headers: { "Idempotency-Key": randomUUID() } }), 201);
  };
  const sent = async (body, dealId) => {
    const quote = await draft(body, dealId);
    return ok(await send(rep, quote.id, quote.rowVersion));
  };
  const make = (quoteId) => pdfs.make({ workspaceId: ws.id, id: quoteId });
  const withPdf = async (body, dealId) => {
    const { id } = await sent(body, dealId);
    await make(id);
    const quote = await get(id);
    assert.equal(quote.pdf.status, "READY");
    return quote;
  };
  /** Time passes: the last day of a sent quote, which the database otherwise keeps from changing. */
  const endOn = async (id, validUntil) => {
    await admin.query("alter table quotes disable trigger quotes_guard");
    await admin.query("update quotes set valid_until = $2 where id = $1", [id, validUntil]);
    await admin.query("alter table quotes enable trigger quotes_guard");
  };
  const row = (id) => one("select * from quotes where id = $1", [id]);
  const download = async (path, as) => {
    const res = await fetch(`${base}${path}`, { headers: as ? { Cookie: as.cookie } : {} });
    return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  };
  const pdfOf = async (quote, as = rep) => download(at(T.content, { fileId: quote.pdf.fileId }), as);
  const blobs = () => {
    const dir = join(blobDir, "workspaces", ws.id);
    return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length : 0;
  };

  const share = (as, quoteId, body = {}, path) => call("POST", T.links, { path: path ?? at(T.links, { quoteId }), as, body });
  const stop = (as, quoteId, linkId) => call("DELETE", T.link, { path: at(T.link, { quoteId, linkId }), as });
  /** A visitor: no cookie, no session. */
  const visit = async (token, headers = {}) => {
    const res = await fetch(`${base}/public/quotes/${token}`, { headers });
    const body = await res.json();
    validateResponse("GET", T.shared, res.status, body);
    return { status: res.status, body, headers: res.headers };
  };
  const sharePdf = (token) => download(`/public/quotes/${token}/pdf`);
  const linkRow = (id) => one("select * from quote_share_links where id = $1", [id]);

  await t.test("AC-SOP-008 a quote's PDF is made after it is sent, kept as a generated file and offered at once", async () => {
    const scans = scanner.scans;
    const quote = await draft({ contactId: null });
    assert.equal(quote.pdf, null, "a draft has none");
    await make(quote.id);
    assert.equal((await get(quote.id)).pdf, null, "a job for a draft makes nothing");
    const waiting = ok(await send(rep, quote.id, quote.rowVersion));
    assert.deepEqual(waiting.pdf, { status: "PREPARING", fileId: null, name: null, size: null });
    assert.equal(await queues.restore({ name: "sales-operations.quote-pdf", jobId: `quote-pdf-${quote.id}`, runAt: new Date(), data: {} }), false, "sending has queued the work");
    await Promise.all([make(quote.id), make(quote.id)]);
    const { pdf } = await get(quote.id);
    assert.deepEqual([pdf.status, pdf.name], ["READY", `Quote ${quote.number} v1.pdf`]);
    const files = (await admin.query("select id, parent_type, origin, scan_status, uploaded_by_membership_id from files where parent_id = $1", [quote.id])).rows;
    assert.deepEqual(files, [{ id: pdf.fileId, parent_type: "QUOTE", origin: "GENERATED", scan_status: "CLEAN", uploaded_by_membership_id: null }], "two jobs at once leave one file");
    assert.equal(blobs(), 1);
    assert.equal(scanner.scans, scans, "Folio's own file needs no scanner");
    const got = await pdfOf(await get(quote.id));
    assert.equal(got.status, 200);
    assert.equal(got.bytes.subarray(0, 5).toString(), "%PDF-");
    assert.equal(got.bytes.length, pdf.size);
    assert.match(got.headers.get("content-disposition"), /^attachment; /);
  });

  await t.test("AC-SOP-008 what people typed is printed, never run", async () => {
    // Each of these would stop the engine, or read a file, if any of it were taken as the template's own language.
    const tricks = ['#panic("run")', "#include \"/etc/passwd\"", '#read("child.js")', "$ x^ $ ] ) } \\ `", "</script><script>alert(1)</script>", '"; panic("run"); "'];
    const quote = await withPdf({ note: tricks.join("\n"), lines: tricks.map((name) => line({ name, description: name, unit: "#x" })) });
    assert.equal((await pdfOf(quote)).status, 200);
  });

  await t.test("a large quote and every shipped script print", async () => {
    let seen;
    const render = renderer.render.bind(renderer);
    renderer.render = (document) => {
      seen = document;
      return render(document);
    };
    try {
      await withPdf({ lines: Array.from({ length: 200 }, (_, index) => line({ name: `Line ${index}`, description: "x".repeat(1100) })) });
      assert.equal(seen.lines.length, 200);
      const quote = await withPdf({
        note: "Zażółć gęślą jaźń",
        lines: [
          line({ name: "تركيب كامل", quantity: "2000.5", unitPrice: "6.4", discountPercent: "5" }), line({ name: "התקנה מלאה" }), line({ name: "সম্পূর্ণ ইনস্টলেশন" }), line({ name: "ติดตั้งครบชุด" }), line({ name: "設置 😀" }),
          line({ name: "Х".repeat(200), quantity: "1", unitPrice: "9000000000000" }),
        ],
      });
      assert.deepEqual([seen.workspace, seen.sentOn, seen.validUntil], ["Lantern & Søn <Supply>", ...[day(), day(30)].map((value) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(value)))]);
      assert.deepEqual([seen.lines[0].quantity, seen.lines[0].unitPrice, seen.lines[0].discount, seen.lines[0].total, seen.lines[1].discount], ["2,000.5", "€6.40", "5%", "€12,163.04", ""]);
      assert.equal(seen.lines[5].total, "€9,000,000,000,000.00");
      const fonts = [...fontsIn((await pdfOf(quote)).bytes)].join(" ");
      for (const script of ["IBMPlexSans", "Arabic", "Hebrew", "Bengali", "Thai"]) assert.match(fonts, new RegExp(script), script);
    } finally {
      renderer.render = render;
    }
  });

  await t.test("AC-SOP-008 the PDF of a sent version never changes", async () => {
    const { id: dealId } = await deal();
    const quote = await withPdf({}, dealId);
    const before = await pdfOf(quote);
    for (const as of [owner, rep]) {
      refused(await call("DELETE", T.file, { path: `${at(T.file, { fileId: quote.pdf.fileId })}?expectedVersion=1`, as }), 403, "FORBIDDEN", as.name);
      const renamed = await call("PATCH", T.file, { path: at(T.file, { fileId: quote.pdf.fileId }), as, body: { name: "Other.pdf", expectedVersion: 1 } });
      assert.ok([403, 409].includes(renamed.status), `rename ${renamed.status}`);
    }
    const { rows: [decoy] } = await admin.query("insert into files (workspace_id, parent_type, parent_id, name, blob_key, byte_size, detected_type, sha256, scan_status, origin) select workspace_id, parent_type, parent_id, name, blob_key || 'x', byte_size, detected_type, sha256, scan_status, origin from files where id = $1 returning id", [quote.pdf.fileId]);
    for (const value of [decoy.id, null]) {
      await assert.rejects(admin.query("update quotes set pdf_file_id = $2 where id = $1", [quote.id, value]), { constraint: "quotes_pdf_immutable" });
    }
    await admin.query("delete from files where id = $1", [decoy.id]);

    // A rename, a revision and an answer all leave it as it was.
    await admin.query("update companies set name = 'Atlas Renamed' where id = $1", [company.id]);
    const next = ok(await revise(rep, quote.id, quote.rowVersion), 201);
    ok(await send(rep, next.id, next.rowVersion));
    await make(quote.id);
    await make(next.id);
    await admin.query("update companies set name = 'Atlas Freight' where id = $1", [company.id]);
    const old = await get(quote.id);
    assert.deepEqual([old.status, old.pdf], ["SUPERSEDED", quote.pdf]);
    assert.deepEqual((await pdfOf(old)).bytes, before.bytes);
    const newer = await get(next.id);
    assert.equal(newer.pdf.name, `Quote ${quote.number} v2.pdf`);
    assert.notEqual(newer.pdf.fileId, quote.pdf.fileId);
  });

  await t.test("a PDF is as visible as its deal", async () => {
    const quote = await withPdf();
    assert.equal((await pdfOf(quote, owner)).status, 200);
    for (const as of [otherRep, outsider]) assert.equal((await pdfOf(quote, as)).status, 404, as.name);
    assert.equal((await download(at(T.content, { fileId: quote.pdf.fileId }))).status, 401);
  });

  await t.test("a crash, an endless layout and wrong output delay a PDF; the next attempt makes it", async () => {
    const quote = await sent();
    const { entry, timeoutMs } = renderer;
    const programs = { crash: "process.exit(3)", endless: "setInterval(() => {}, 1000)", wrong: "process.stdout.write('not a pdf')" };
    try {
      renderer.timeoutMs = 1500;
      let attempts = 0;
      for (const [name, source] of Object.entries(programs)) {
        renderer.entry = join(blobDir, `${name}.mjs`);
        writeFileSync(renderer.entry, source);
        const started = Date.now();
        await make(quote.id);
        assert.ok(Date.now() - started < 10_000, name);
        attempts += 1;
        const failed = await row(quote.id);
        assert.deepEqual([failed.pdf_attempts, failed.pdf_file_id], [attempts, null], name);
        const minutes = (failed.pdf_due_at - Date.now()) / 60_000;
        assert.ok(minutes > 2 ** (attempts - 1) - 0.5 && minutes <= 2 ** (attempts - 1) + 0.5, `${name} waits ${minutes} minutes`);
      }
    } finally {
      Object.assign(renderer, { entry, timeoutMs });
    }
    assert.equal((await get(quote.id)).pdf.status, "DELAYED");
    await admin.query("update quotes set pdf_attempts = 50 where id = $1", [quote.id]);
    renderer.entry = join(blobDir, "crash.mjs");
    await make(quote.id);
    renderer.entry = entry;
    const late = ((await row(quote.id)).pdf_due_at - Date.now()) / 60_000;
    assert.ok(late > 59 && late < 61, `at most an hour, not ${late} minutes`);

    // The sweep takes what is due, and only that.
    const job = () => queues.restore({ name: "sales-operations.quote-pdf", jobId: `quote-pdf-${quote.id}`, runAt: new Date(), data: {} });
    const queue = await queues.connected("jobs");
    await queue.remove(`quote-pdf-${quote.id}`);
    await pdfs.sweep();
    assert.equal(await queue.getJob(`quote-pdf-${quote.id}`), undefined, "not due yet");
    await admin.query("update quotes set pdf_due_at = now() - interval '1 second' where id = $1", [quote.id]);
    await pdfs.sweep();
    assert.equal(await job(), false, "queued by the sweep");
    await make(quote.id);
    assert.equal((await get(quote.id)).pdf.status, "READY");
  });

  await t.test("a full storage delays the PDF and leaves nothing behind", async () => {
    const { id: dealId } = await deal();
    const kept = [];
    for (;;) {
      const data = new FormData();
      data.append("file", new Blob([Buffer.concat([samples.pdf, Buffer.alloc(900 * 1024)])]), "a.pdf");
      const res = await call("POST", T.files, { path: at(T.files, { parentType: "deals", parentId: dealId }), as: rep, body: data, headers: { "Idempotency-Key": randomUUID() } });
      if (res.status !== 201) break;
      kept.push(res.body.data.id);
    }
    assert.ok(kept.length > 0);
    await admin.query("update files set byte_size = byte_size + 1024 * 1024 where id = $1", [kept[0]]);
    const before = blobs();
    const quote = await sent({}, dealId);
    assert.equal(quote.status, "SENT", "sending never waits for the PDF");
    await make(quote.id);
    assert.equal((await get(quote.id)).pdf.status, "DELAYED");
    assert.equal(blobs(), before);
    assert.equal(await count("select count(*) from files where parent_id = $1", [quote.id]), 0);
    await admin.query("update files set scan_status = 'PENDING_DELETE' where id = any($1)", [kept]);
    await settling.sweep();
    await make(quote.id);
    assert.equal((await get(quote.id)).pdf.status, "READY");
  });

  await t.test("AC-SOP-009 a link opens the quote and its PDF without cookies and counts the views", async () => {
    const quote = await sent({ note: "Delivery included.", contactId: null });
    const { link, url } = ok(await share(rep, quote.id), 201);
    assert.match(url, new RegExp(`^${origin}/q/[A-Za-z0-9_-]{43}$`));
    const token = tokenOf(url);
    assert.deepEqual([link.viewCount, link.lastViewedAt, link.createdBy, link.expiresAt], [0, null, { membershipId: repId, name: "Rae Rep" }, `${day(61)}T00:00:00.000Z`]);
    const saved = await linkRow(link.id);
    assert.deepEqual(saved.token_hash, createHash("sha256").update(token).digest(), "only the hash is kept");
    assert.ok(!JSON.stringify(await get(quote.id)).includes(token), "the address is shown once");
    const log = await admin.query("select action, changes from audit_logs where entity_id = $1 and action like 'quote-link%'", [quote.id]);
    assert.deepEqual(log.rows, [{ action: "quote-link.created", changes: { number: quote.number, version: 1, linkId: link.id, expiresOn: day(60) } }]);

    const first = await visit(token);
    assert.equal(first.status, 200);
    assert.equal(first.body.data.pdfReady, false);
    assert.equal((await sharePdf(token)).status, 404, "no PDF yet");
    await make(quote.id);
    const second = await visit(token, { Cookie: outsider.cookie });
    assert.equal(second.body.data.pdfReady, true);
    const got = await sharePdf(token);
    assert.deepEqual([got.status, got.headers.get("content-type"), got.headers.get("content-disposition")], [200, "application/pdf", `attachment; filename="Quote ${quote.number} v1.pdf"`]);
    assert.deepEqual(got.bytes, (await pdfOf(await get(quote.id))).bytes);
    const [seen] = (await get(quote.id)).links;
    assert.equal(seen.viewCount, 2, "a download is not a view");
    assert.ok(Date.now() - Date.parse(seen.lastViewedAt) < 60_000);
    await Promise.all(Array.from({ length: 10 }, () => visit(token)));
    assert.equal((await linkRow(link.id)).view_count, 12, "views at once are all counted");
  });

  await t.test("AC-SOP-010 the page shows that quote's fields only, and nobody keeps or indexes it", async () => {
    const { id: dealId } = await deal({ companyId: company.id, contacts: [{ contactId: contact.id, isPrimary: true }] });
    const quote = await withPdf({ contactId: contact.id, note: "Delivery included.", lines: [{ productId: product.id, quantity: "2", discountPercent: "10" }] }, dealId);
    const token = tokenOf(ok(await share(rep, quote.id), 201).url);
    const page = await visit(token);
    assert.deepEqual(page.body.data, {
      workspaceName: "Lantern & Søn <Supply>", currency: "EUR", number: quote.number, version: 1, status: "SENT", sentOn: day(), validUntil: day(30), companyName: "Atlas Freight", contactName: "Kwame Mensah", note: "Delivery included.",
      lines: [{ name: "Installation", sku: "IN-1", description: "On site.", unit: "day", quantity: "2.000", unitPrice: "125.50", discountPercent: "10.00", lineTotal: "225.90" }],
      subtotal: "225.90", pdfReady: true,
    });
    const text = JSON.stringify(page.body);
    for (const secret of [ws.id, quote.id, dealId, contact.id, company.id, repId, "Secret margin", "777", "Rae Rep", "kwame@"]) assert.ok(!text.includes(secret), secret);
    for (const res of [page, await sharePdf(token), await visit(unknown())]) {
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(res.headers.get("set-cookie"), null);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
    }
    for (const res of [page, await sharePdf(token)]) assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) assert.ok((await fetch(`${base}/public/quotes/${token}`, { method })).status >= 400, method);
  });

  await t.test("AC-SOP-009 an unknown, malformed, stopped or expired link and a closed workspace answer the same", async () => {
    const quote = await withPdf();
    const link = async () => {
      const made = ok(await share(rep, quote.id), 201);
      return { id: made.link.id, token: tokenOf(made.url) };
    };
    const same = async (token, label) => {
      const answers = [await visit(token), await fetch(`${base}/public/quotes/${token}/pdf`).then(async (res) => ({ status: res.status, body: await res.json() }))];
      for (const { status, body } of answers) {
        const { requestId: _requestId, ...error } = body.error;
        assert.deepEqual([status, error], [404, { code: "NOT_FOUND", message: "Not found." }], label);
      }
    };
    await same(unknown(), "unknown");
    for (const wrong of ["x", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}!`, quote.id, "%00", "%27%20or%201=1"]) await same(wrong, wrong);

    const stopped = await link();
    assert.equal((await stop(rep, quote.id, stopped.id)).status, 204);
    await same(stopped.token, "stopped");
    assert.equal((await stop(rep, quote.id, stopped.id)).status, 204, "again changes nothing");
    assert.equal(await count("select count(*) from audit_logs where action = 'quote-link.revoked' and entity_id = $1", [quote.id]), 1);
    assert.equal((await linkRow(stopped.id)).view_count, 0, "a refused visit is no view");
    // Stopped after the request was let in: the page and the PDF look at the link once more.
    const letIn = { id: stopped.id, workspaceId: ws.id, active: true };
    for (const answer of [() => app.get(QuoteLinks).show(letIn), () => app.get(QuoteLinks).download(letIn)]) await assert.rejects(answer, (error) => error.getStatus() === 404);
    assert.equal((await linkRow(stopped.id)).view_count, 0);
    const expired = await link();
    assert.equal((await visit(expired.token)).status, 200);
    await admin.query("update quote_share_links set created_at = now() - interval '2 days', expires_at = now() - interval '1 second' where id = $1", [expired.id]);
    await same(expired.token, "expired");
    assert.deepEqual((await get(quote.id)).links, [], "only working links are listed");

    const kept = await link();
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '7 days', erasure_requested_by = $2 where id = $1", [ws.id, ownerId]);
    await same(kept.token, "a workspace that waits for erasure");
    const pending = await one("update quotes set pdf_due_at = null where id = $1 returning id", [quote.id]);
    assert.ok(pending);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [ws.id]);
    assert.equal((await visit(kept.token)).status, 200, "and it opens again when that is withdrawn");
  });

  await t.test("AC-SOP-009 only a sent, accepted or declined quote gets a link", async () => {
    const waiting = await draft();
    refused(await share(rep, waiting.id), 409, "QUOTE_NOT_SHAREABLE", "draft");
    for (const answer of [accept, decline]) {
      const quote = await sent();
      ok(await answer(rep, quote.id, quote.rowVersion));
      const { url } = ok(await share(rep, quote.id), 201);
      assert.equal((await visit(tokenOf(url))).body.data.status, answer === accept ? "ACCEPTED" : "DECLINED");
    }
    const quote = await sent();
    const token = tokenOf(ok(await share(rep, quote.id), 201).url);
    const next = ok(await revise(rep, quote.id, quote.rowVersion), 201);
    assert.equal((await visit(token)).body.data.status, "SENT", "a draft of the next version changes nothing for the customer");
    refused(await share(rep, next.id), 409, "QUOTE_NOT_SHAREABLE", "the new draft");
    ok(await send(rep, next.id, next.rowVersion));
    refused(await share(rep, quote.id), 409, "QUOTE_NOT_SHAREABLE", "replaced");
    const old = (await visit(token)).body.data;
    assert.deepEqual([old.status, old.version], ["SUPERSEDED", 1], "an address already given still opens, and says so");

    const late = await sent();
    const lateToken = tokenOf(ok(await share(rep, late.id), 201).url);
    await endOn(late.id, day(-1));
    refused(await share(rep, late.id), 409, "QUOTE_EXPIRED", "past its day, before the job marks it");
    assert.equal((await visit(lateToken)).body.data.status, "EXPIRED");
  });

  await t.test("a link ends by the day chosen, at most 30 days after the quote", async () => {
    const quote = await sent({ validUntil: day(10) });
    for (const [expiresOn, label] of [[day(-1), "yesterday"], [day(41), "past the end"], ["", "empty"], ["2026-02-30", "no such day"], ["tomorrow", "words"], [5, "a number"], [null, "null"]]) {
      const error = refused(await share(rep, quote.id, { expiresOn }), 400, "INVALID_INPUT", label);
      assert.ok(error.details.expiresOn, label);
    }
    refused(await share(rep, quote.id, { expiresOn: day(5), viewCount: 9 }), 400, "INVALID_INPUT", "an unknown field");
    assert.equal(ok(await share(rep, quote.id, { expiresOn: day(40) }), 201).link.expiresAt, `${day(41)}T00:00:00.000Z`, "the last day counts");
    assert.equal(ok(await share(rep, quote.id, { expiresOn: day() }), 201).link.expiresAt, `${day(1)}T00:00:00.000Z`, "so does today");
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/New_York"]) {
      await admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
      const today = zoneDay(zone);
      const { link } = ok(await share(rep, quote.id, { expiresOn: today }), 201);
      const end = new Date(link.expiresAt);
      assert.equal(new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(end - 1)), today, `${zone} until midnight there`);
      assert.notEqual(new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(end), today, zone);
      await stop(rep, quote.id, link.id);
    }
    await admin.query("update workspaces set timezone = 'UTC' where id = $1", [ws.id]);

    const accepted = await sent();
    ok(await accept(rep, accepted.id, accepted.rowVersion));
    await endOn(accepted.id, day(-31));
    refused(await share(rep, accepted.id), 409, "LINK_PERIOD_OVER");
    await endOn(accepted.id, day(-30));
    assert.equal(ok(await share(rep, accepted.id), 201).link.expiresAt, `${day(1)}T00:00:00.000Z`);
  });

  await t.test("a quote has at most 5 working links, however many are made at once", async () => {
    const quote = await sent();
    const made = await Promise.all(Array.from({ length: 9 }, () => share(rep, quote.id)));
    assert.deepEqual(made.map((res) => res.status).sort(), [201, 201, 201, 201, 201, 409, 409, 409, 409]);
    refused(made.find((res) => res.status === 409), 409, "LINK_LIMIT");
    const { links } = await get(quote.id);
    assert.equal(links.length, 5);
    assert.equal(new Set(made.flatMap((res) => res.body.data?.url ?? [])).size, 5);
    assert.equal((await stop(rep, quote.id, links[0].id)).status, 204);
    ok(await share(rep, quote.id), 201);
    refused(await share(rep, quote.id), 409, "LINK_LIMIT");
  });

  await t.test("a link asked for while another is being made waits, and is counted after it", async () => {
    const quote = await sent();
    for (let i = 0; i < 4; i++) ok(await share(rep, quote.id), 201);
    let asked;
    await admin.query("begin");
    try {
      await admin.query("select id from quotes where id = $1 for update", [quote.id]);
      await admin.query("insert into quote_share_links (workspace_id, quote_id, token_hash, expires_at, created_by_membership_id) values ($1, $2, $3, now() + interval '1 day', $4)", [ws.id, quote.id, randomBytes(32), repId]);
      asked = share(rep, quote.id);
      const waiting = () => count("select count(distinct pid) from pg_locks where not granted");
      for (let i = 0; i < 200 && (await waiting()) === 0; i++) await new Promise((done) => setTimeout(done, 25));
      assert.equal(await waiting(), 1, "the request waits for the quote");
    } finally {
      await admin.query("commit");
    }
    refused(await asked, 409, "LINK_LIMIT");
    assert.equal((await get(quote.id)).links.length, 5);
  });

  await t.test("AC-SOP-007 whoever may edit the deal makes and stops links", async () => {
    const quote = await sent();
    const dealId = quote.deal.id;
    const { link } = ok(await share(owner, quote.id), 201);
    for (const as of [otherRep, outsider]) {
      refused(await share(as, quote.id), 404, "NOT_FOUND", as.name);
      refused(await stop(as, quote.id, link.id), 404, "NOT_FOUND", as.name);
    }
    refused(await share(outsider, quote.id, {}, at(T.links, { workspaceId: other.id, quoteId: quote.id })), 404, "NOT_FOUND", "through another workspace");
    refused(await share(undefined, quote.id), 401, "UNAUTHORIZED");
    refused(await share(rep, "nope"), 400, "INVALID_INPUT");
    refused(await stop(rep, quote.id, randomUUID()), 404, "NOT_FOUND");
    refused(await stop(rep, (await sent()).id, link.id), 404, "NOT_FOUND", "another quote's link");
    const forged = await call("POST", T.links, { path: at(T.links, { quoteId: quote.id }), as: rep, body: {}, headers: { Origin: "https://evil.example" } });
    assert.equal(forged.status, 403);
    await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_membership_id, access, created_by_membership_id) values ($1, 'DEAL', $2, $3, 'READ', $4)", [ws.id, dealId, otherRepId, ownerId]);
    refused(await share(otherRep, quote.id), 403, "FORBIDDEN", "a reader");
    refused(await stop(otherRep, quote.id, link.id), 403, "FORBIDDEN", "a reader");
    assert.equal((await get(quote.id, otherRep)).links.length, 1, "a reader sees that it is shared");

    const { version } = ok(await call("GET", T.deal, { path: at(T.deal, { dealId }), as: owner }));
    assert.equal((await call("DELETE", T.deal, { path: `${at(T.deal, { dealId })}?expectedVersion=${version}`, as: owner })).status, 204);
    refused(await share(rep, quote.id), 409, "DEAL_ARCHIVED");
    assert.equal((await stop(rep, quote.id, link.id)).status, 204, "an archived deal's link can still be stopped");
  });

  await t.test("the database keeps links to their workspace, and what they open", async () => {
    const quote = await sent();
    const { link, url } = ok(await share(rep, quote.id), 201);
    const as = async (setting, value, query, params = []) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config($1, $2, true)", [setting, value]);
        return (await appRole.query(query, params)).rows;
      } finally {
        await appRole.query("rollback");
      }
    };
    assert.equal((await appRole.query("select * from quote_share_links")).rowCount, 0);
    assert.equal((await as("app.workspace_id", other.id, "select * from quote_share_links")).length, 0);
    assert.equal((await as("app.workspace_id", ws.id, "select * from quote_share_links where id = $1", [link.id])).length, 1);
    assert.equal((await appRole.query("select * from quote_link_targets")).rowCount, 0);
    const hash = createHash("sha256").update(tokenOf(url)).digest("hex");
    assert.deepEqual(await as("app.public_target_hash", hash, "select * from quote_link_targets"), [{ link_id: link.id, workspace_id: ws.id, active: true }]);
    for (const set of ["expires_at = now() + interval '9 years'", "quote_id = gen_random_uuid()", "token_hash = decode(repeat('00', 32), 'hex')"]) {
      await assert.rejects(as("app.workspace_id", ws.id, `update quote_share_links set ${set}`), { code: "42501" }, set);
    }
    await assert.rejects(as("app.workspace_id", ws.id, "delete from quote_share_links"), { code: "42501" });
  });

  await t.test("AC-COM-022 an email can carry a quote's PDF, found by deal, contact or company", async () => {
    const { id: dealId } = await deal({ title: "Atlas rollout", companyId: company.id, contacts: [{ contactId: contact.id, isPrimary: true }] });
    const quote = await withPdf({}, dealId);
    const refusedQuote = await withPdf({}, dealId);
    ok(await decline(rep, refusedQuote.id, refusedQuote.rowVersion));
    await sent({}, dealId);
    const documents = (as, query) => call("GET", T.documents, { path: `${at(T.documents)}?${query}`, as });
    const wanted = { quoteId: quote.id, number: quote.number, version: 1, dealTitle: "Atlas rollout", fileId: quote.pdf.fileId, name: quote.pdf.name, size: quote.pdf.size };
    assert.deepEqual(ok(await documents(rep, `dealId=${dealId}`)), [wanted], "not a declined one, nor one without its PDF");
    for (const query of [`contactId=${contact.id}`, `companyId=${company.id}`]) {
      const found = ok(await documents(rep, query));
      assert.deepEqual(found.find((entry) => entry.quoteId === quote.id), wanted, query);
      assert.ok(!found.some((entry) => entry.quoteId === refusedQuote.id));
      // Records the reader can't see say nothing: an empty list or the same 404 as a missing one.
      const hidden = await documents(otherRep, query);
      assert.ok(hidden.status === 404 || ok(hidden).length === 0, query);
    }
    refused(await documents(otherRep, `dealId=${dealId}`), 404, "NOT_FOUND");
    refused(await documents(outsider, `dealId=${dealId}`), 404, "NOT_FOUND");
    for (const wrong of ["", `dealId=${dealId}&contactId=${contact.id}`, "dealId=x", `dealId=${dealId}&limit=5`]) refused(await documents(rep, wrong), 400, "INVALID_INPUT", wrong);

    const copied = ok(await call("POST", T.copy, { path: at(T.copy), as: rep, body: { fileId: quote.pdf.fileId } }), 201);
    assert.equal(copied.name, quote.pdf.name);
    refused(await call("POST", T.copy, { path: at(T.copy), as: otherRep, body: { fileId: quote.pdf.fileId } }), 404, "NOT_FOUND");
  });

  await t.test("AC-SOP-013 an erased workspace keeps no PDF and no link", async () => {
    const quote = await withPdf();
    const token = tokenOf(ok(await share(rep, quote.id), 201).url);
    assert.ok(blobs() > 0);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now(), erasure_requested_by = $2 where id = $1", [ws.id, ownerId]);
    const waiting = await one("update quotes set pdf_due_at = now() where workspace_id = $1 and pdf_file_id is null and status <> 'DRAFT' returning id", [ws.id]);
    await make(waiting.id);
    assert.equal((await row(waiting.id)).pdf_file_id, null, "no PDF is made for a workspace that waits for erasure");
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.equal(blobs(), 0);
    for (const table of ["quote_share_links", "quotes", "files"]) assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
    assert.equal((await visit(token)).status, 404);
  });
});

test("TC-SOP-004 a server without a file store says that it makes no PDF, and links still work", async (t) => {
  const { user, workspace, admin, cleanup } = await startStack(t, "folio_quote_documents_off_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const ws = await workspace("No Store", [{ user: owner, role: "OWNER" }]);
  const at = (tpl, ids = {}) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
  const post = async (tpl, body, ids, status = 201) => {
    const res = await call("POST", tpl, { path: at(tpl, ids), as: owner, body, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const pipeline = await post(T.pipelines, { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] });
  const { id: dealId } = await post(T.deals, { title: "Deal", amount: "1", pipelineId: pipeline.id, stageId: pipeline.stages[0].id });
  const quote = await post(T.ofDeal, { lines: [{ name: "Work", quantity: "1", unitPrice: "10" }] }, { dealId });
  const sent = await post(T.send, { expectedVersion: quote.rowVersion }, { quoteId: quote.id }, 200);
  assert.equal(sent.pdf.status, "UNAVAILABLE");
  await app.get(QuotePdfs).make({ workspaceId: ws.id, id: quote.id });
  const { rows: [row] } = await admin.query("select pdf_attempts, pdf_due_at from quotes where id = $1", [quote.id]);
  assert.equal(row.pdf_attempts, 0);
  assert.ok(row.pdf_due_at, "it is made once the server has a store");
  const { url } = await post(T.links, {}, { quoteId: quote.id });
  const page = await call("GET", T.shared, { path: `/public/quotes/${tokenOf(url)}` });
  assert.deepEqual([page.status, page.body.data.pdfReady], [200, false]);
});
