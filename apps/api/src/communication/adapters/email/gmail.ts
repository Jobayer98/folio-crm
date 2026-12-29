import { createHash, createPublicKey, randomUUID, verify as verifySignature, type JsonWebKey, type KeyObject } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  GrantRefused,
  IntegrationProviders,
  ProviderThrottled,
  ProviderUnavailable,
  judgeCredentials,
  type NormalizedNotice,
  type ProviderAdapter,
  type ReceivedHeaders,
} from "../../../integrations/public.js";
import { Participants, SafeHttp, SafeHttpError, type ProviderEndpoint } from "../../../platform/public.js";
import { AttachmentTooLarge, MailboxAdapters, SendRefused, type MailAttachment, type MailboxChanges, type MailboxMessage, type OutboundMail } from "../../adapters.js";
import { decodeText, decodeWords, parseAddresses, parseSender, rfcMessage, textOfHtml } from "./mime.js";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const UPLOAD = "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart";
const TOKEN = "https://oauth2.googleapis.com/token";
const KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"] as const;
const HOSTS = ["gmail.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com"] as const;
const endpoint: ProviderEndpoint = { provider: "gmail", allowedHosts: HOSTS, maxResponseBytes: 5 * 1024 * 1024 };
/** Reading one message costs 60 of the 6,000 units a user has each minute, so 90 requests stay below it. */
const reading: ProviderEndpoint = { ...endpoint, ratePerMinute: 90 };
/** A file comes as base64 in JSON, so the client's 25 MiB hold about 18 MiB of it. */
const fetching: ProviderEndpoint = { ...reading, maxResponseBytes: 25 * 1024 * 1024, timeoutMs: 30_000 };
const uploading: ProviderEndpoint = { ...endpoint, timeoutMs: 30_000 };
const PAGE = 20;
const PARALLEL = 5;
const KEYS_MS = 3_600_000;
/** An unknown key asks Google again at most this often, so forged tokens cannot make Folio call Google each time. */
const KEYS_RETRY_MS = 300_000;
const CLOCK_SKEW_SECONDS = 60;
/** Folders whose messages are not correspondence. */
const SKIPPED = new Set(["DRAFT", "SPAM", "TRASH", "CHAT"]);

interface Part {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
}
interface GmailMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: Part;
}
interface ListPage {
  messages?: Array<{ id?: string }>;
  nextPageToken?: string;
}
interface HistoryPage {
  history?: Array<{ id?: string; messagesAdded?: Array<{ message?: { id?: string } }> }>;
  nextPageToken?: string;
  historyId?: string;
}

const headerOf = (part: Part | undefined, name: string) => part?.headers?.find((header) => header.name?.toLowerCase() === name)?.value;
const idsIn = (value: string | undefined) => value?.match(/<[^<>\s]+>/g) ?? [];

