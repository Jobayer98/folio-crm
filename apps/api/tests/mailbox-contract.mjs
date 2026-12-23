import assert from "node:assert/strict";
import { AttachmentTooLarge, SendRefused } from "../dist/communication/adapters.js";
import { GrantRefused, ProviderThrottled, ProviderUnavailable } from "../dist/integrations/public.js";
import { SafeHttpError, hostAllowed } from "../dist/platform/safe-http.js";

const day = 86_400_000;
export const DAY_MS = day;

/** What a reader makes of an email as it was sent: its text, and its files with their decoded names. */
export function readMail(raw) {
  const split = (bytes) => {
    const at = bytes.indexOf("\r\n\r\n");
    const headers = new Map();
    for (const line of bytes.subarray(0, at).toString("utf8").replace(/\r\n /g, " ").split("\r\n")) headers.set(line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 2));
    return { headers, content: bytes.subarray(at + 4) };
  };
  const decoded = ({ content }) => Buffer.from(content.toString("latin1"), "base64");
  const whole = split(raw);
  const boundary = /^multipart\/mixed; boundary="([^"]+)"$/.exec(whole.headers.get("content-type"))?.[1];
  if (!boundary) return { headers: whole.headers, text: decoded(whole).toString("utf8"), files: [] };
  const pieces = whole.content.toString("latin1").split(`--${boundary}`);
  assert.equal(pieces.at(-1), "--\r\n", "the last boundary closes the email");
  const [text, ...files] = pieces.slice(1, -1).map((piece) => split(Buffer.from(piece.slice(2), "latin1")));
  const nameOf = (value) => {
    const plain = /filename="((?:[^"\\]|\\.)*)"/.exec(value)?.[1];
    if (plain !== undefined) return plain.replace(/\\(.)/g, "$1");
    return decodeURIComponent([...value.matchAll(/filename\*\d+\*=([^;]*)/g)].map((match) => match[1].trim()).join("").replace(/^UTF-8''/, ""));
  };
  return {
    headers: whole.headers,
    text: decoded(text).toString("utf8"),
    files: files.map((file) => ({ name: nameOf(file.headers.get("content-disposition")), type: file.headers.get("content-type"), content: decoded(file) })),
  };
}

/**
 * Stands in for the safe HTTP client, which has its own tests: it refuses a host the adapter did not declare and hands
 * every other request to `serve({ method, url, headers, body, bytes })`, which answers `{ status, json }`, or `raw` for
 * a body that is not JSON. `fail` holds errors
 * or answers for the next matching requests: `{ when: /regex on "METHOD url"/, status, json, code }`.
 */
export function fakeHttp(serve) {
  const http = {
    requests: [],
    fail: [],
    async request(endpoint, { method, url, headers = {}, body }) {
      const target = new URL(url);
      if (target.protocol !== "https:" || !hostAllowed(target.hostname, endpoint.allowedHosts)) throw new SafeHttpError("HOST_NOT_ALLOWED");
      const bytes = Buffer.from(body ?? "");
      const request = { method, url: target, headers, body: bytes.toString("utf8"), bytes };
      http.requests.push(request);
      const planned = http.fail.findIndex(({ when }) => when.test(`${method} ${url}`));
      const plan = planned >= 0 ? http.fail.splice(planned, 1)[0] : null;
      if (plan?.code) throw new SafeHttpError(plan.code);
      const { status = 200, json = {}, raw } = plan ?? (await serve(request));
      return { status, headers: {}, body: raw ?? Buffer.from(JSON.stringify(json)) };
    },
  };
  return http;
}

/** Reads until the adapter says there is no more, as a sync does. */
export async function readAll(inbound, mailbox, cursor, since = new Date(Date.now() - 30 * day)) {
  const messages = [];
  const cursors = [];
  let more = true;
  while (more) {
    const page = await inbound.changes("token", mailbox, cursor, since);
    messages.push(...page.messages);
    ({ cursor, more } = page);
    cursors.push(cursor);
    assert.ok(cursors.length < 50, "the read ends");
    assert.ok(Buffer.byteLength(cursor) <= 2048, "a cursor fits its column");
  }
  return { messages, cursor, cursors };
}

