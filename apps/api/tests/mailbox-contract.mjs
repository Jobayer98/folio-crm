import assert from "node:assert/strict";
import { SendRefused } from "../dist/communication/adapters.js";
import { GrantRefused, ProviderThrottled, ProviderUnavailable } from "../dist/integrations/public.js";
import { SafeHttpError, hostAllowed } from "../dist/platform/safe-http.js";

const day = 86_400_000;
export const DAY_MS = day;

/**
 * Stands in for the safe HTTP client, which has its own tests: it refuses a host the adapter did not declare and hands
 * every other request to `serve({ method, url, headers, body })`, which answers `{ status, json }`. `fail` holds errors
 * or answers for the next matching requests: `{ when: /regex on "METHOD url"/, status, json, code }`.
 */
export function fakeHttp(serve) {
  const http = {
    requests: [],
    fail: [],
    async request(endpoint, { method, url, headers = {}, body }) {
      const target = new URL(url);
      if (target.protocol !== "https:" || !hostAllowed(target.hostname, endpoint.allowedHosts)) throw new SafeHttpError("HOST_NOT_ALLOWED");
      const text = body === undefined ? "" : Buffer.from(body).toString("utf8");
      const request = { method, url: target, headers, body: text };
      http.requests.push(request);
      const planned = http.fail.findIndex(({ when }) => when.test(`${method} ${url}`));
      const plan = planned >= 0 ? http.fail.splice(planned, 1)[0] : null;
      if (plan?.code) throw new SafeHttpError(plan.code);
      const { status = 200, json = {} } = plan ?? (await serve(request));
      return { status, headers: {}, body: Buffer.from(JSON.stringify(json)) };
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
 * change position too old, `sent()` lists what was sent as `{ to, cc, subject, text, messageId, inReplyTo, threadId }`,
 * and `routes` names requests: `{ read, list, send }` as regular expressions.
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

  await t.test("a second attempt finds the email that already went out, and sends only when there is none", async () => {
    const before = provider.sent().length;
    const again = await outbound.send("token", mail({ retry: true }));
    assert.equal(provider.sent().length, before, "not sent twice");
    assert.equal(again.externalId, provider.sent().at(-1).id);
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