/** The body of the first part of a type that is not an attachment, depth first. */
function bodyOf(part: Part | undefined, type: string, depth = 0): string | undefined {
  if (!part || depth > 20) return undefined;
  if (part.mimeType?.toLowerCase() === type && !part.filename && part.body?.data) {
    const charset = /charset="?([\w-]{1,40})/i.exec(headerOf(part, "content-type") ?? "")?.[1];
    return decodeText(Buffer.from(part.body.data, "base64url"), charset);
  }
  for (const child of part.parts ?? []) {
    const found = bodyOf(child, type, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Every part, depth first, without what is inside an attached email: that belongs to the attached one. */
function partsOf(part: Part | undefined, depth = 0): Part[] {
  if (!part || depth > 20) return [];
  const inside = part.mimeType?.toLowerCase() === "message/rfc822" ? [] : (part.parts ?? []);
  return [part, ...inside.flatMap((child) => partsOf(child, depth + 1))];
}

/** The files, by part ID: Gmail documents it as fixed. A picture that the HTML shows by its Content-ID is left out. */
function filesOf(message: GmailMessage, html: string | undefined): MailAttachment[] {
  return partsOf(message.payload).flatMap((part) => {
    const attachedEmail = part.mimeType?.toLowerCase() === "message/rfc822";
    if (!part.partId || (!part.filename && !attachedEmail)) return [];
    const contentId = headerOf(part, "content-id")?.replace(/[<>\s]/g, "");
    if (contentId && html?.includes(`cid:${contentId}`)) return [];
    return [{ externalId: part.partId, name: decodeWords(part.filename || "Attached email.eml"), size: part.body?.size ?? 0 }];
  });
}

/** A Gmail message as Folio's port describes it, or null for a draft, spam, trash, or one without a sender. */
function messageOf(message: GmailMessage): MailboxMessage | null {
  const labels = message.labelIds ?? [];
  const from = parseSender(headerOf(message.payload, "from"));
  if (!message.id || !from || labels.some((label) => SKIPPED.has(label))) return null;
  const html = bodyOf(message.payload, "text/html");
  const attachments = filesOf(message, html);
  const rfcMessageId = idsIn(headerOf(message.payload, "message-id"))[0];
  const inReplyTo = idsIn(headerOf(message.payload, "in-reply-to"))[0];
  return {
    externalId: message.id,
    ...(message.threadId ? { threadId: message.threadId } : {}),
    ...(rfcMessageId ? { rfcMessageId } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    references: idsIn(headerOf(message.payload, "references")),
    from,
    to: parseAddresses(headerOf(message.payload, "to")),
    cc: parseAddresses(headerOf(message.payload, "cc")),
    subject: decodeWords(headerOf(message.payload, "subject") ?? ""),
    sentAt: new Date(Number(message.internalDate)).toISOString(),
    text: bodyOf(message.payload, "text/plain") ?? (html ? textOfHtml(html) : ""),
    ...(html ? { html } : {}),
    ...(attachments.length ? { attachments } : {}),
    sent: labels.includes("SENT"),
  };
}

/** Why Gmail refused: rate reasons come as 403 as well as 429. */
function reasonOf(body: Buffer): string {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as { error?: { errors?: Array<{ reason?: string }> } | string };
    return typeof parsed.error === "string" ? parsed.error : (parsed.error?.errors?.[0]?.reason ?? "");
  } catch {
    return "";
  }
}

/** The provider's answer to a request it could not serve as asked; the caller knows what 400 and 404 mean there. */
class GmailRefusal extends Error {
  constructor(readonly status: number) {
    super(`Gmail answered ${status}.`);
  }
}

/**
 * Gmail (docs/integrations/providers/gmail.md): sign-in, reading, sending and push notices, over the safe HTTP client.
 * Offered only when the server has Google's client credentials. Push is optional; without it the five-minute poll reads.
 */
@Injectable()
export class Gmail implements OnModuleInit {
  private keys = new Map<string, KeyObject>();
  private keysReadAt = 0;
  /** Gmail takes 25 MB with the encoding, which adds a third. */
  readonly maxAttachmentBytes = 18 * 1024 * 1024;

  constructor(
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(SafeHttp) private readonly http: SafeHttp,
  ) {}

  onModuleInit() {
    this.providers.register(
      {
        code: "gmail",
        name: "Gmail",
        category: "MAILBOX",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: ["subscriptions"],
        allowedHosts: HOSTS,
        scopes: SCOPES,
        appConfig: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
        ceilingByCapability: {},
        // Pub/Sub signs with Google's keys: what the receiver holds is the identity it accepts, not a secret.
        webhookSecretVar: "GMAIL_PUSH_SERVICE_ACCOUNT",
        webhookEvents: ["Gmail mailbox change (Pub/Sub)"],
        verification: { notePath: "docs/integrations/providers/gmail.md", verifiedOn: "2026-12-22" },
      },
      this.provider,
    );
    this.participants.register(MailboxAdapters, { name: "gmail", impl: { inbound: this, outbound: this } });
  }

  readonly provider: ProviderAdapter = {
    authorizer: {
      pkce: true,
      authorizationUrl: async ({ state, codeChallenge, redirectUri, scopes }) => {
        const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        url.search = new URLSearchParams({
          client_id: (await this.providers.app("gmail")).clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: scopes.join(" "),
          state,
          // Without both, Google gives no refresh token to someone who connected before.
          access_type: "offline",
          prompt: "consent",
          ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}),
        }).toString();
        return url;
      },
      exchange: ({ code, codeVerifier, redirectUri }) =>
        this.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
      refresh: (refreshToken) => this.token({ grant_type: "refresh_token", refresh_token: refreshToken }),
      revoke: async ({ accessToken, refreshToken }) => {
        const token = refreshToken ?? accessToken;
        if (token) await this.post("https://oauth2.googleapis.com/revoke", { token });
      },
      account: async ({ accessToken }) => {
        const profile = await this.api<{ emailAddress?: string }>(accessToken, "GET", "/profile");
        if (!profile.emailAddress) throw new ProviderUnavailable("Gmail named no address.");
        const address = profile.emailAddress.toLowerCase();
        return { id: address, name: address, address };
      },
    },
    verifier: { verify: (_raw, headers, [identity]) => this.verified(headers, identity?.toString() ?? "") },
    parser: { notices: (raw) => this.notices(raw) },
    subscriptions: {
      subscribe: async (accessToken) => {
        const topicName = process.env.GMAIL_PUBSUB_TOPIC;
        if (!topicName) return undefined;
        const { expiration } = await this.api<{ expiration?: string }>(accessToken, "POST", "/watch", { topicName });
        return expiration;
      },
      unsubscribe: async (accessToken) => {
        if (process.env.GMAIL_PUBSUB_TOPIC) await this.api(accessToken, "POST", "/stop", {});
      },
    },
    // Google looks at the registration first and at the grant after it, and no grant is spent on this.
    check: async ({ clientId, secret }) => {
      const { status, body } = await this.post(TOKEN, { client_id: clientId ?? "", client_secret: secret, grant_type: "refresh_token", refresh_token: "folio-credential-check" });
      judgeCredentials(status, reasonOf(body));
    },
  };

  /**
   * Cursors: `f:<historyId>:<after>:<pageToken>` while the history window is read, then `h:<historyId>`. The history
   * position is taken before the window is read, so nothing that arrives meanwhile is missed.
   */
  async changes(accessToken: string, mailbox: { address: string }, cursor: string | null, since: Date): Promise<MailboxChanges> {
    const key = keyOf(mailbox.address);
    const read = <T>(path: string) => this.api<T>(accessToken, "GET", path, undefined, reading, key);
    const [kind, position = "", after = "", ...page] = (cursor ?? "").split(":");
    try {
      if (kind === "h") return await this.history(read, position);
      if (kind === "f") return await this.window(read, position, after, page.join(":"));
    } catch (error) {
      // The history position or the page is too old for Gmail: read the window again.
      if (!(error instanceof GmailRefusal) || (error.status !== 404 && error.status !== 400)) throw unexpected(error);
    }
    try {
      const { historyId } = await read<{ historyId?: string }>("/profile");
      if (!historyId) throw new ProviderUnavailable("Gmail gave no history position.");
      return await this.window(read, historyId, String(Math.floor(since.getTime() / 1000)), "");
    } catch (error) {
      throw unexpected(error);
    }
  }

  private async window(read: Read, position: string, after: string, pageToken: string): Promise<MailboxChanges> {
    const query = new URLSearchParams({ maxResults: String(PAGE), q: `after:${after} -in:chats -in:drafts`, ...(pageToken ? { pageToken } : {}) });
    const page = await read<ListPage>(`/messages?${query}`);
    // Gmail lists the newest first.
    const messages = await this.fetch(read, (page.messages ?? []).flatMap((message) => message.id ?? []).reverse());
    return page.nextPageToken
      ? { messages, cursor: `f:${position}:${after}:${page.nextPageToken}`, more: true }
      : { messages, cursor: `h:${position}`, more: false };
  }

  private async history(read: Read, position: string): Promise<MailboxChanges> {
    const query = new URLSearchParams({ startHistoryId: position, historyTypes: "messageAdded", maxResults: String(PAGE) });
    const page = await read<HistoryPage>(`/history?${query}`);
    const records = page.history ?? [];
    const ids = records.flatMap((record) => (record.messagesAdded ?? []).flatMap((added) => added.message?.id ?? []));
    const last = records.at(-1)?.id;
    const more = Boolean(page.nextPageToken && last);
    return { messages: await this.fetch(read, [...new Set(ids)]), cursor: `h:${more ? last : (page.historyId ?? position)}`, more };
  }

  /** The messages, in the order asked, a few at a time. One deleted meanwhile is left out. */
  private async fetch(read: Read, ids: readonly string[]): Promise<MailboxMessage[]> {
    const found: MailboxMessage[] = [];
    for (let start = 0; start < ids.length; start += PARALLEL) {
      const batch = await Promise.all(ids.slice(start, start + PARALLEL).map((id) => this.message(read, id)));
      for (const message of batch) if (message) found.push(message);
    }
    return found;
  }

  private async message(read: Read, id: string): Promise<MailboxMessage | null> {
    const path = `/messages/${encodeURIComponent(id)}`;
    try {
      return messageOf(await read<GmailMessage>(`${path}?format=full`));
    } catch (error) {
      if (error instanceof GmailRefusal && error.status === 404) return null;
      // One huge email never stops the mailbox: it is kept with its headers and no text.
      if (error instanceof TooLarge) return messageOf(await read<GmailMessage>(`${path}?format=metadata`));
      throw error;
    }
  }

  /** The attachment ID Gmail gives is not said to last, so the message is read again to find the part. */
  async attachment(accessToken: string, mailbox: { address: string }, messageId: string, attachmentId: string): Promise<Buffer | null> {
    const key = keyOf(mailbox.address);
    const path = `/messages/${encodeURIComponent(messageId)}`;
    try {
      const message = await this.api<GmailMessage>(accessToken, "GET", `${path}?format=full`, undefined, reading, key);
      const part = partsOf(message.payload).find((entry) => entry.partId === attachmentId);
      if (!part) return null;
      if (part.body?.data) return Buffer.from(part.body.data, "base64url");
      if (!part.body?.attachmentId) return null;
      const { data } = await this.api<{ data?: string }>(accessToken, "GET", `${path}/attachments/${encodeURIComponent(part.body.attachmentId)}`, undefined, fetching, key).catch((error: unknown) => {
        throw error instanceof TooLarge ? new AttachmentTooLarge("The file is too large to read.") : error;
      });
      return data === undefined ? null : Buffer.from(data, "base64url");
    } catch (error) {
      if (error instanceof GmailRefusal && error.status === 404) return null;
      throw unexpected(error);
    }
  }

  async send(accessToken: string, mail: OutboundMail) {
    try {
      if (mail.retry) {
        const query = new URLSearchParams({ q: `rfc822msgid:${mail.rfcMessageId}`, maxResults: "1" });
        const [found] = (await this.api<{ messages?: Array<{ id?: string; threadId?: string }> }>(accessToken, "GET", `/messages?${query}`)).messages ?? [];
        if (found?.id) return { externalId: found.id, threadId: found.threadId };
      }
      const thread = mail.threadId ? { threadId: mail.threadId } : {};
      const sent = mail.attachments?.length
        ? await this.upload(accessToken, thread, rfcMessage(mail))
        : await this.api<{ id?: string; threadId?: string }>(accessToken, "POST", "/messages/send", { raw: rfcMessage(mail).toString("base64url"), ...thread });
      if (!sent.id) throw new ProviderUnavailable("Gmail gave the sent message no ID.");
      return { externalId: sent.id, threadId: sent.threadId };
    } catch (error) {
      if (error instanceof GmailRefusal && (error.status === 400 || error.status === 413)) throw new SendRefused("Gmail refused the message.");
      throw unexpected(error);
    }
  }

  /** Sending with files: the thread as JSON and then the email itself, which spares encoding it once more. */
  private async upload(accessToken: string, thread: { threadId?: string }, email: Buffer): Promise<{ id?: string; threadId?: string }> {
    const boundary = `folio-upload-${randomUUID()}`;
    const response = await this.call(uploading, {
      method: "POST",
      url: UPLOAD,
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": `multipart/related; boundary="${boundary}"` },
      body: Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(thread)}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`),
        email,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    return this.answer(response);
  }

  private async token(form: Record<string, string>) {
    const { clientId, clientSecret } = await this.providers.app("gmail");
    const { status, body } = await this.post(TOKEN, { client_id: clientId, client_secret: clientSecret, ...form });
    // `unauthorized_client`: the grant was given to another registration of Folio, before the client ID was replaced.
    if (status >= 400 && status < 500 && ["invalid_grant", "unauthorized_client"].includes(reasonOf(body))) throw new GrantRefused("Google refused the grant.");
    if (status !== 200) throw new ProviderUnavailable(`Google's token endpoint answered ${status}.`);
    const granted = JSON.parse(body.toString("utf8")) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
    const scopes = (granted.scope ?? "").split(" ").filter(Boolean);
    // Google lets a person untick a permission. A mailbox Folio can read but not send from, or the reverse, is refused.
    if (!granted.access_token || !SCOPES.every((scope) => scopes.includes(scope))) throw new GrantRefused("Not every permission was granted.");
    return {
      accessToken: granted.access_token,
      ...(granted.refresh_token ? { refreshToken: granted.refresh_token } : {}),
      ...(granted.expires_in ? { expiresAt: new Date(Date.now() + granted.expires_in * 1000) } : {}),
      scopes,
    };
  }

  private post(url: string, form: Record<string, string>) {
    return this.call(endpoint, { method: "POST", url, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  }

  private async api<T>(accessToken: string, method: "GET" | "POST", path: string, body?: object, through = endpoint, key?: string): Promise<T> {
    const response = await this.call(through, {
      method,
      url: `${API}${path}`,
      ...(key ? { connectionId: key } : {}),
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return this.answer<T>(response);
  }

  private answer<T>({ status, body }: { status: number; body: Buffer }): T {
    if (status >= 200 && status < 300) return (body.length ? JSON.parse(body.toString("utf8")) : {}) as T;
    const reason = reasonOf(body);
    if (status === 429 || (status === 403 && /ratelimit|quota|dailylimit/i.test(reason))) throw new ProviderThrottled("Gmail's limit is reached.");
    if (status === 401 || status === 403) throw new GrantRefused("Gmail refused the grant.");
    if (status === 400 || status === 404 || status === 413) throw new GmailRefusal(status);
    throw new ProviderUnavailable(`Gmail answered ${status}.`);
  }

  private async call(through: ProviderEndpoint, request: Parameters<SafeHttp["request"]>[1]) {
    try {
      return await this.http.request(through, request);
    } catch (error) {
      if (!(error instanceof SafeHttpError)) throw error;
      if (error.code === "RESPONSE_TOO_LARGE") throw new TooLarge("The answer is too large.");
      throw error.code === "THROTTLED" ? new ProviderThrottled("Paused by the rate limit.") : new ProviderUnavailable(error.code);
    }
  }

  /** The push request's token (Pub/Sub): Google's signature, issuer, audience, the one service account, and its expiry. */
  private async verified(headers: ReceivedHeaders, identity: string): Promise<boolean> {
    const audience = process.env.GMAIL_PUSH_AUDIENCE;
    const header = headers.authorization;
    const [, token] = typeof header === "string" ? (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(header) ?? []) : [];
    if (!audience || !identity || !token) return false;
    const [head = "", claims = "", signature = ""] = token.split(".");
    try {
      const { alg, kid } = JSON.parse(Buffer.from(head, "base64url").toString("utf8")) as { alg?: string; kid?: string };
      if (alg !== "RS256" || !kid) return false;
      const key = await this.key(kid);
      if (!key || !verifySignature("RSA-SHA256", Buffer.from(`${head}.${claims}`), key, Buffer.from(signature, "base64url"))) return false;
      const said = JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as { iss?: string; aud?: string; email?: string; email_verified?: boolean; exp?: number };
      return (
        (said.iss === "https://accounts.google.com" || said.iss === "accounts.google.com") &&
        said.aud === audience &&
        said.email === identity &&
        said.email_verified === true &&
        typeof said.exp === "number" &&
        said.exp + CLOCK_SKEW_SECONDS > Date.now() / 1000
      );
    } catch {
      return false;
    }
  }

  private async key(kid: string): Promise<KeyObject | undefined> {
    const age = Date.now() - this.keysReadAt;
    if (age > KEYS_MS || (!this.keys.has(kid) && age > KEYS_RETRY_MS)) {
      const { status, body } = await this.call(endpoint, { method: "GET", url: KEYS });
      if (status === 200) {
        const { keys = [] } = JSON.parse(body.toString("utf8")) as { keys?: Array<JsonWebKey & { kid?: string }> };
        this.keys = new Map(keys.flatMap((key) => (key.kid ? [[key.kid, createPublicKey({ key, format: "jwk" })] as const] : [])));
        this.keysReadAt = Date.now();
      }
    }
    return this.keys.get(kid);
  }

  /** A push names a mailbox that changed and nothing else; one that cannot be read is acknowledged and dropped. */
  private notices(raw: Buffer): NormalizedNotice[] {
    try {
      const { message } = JSON.parse(raw.toString("utf8")) as { message?: { data?: string; messageId?: string } };
      const { emailAddress } = JSON.parse(Buffer.from(message?.data ?? "", "base64").toString("utf8")) as { emailAddress?: string };
      if (!message?.messageId || !emailAddress) return [];
      return [{ kind: "mailbox-changed", externalAccountId: emailAddress.toLowerCase(), externalObjectId: message.messageId.slice(0, 200), occurredAt: new Date().toISOString() }];
    } catch {
      return [];
    }
  }
}

/** Names a mailbox in the rate limit without its address. */
const keyOf = (address: string) => createHash("sha256").update(address).digest("hex").slice(0, 32);

type Read = <T>(path: string) => Promise<T>;
class TooLarge extends ProviderUnavailable {}
/** A refusal no caller expected is a failure that may pass, not a crash. */
const unexpected = (error: unknown) => (error instanceof GmailRefusal ? new ProviderUnavailable(error.message) : error);
