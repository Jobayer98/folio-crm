import { createHmac } from "node:crypto";
import { Inject, Injectable, Module } from "@nestjs/common";
import { ApiModule } from "../dist/app.js";
import { MailboxAdapters } from "../dist/communication/adapters.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { Participants } from "../dist/platform/public.js";

export const FAKEMAIL_SECRET = "mail-webhook-secret";

/**
 * A mailbox provider that exists only in tests. Connecting with OAuth code `x` connects `x@lanternbay.test`. `box(address)`
 * is that mailbox's messages, oldest first, which the adapter reads two a page; `mail(fields)` makes one message. Set
 * FAKEMAIL_APP_ID and FAKEMAIL_WEBHOOK_SECRET (FAKEMAIL_SECRET) before creating the app from `TestRoot`.
 */
export function fakeMailbox() {
  const mailboxes = new Map();
  const issued = [];
  const box = (address) => {
    if (!mailboxes.has(address)) mailboxes.set(address, []);
    return mailboxes.get(address);
  };
  const adapter = {
    authorizer: {
      pkce: true,
      authorizationUrl: ({ state }) => new URL(`https://auth.mail.test/authorize?state=${state}`),
      async exchange({ code }) {
        issued.push(code);
        return { accessToken: `access-${code}`, refreshToken: `refresh-${code}`, scopes: ["mail.read"] };
      },
      async revoke() {},
      async account() {
        const code = issued.at(-1);
        return { id: code, name: `Mailbox ${code}`, address: `${code}@lanternbay.test` };
      },
    },
    verifier: { verify: (raw, headers, secrets) => secrets.some((secret) => createHmac("sha256", secret).update(raw).digest("hex") === headers["x-mail-signature"]) },
    parser: {
      notices: (raw) =>
        JSON.parse(raw.toString()).changes.map((change) => ({
          kind: "mailbox-changed",
          externalAccountId: change.account,
          externalObjectId: change.id,
          occurredAt: new Date().toISOString(),
          payload: change,
        })),
    },
  };
  const inbound = {
    calls: [],
    async changes(token, mailbox, cursor, since) {
      inbound.calls.push({ token, address: mailbox.address, cursor, since });
      const all = box(mailbox.address);
      const from = cursor === null ? 0 : Number(cursor);
      const page = all.slice(from, from + 2);
      return { messages: page, cursor: String(from + page.length), more: from + page.length < all.length };
    },
    /** Which messages' files were asked for, and which files were read, as "message/file". */
    listed: [],
    fetched: [],
    /** Files by message ID, for a message with `attachments: "ASK"`. */
    files: new Map(),
    /** A file's bytes by "message/file"; a function is called instead, to throw or answer null. */
    contents: new Map(),
    async attachments(_token, _mailbox, messageId) {
      inbound.listed.push(messageId);
      return inbound.files.get(messageId) ?? [];
    },
    async attachment(_token, _mailbox, messageId, attachmentId) {
      const key = `${messageId}/${attachmentId}`;
      inbound.fetched.push(key);
      const content = inbound.contents.get(key) ?? null;
      return typeof content === "function" ? content() : content;
    },
  };
  // `calls` holds what was sent; `next` answers the next send instead, once.
  const outbound = {
    maxAttachmentBytes: 1024 * 1024,
    calls: [],
    next: null,
    async send(token, mail) {
      outbound.calls.push({ token, mail });
      const answer = outbound.next;
      outbound.next = null;
      return answer ? answer(mail) : { externalId: `sent-${mail.key}` };
    },
  };
  class TestProviders {
    constructor(providers, participants) {
      this.providers = providers;
      this.participants = participants;
    }
    onModuleInit() {
      this.providers.register(
        {
          code: "fakemail",
          name: "Fakemail",
          category: "MAILBOX",
          authKind: "OAUTH2",
          intake: "PER_APP",
          capabilities: [],
          allowedHosts: ["auth.mail.test"],
          scopes: ["mail.read"],
          appConfig: ["FAKEMAIL_APP_ID"],
          ceilingByCapability: {},
          webhookSecretVar: "FAKEMAIL_WEBHOOK_SECRET",
          verification: { notePath: "apps/api/tests/fake-mailbox.mjs", verifiedOn: "2026-12-22" },
        },
        adapter,
      );
      this.participants.register(MailboxAdapters, { name: "fakemail", impl: { inbound, outbound } });
    }
  }
  Injectable()(TestProviders);
  Inject(IntegrationProviders)(TestProviders, undefined, 0);
  Inject(Participants)(TestProviders, undefined, 1);
  class TestRoot {}
  Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProviders] })(TestRoot);

  let sequence = 0;
  const mail = (fields) => {
    sequence += 1;
    return {
      externalId: `m-${sequence}`,
      rfcMessageId: `<msg-${sequence}@mail.test>`,
      from: { address: "someone@elsewhere.test" },
      to: [],
      cc: [],
      subject: `Message ${sequence}`,
      sentAt: new Date(Date.UTC(2026, 11, 1, 9, 0, sequence)).toISOString(),
      text: `Body ${sequence}`,
      sent: false,
      ...fields,
    };
  };
  return { TestRoot, box, mail, inbound, outbound };
}