/**
 * TC-COM-007: what every mailbox adapter must do, whatever the provider. `provider` is a fake of the provider's API:
 * `http` (from `fakeHttp`), `mailbox`, `add(fields)` stores a message and returns its ID, `expire(cursor)` makes the
 * change position too old, `sent()` lists what was sent as `{ to, cc, subject, text, files, messageId, inReplyTo, threadId }`,
 * and `routes` names requests: `{ read, list, send, file }` as regular expressions. `add` takes
 * `files: [{ name, type, content, shown }]`; one that is `shown` is a picture inside the layout.
 */
export async function mailboxContract(t, { adapter, provider }) {
  const { http, mailbox, routes } = provider;
  const { inbound, outbound } = adapter;
  const mail = (fields = {}) => ({
    key: "k-1",
    rfcMessageId: "k-1@lanternbay.test",
    retry: false,
    from: { address: mailbox.address, name: "Lantern Bay" },
    to: ["mei@harborline.test"],
    cc: [],
    subject: "Liner sizes",
    text: "Yes.",
    references: [],
    ...fields,
  });

  await t.test("reads the window, then only what is new; nothing is read twice or missed", async () => {
    for (let i = 0; i < 45; i += 1) provider.add({ subject: `Old ${i}`, at: Date.now() - 2 * day + i * 1000 });
    provider.add({ subject: "Too old", at: Date.now() - 40 * day });
    const first = await readAll(inbound, mailbox, null);
    assert.equal(first.messages.length, 45);
    assert.equal(new Set(first.messages.map((message) => message.externalId)).size, 45);
    assert.ok(first.cursors.length > 1, "in pages");
    assert.deepEqual((await readAll(inbound, mailbox, first.cursor)).messages, []);
    const ids = Array.from({ length: 23 }, (_, i) => provider.add({ subject: `New ${i}` }));
    const next = await readAll(inbound, mailbox, first.cursor);
    assert.deepEqual(next.messages.map((message) => message.externalId).sort(), ids.sort());
    provider.cursor = next.cursor;
  });

  await t.test("a message arriving while the window is read is not missed", async () => {
    const since = new Date(Date.now() - 30 * day);
    const page = await inbound.changes("token", mailbox, null, since);
    assert.equal(page.more, true);
    const late = provider.add({ subject: "Arrived meanwhile" });
    const rest = await readAll(inbound, mailbox, page.cursor, since);
    const after = await readAll(inbound, mailbox, rest.cursor, since);
    assert.ok([...rest.messages, ...after.messages].some((message) => message.externalId === late));
  });

  await t.test("a position the provider has forgotten reads the window again", async () => {
    provider.expire(provider.cursor);
    const again = await readAll(inbound, mailbox, provider.cursor);
    assert.ok(again.messages.length > 60);
    provider.cursor = again.cursor;
  });

  await t.test("a message keeps who, when, its thread and its text; names are decoded", async () => {
    // A minute old by the time it shows: providers do not show mail the moment it arrives.
    const at = Date.now() - 60_000;
    const id = provider.add({
      at,
      thread: "t-9",
      from: { address: "Mei.Tanaka@Harborline.test", name: "Tanaka, Méi" },
      to: [{ address: mailbox.address }, { address: "ops@harborline.test", name: "Ops" }],
      cc: [{ address: "boss@harborline.test" }],
      subject: "Größe für Januar",
      messageId: "<m-9@harborline.test>",
      inReplyTo: "<m-8@lanternbay.test>",
      text: "Grüße\nMéi",
    });
    const { messages, cursor } = await readAll(inbound, mailbox, provider.cursor);
    const [found] = messages;
    assert.equal(messages.length, 1);
    assert.deepEqual(
      { ...found, from: { ...found.from, address: found.from.address.toLowerCase() }, html: undefined, references: undefined },
      {
        externalId: id,
        threadId: "t-9",
        rfcMessageId: "<m-9@harborline.test>",
        inReplyTo: "<m-8@lanternbay.test>",
        from: { address: "mei.tanaka@harborline.test", name: "Tanaka, Méi" },
        to: [{ address: mailbox.address }, { address: "ops@harborline.test", name: "Ops" }],
        cc: [{ address: "boss@harborline.test" }],
        subject: "Größe für Januar",
        sentAt: new Date(at).toISOString(),
        text: "Grüße\nMéi",
        sent: false,
        html: undefined,
        references: undefined,
      },
    );
    provider.cursor = cursor;
  });

  await t.test("HTML alone becomes readable text; mail the member sent is marked; drafts and junk are left out", async () => {
    provider.add({ html: "<style>p{}</style><p>Hello&nbsp;<b>there</b> &amp; you</p><script>alert(1)</script><p>Bye &#233;</p>", text: null });
    provider.add({ folder: "SENT", from: { address: mailbox.address }, subject: "From me" });
    provider.add({ folder: "DRAFT", subject: "Unfinished" });
    provider.add({ folder: "SPAM", subject: "Win" });
    const { messages, cursor } = await readAll(inbound, mailbox, provider.cursor);
    assert.deepEqual(messages.map((message) => message.sent).sort(), [false, true]);
    assert.equal(messages.find((message) => !message.sent).text, "Hello there & you\nBye é");
    provider.cursor = cursor;
  });

  await t.test("AC-COM-022 names an email's files, without pictures of its layout, and reads each one's bytes", async () => {
    const binary = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256));
    const id = provider.add({
      html: '<p>See <img src="cid:logo@x"></p>',
      files: [
        { name: "Größe – März.pdf", type: "application/pdf", content: binary },
        { name: "logo.png", type: "image/png", content: Buffer.from("logo"), shown: "logo@x" },
        { name: "empty.txt", type: "text/plain", content: Buffer.alloc(0) },
      ],
    });
    const { messages, cursor } = await readAll(inbound, mailbox, provider.cursor);
    provider.cursor = cursor;
    const [found] = messages;
    const files = found.attachments === "ASK" ? await inbound.attachments("token", mailbox, id) : found.attachments;
    assert.deepEqual(files.map((file) => [file.name, file.size]), [["Größe – März.pdf", 5000], ["empty.txt", 0]]);
    const [pdf] = files;
    assert.deepEqual(await inbound.attachment("token", mailbox, id, pdf.externalId), binary);
    assert.deepEqual(await inbound.attachment("token", mailbox, id, pdf.externalId), binary, "a second time too");
    assert.equal(await inbound.attachment("token", mailbox, id, "none"), null, "no such file");
    assert.equal(await inbound.attachment("token", mailbox, "gone", pdf.externalId), null, "no such email");
    for (const [plan, expected] of [
      [{ code: "RESPONSE_TOO_LARGE" }, AttachmentTooLarge],
      [{ status: 401 }, GrantRefused],
      [{ status: 429 }, ProviderThrottled],
      [{ code: "THROTTLED" }, ProviderThrottled],
      [{ status: 500 }, ProviderUnavailable],
      [{ code: "TIMEOUT" }, ProviderUnavailable],
    ]) {
      http.fail.push({ when: routes.file, ...plan });
      await assert.rejects(inbound.attachment("token", mailbox, id, pdf.externalId), expected, JSON.stringify(plan));
    }
  });

  await t.test("reading failures are told apart: refused, may pass, and slow down", async () => {
    for (const [plan, expected, why] of [
      [{ status: 401 }, GrantRefused, "an access that no longer works"],
      [{ status: 500 }, ProviderUnavailable, "the provider's own fault"],
      [{ code: "TIMEOUT" }, ProviderUnavailable, "no answer"],
      [{ status: 429 }, ProviderThrottled, "too many requests"],
      [{ code: "THROTTLED" }, ProviderThrottled, "Folio's own limit"],
    ]) {
      http.fail.push({ when: routes.read, ...plan });
      await assert.rejects(inbound.changes("token", mailbox, provider.cursor, new Date()), expected, why);
    }
    // The position did not move: the next read still finds what is new.
    const id = provider.add({ subject: "After the outage" });
    const { messages, cursor } = await readAll(inbound, mailbox, provider.cursor);
    assert.deepEqual(messages.map((message) => message.externalId), [id]);
    provider.cursor = cursor;
  });

  await t.test("sends plain text in its thread, with nothing a value could add to the headers", async () => {
    const before = provider.sent().length;
    const answer = await outbound.send(
      "token",
      mail({
        from: { address: mailbox.address, name: 'Lantern "Bay" Söhne' },
        cc: ["ops@harborline.test"],
        subject: "Re: Größe\r\nBcc: thief@evil.test",
        text: "Grüße\nHana",
        inReplyTo: "m-9@harborline.test",
        references: ["m-8@lanternbay.test", "m-9@harborline.test"],
        threadId: "t-9",
      }),
    );
    const sent = provider.sent().at(-1);
    assert.equal(provider.sent().length, before + 1);
    assert.equal(answer.externalId, sent.id);
    assert.deepEqual([sent.to, sent.cc, sent.bcc ?? []], [["mei@harborline.test"], ["ops@harborline.test"], []]);
    assert.equal(sent.subject, "Re: Größe Bcc: thief@evil.test");
    assert.equal(sent.text.replace(/\r\n/g, "\n").trim(), "Grüße\nHana");
    assert.equal(sent.messageId, "<k-1@lanternbay.test>");
    assert.equal(sent.inReplyTo, "<m-9@harborline.test>");
  });

  await t.test("AC-COM-022 sends files whole, whatever their names, in the same thread", async () => {
    assert.ok(outbound.maxAttachmentBytes >= 1024 * 1024);
    const content = Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 31) % 256));
    const long = `${"Angebot für Größe ".repeat(10)}日本.pdf`;
    const attachments = [
      { name: "Offer.pdf", type: "application/pdf", content },
      { name: long, type: "application/pdf", content: Buffer.from("%PDF") },
      { name: 'a"b\\c\r\nBcc: thief@evil.test.txt', type: "text/plain", content: Buffer.alloc(0) },
    ];
    const answer = await outbound.send("token", mail({ key: "k-7", rfcMessageId: "k-7@lanternbay.test", threadId: "t-9", inReplyTo: "m-9@harborline.test", text: "Files\nbelow", attachments }));
    const sent = provider.sent().at(-1);
    assert.equal(answer.externalId, sent.id);
    assert.equal(sent.text.replace(/\r\n/g, "\n"), "Files\nbelow");
    assert.deepEqual([sent.messageId, sent.inReplyTo, sent.bcc ?? []], ["<k-7@lanternbay.test>", "<m-9@harborline.test>", []]);
    assert.deepEqual(sent.files.map((file) => [file.name, file.type]), [["Offer.pdf", "application/pdf"], [long, "application/pdf"], ['a"b\\c Bcc: thief@evil.test.txt', "text/plain"]]);
    assert.ok(sent.files.every((file, i) => file.content.equals(attachments[i].content)), "every byte arrives");
    assert.ok(sent.longestLine <= 100, `lines stay short: ${sent.longestLine}`);
    for (const [plan, expected] of [[{ status: 400 }, SendRefused], [{ status: 413 }, SendRefused], [{ status: 401 }, GrantRefused], [{ code: "TIMEOUT" }, ProviderUnavailable]]) {
      http.fail.push({ when: routes.send, ...plan });
      await assert.rejects(outbound.send("token", mail({ key: "k-8", rfcMessageId: "k-8@lanternbay.test", attachments })), expected, JSON.stringify(plan));
    }
  });

  await t.test("a second attempt finds the email that already went out, and sends only when there is none", async () => {
    const before = provider.sent().length;
    const again = await outbound.send("token", mail({ retry: true }));
    assert.equal(provider.sent().length, before, "not sent twice");
    assert.equal(again.externalId, provider.sent().find((sent) => sent.messageId === "<k-1@lanternbay.test>").id);
    await outbound.send("token", mail({ retry: true, key: "k-2", rfcMessageId: "k-2@lanternbay.test" }));
    assert.equal(provider.sent().length, before + 1);
  });

  await t.test("sending failures are told apart too", async () => {
    const before = provider.sent().length;
    for (const [plan, expected] of [
      [{ status: 400 }, SendRefused],
      [{ status: 401 }, GrantRefused],
      [{ status: 429 }, ProviderUnavailable],
      [{ status: 503 }, ProviderUnavailable],
      [{ code: "TIMEOUT" }, ProviderUnavailable],
    ]) {
      http.fail.push({ when: routes.send, ...plan });
      await assert.rejects(outbound.send("token", mail({ key: "k-3", rfcMessageId: "k-3@lanternbay.test" })), expected, JSON.stringify(plan));
    }
    assert.equal(provider.sent().length, before);
  });
}
