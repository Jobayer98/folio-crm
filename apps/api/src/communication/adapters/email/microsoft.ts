import { createHash, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { GrantRefused, IntegrationProviders, ProviderThrottled, ProviderUnavailable, judgeCredentials, type NormalizedNotice, type ProviderAdapter } from "../../../integrations/public.js";
import { Participants, SafeHttp, SafeHttpError, type ProviderEndpoint } from "../../../platform/public.js";
import { AttachmentTooLarge, MailboxAdapters, SendRefused, type MailAddress, type MailAttachment, type MailboxChanges, type MailboxMessage, type OutboundMail } from "../../adapters.js";
import { rfcMessage, textOfHtml } from "./mime.js";

const API = "https://graph.microsoft.com/v1.0";
const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPES = ["offline_access", "User.Read", "Mail.Read", "Mail.Send"] as const;
const HOSTS = ["graph.microsoft.com", "login.microsoftonline.com"] as const;
const endpoint: ProviderEndpoint = { provider: "microsoft", allowedHosts: HOSTS, maxResponseBytes: 10 * 1024 * 1024 };
/** Microsoft allows 10,000 requests per mailbox in ten minutes; this stays well below. */
const reading: ProviderEndpoint = { ...endpoint, ratePerMinute: 300 };
const fetching: ProviderEndpoint = { ...reading, maxResponseBytes: 25 * 1024 * 1024, timeoutMs: 30_000 };
const ATTACHMENTS = 50;
const PAGE = 20;
const MAX_PAGE = 1000;
/** How many messages already taken a cursor remembers; it must fit 2 KiB. One forgotten is read again and not stored twice. */
const REMEMBERED = 150;
/** A message can appear a little after the time it was received: the next read starts this much earlier. */
const OVERLAP_MS = 600_000;
const FOLDERS_MS = 86_400_000;
const SUBSCRIPTION_MS = 6 * 86_400_000;
const SKIPPED = ["drafts", "junkemail", "deleteditems", "outbox", "conversationhistory"] as const;
const FIELDS = "id,conversationId,internetMessageId,internetMessageHeaders,subject,from,toRecipients,ccRecipients,receivedDateTime,isDraft,parentFolderId,hasAttachments";

interface Recipient {
  emailAddress?: { address?: string; name?: string };
}
interface GraphMessage {
  id?: string;
  conversationId?: string;
  internetMessageId?: string;
  internetMessageHeaders?: Array<{ name?: string; value?: string }>;
  subject?: string | null;
  from?: Recipient;
  toRecipients?: Recipient[];
  ccRecipients?: Recipient[];
  receivedDateTime?: string;
  isDraft?: boolean;
  parentFolderId?: string;
  /** Microsoft does not count pictures of the layout here. */
  hasAttachments?: boolean;
  body?: { contentType?: string; content?: string };
}
interface Folders {
  skipped: Set<string>;
  sent: string | null;
  readAt: number;
}

/** Names a mailbox in the rate limit without its address. */
const keyOf = (address: string) => createHash("sha256").update(address).digest("hex").slice(0, 32);
const short = (id: string) => createHash("sha256").update(id).digest("base64url").slice(0, 8);
const people = (entries: readonly Recipient[] | undefined): MailAddress[] =>
  (entries ?? []).flatMap(({ emailAddress }) => {
    const address = emailAddress?.address?.trim().toLowerCase();
    // Outlook repeats the address as the name when there is none.
    const name = emailAddress?.name?.trim();
    return address ? [{ address, ...(name && name.toLowerCase() !== address ? { name } : {}) }] : [];
  });

/** Microsoft's answer to a request it could not serve as asked; the caller knows what 400, 404 and 413 mean there. */
class GraphRefusal extends Error {
  constructor(readonly status: number) {
    super(`Microsoft Graph answered ${status}.`);
  }
}
class TooLarge extends ProviderUnavailable {}

/** Where reading goes on: from the time `at`, without the messages in `seen`, which are already taken. */
interface Position {
  at: string;
  seen: string[];
}
const cursorOf = ({ at, seen }: Position) => `${at}|${seen.slice(-REMEMBERED).join("")}`;
const positionOf = (cursor: string): Position | null => {
  const [at = "", seen = ""] = cursor.split("|");
  return Number.isNaN(Date.parse(at)) ? null : { at, seen: seen.match(/.{8}/g) ?? [] };
};

/**
 * Outlook mail through Microsoft Graph (docs/integrations/providers/microsoft.md): sign-in, reading, sending and
 * push notices, over the safe HTTP client. Offered only when the server has Microsoft's client credentials.
 */
@Injectable()
export class Microsoft365 implements OnModuleInit {
  private readonly folders = new Map<string, Folders>();
  /** Larger files need an upload session and with it `Mail.ReadWrite`, which Folio does not ask for. */
  readonly maxAttachmentBytes = 2 * 1024 * 1024;

  constructor(
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(SafeHttp) private readonly http: SafeHttp,
  ) {}

  onModuleInit() {
    this.providers.register(
      {
        code: "microsoft",
        name: "Microsoft 365",
        category: "MAILBOX",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: ["subscriptions"],
        allowedHosts: HOSTS,
        scopes: SCOPES,
        appConfig: ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
        ceilingByCapability: {},
        webhookSecretVar: "MICROSOFT_PUSH_SECRET",
        webhookEvents: ["messages: created"],
        verification: { notePath: "docs/integrations/providers/microsoft.md", verifiedOn: "2026-12-22" },
      },
      this.provider,
    );
    this.participants.register(MailboxAdapters, { name: "microsoft", impl: { inbound: this, outbound: this } });
  }

  /** Microsoft documents no way for an app to revoke a grant, so disconnecting only forgets the tokens. */
  readonly provider: ProviderAdapter = {
    authorizer: {
      pkce: true,
      authorizationUrl: async ({ state, codeChallenge, redirectUri, scopes }) => {
        const url = new URL(`${LOGIN}/authorize`);
        url.search = new URLSearchParams({
          client_id: (await this.providers.app("microsoft")).clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          response_mode: "query",
          scope: scopes.join(" "),
          state,
          // A member may be signed in to several accounts: they choose the mailbox.
          prompt: "select_account",
          ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}),
        }).toString();
        return url;
      },
      exchange: ({ code, codeVerifier, redirectUri }) =>
        this.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
      refresh: (refreshToken) => this.token({ grant_type: "refresh_token", refresh_token: refreshToken }),
      account: async ({ accessToken }) => {
        const me = await this.api<{ id?: string; mail?: string | null; userPrincipalName?: string }>(accessToken, "GET", "/me?$select=id,mail,userPrincipalName");
        const address = (me.mail || me.userPrincipalName || "").toLowerCase();
        if (!me.id || !address.includes("@")) throw new ProviderUnavailable("Microsoft named no mailbox.");
        return { id: me.id.toLowerCase(), name: address, address };
      },
    },
    verifier: {
      verify: (raw, _headers, [secret]) => this.verified(raw, secret),
      validate: (query) => {
        const token = query.validationToken;
        return process.env.MICROSOFT_PUSH_URL && token && token.length <= 4096 ? token : null;
      },
    },
    parser: { notices: (raw) => this.notices(raw) },
    subscriptions: {
      subscribe: async (accessToken) => {
        const notificationUrl = process.env.MICROSOFT_PUSH_URL;
        const clientState = process.env.MICROSOFT_PUSH_SECRET;
        if (!notificationUrl || !clientState) return undefined;
        const expirationDateTime = new Date(Date.now() + SUBSCRIPTION_MS).toISOString();
        const [current] = await this.ownSubscriptions(accessToken, notificationUrl);
        if (current) {
          await this.api(accessToken, "PATCH", `/subscriptions/${encodeURIComponent(current)}`, { expirationDateTime });
          return current;
        }
        const made = await this.api<{ id?: string }>(accessToken, "POST", "/subscriptions", { changeType: "created", notificationUrl, resource: "/me/messages", expirationDateTime, clientState });
        return made.id;
      },
      unsubscribe: async (accessToken) => {
        const notificationUrl = process.env.MICROSOFT_PUSH_URL;
        if (!notificationUrl) return;
        for (const id of await this.ownSubscriptions(accessToken, notificationUrl)) await this.api(accessToken, "DELETE", `/subscriptions/${encodeURIComponent(id)}`);
      },
    },
    check: async ({ clientId, secret }) => {
      const { status, body } = await this.askForToken(clientId ?? "", secret, { grant_type: "refresh_token", refresh_token: "folio-credential-check", scope: SCOPES.join(" ") });
      judgeCredentials(status, parsed<{ error?: string }>(body)?.error ?? "");
    },
  };

  /**
   * Messages of every folder, by the time they were received, oldest first. Each page starts at the last moment read,
   * because several messages can share one, and each new read a little before it, for messages that appeared late.
   * Those already taken are known from the cursor.
   */
  async changes(accessToken: string, mailbox: { address: string }, cursor: string | null, since: Date): Promise<MailboxChanges> {
    const key = keyOf(mailbox.address);
    const position = (cursor && positionOf(cursor)) || { at: since.toISOString(), seen: [] };
    try {
      const folders = await this.foldersOf(accessToken, key);
      for (let size = PAGE; ; size = Math.min(size * 5, MAX_PAGE)) {
        const rows = await this.list(accessToken, key, position.at, size);
        const fresh = rows.filter((row) => !position.seen.includes(short(row.id ?? "")));
        const more = rows.length === size;
        // A page full of messages already taken says nothing about what follows: ask for a longer one.
        if (more && fresh.length === 0 && size < MAX_PAGE) continue;
        const last = rows.at(-1)?.receivedDateTime;
        const goOn = more && fresh.length > 0;
        const at = !last ? position.at : goOn ? last : new Date(Date.parse(last) - OVERLAP_MS).toISOString();
        const seen = [...position.seen, ...fresh.map((row) => short(row.id ?? ""))];
        return { messages: fresh.flatMap((row) => messageOf(row, folders, mailbox.address) ?? []), cursor: cursorOf({ at, seen }), more: goOn };
      }
    } catch (error) {
      throw unexpected(error);
    }
  }

  private async list(accessToken: string, key: string, from: string, size: number): Promise<GraphMessage[]> {
    const read = async (fields: string) => {
      const query = new URLSearchParams({ $filter: `receivedDateTime ge ${from}`, $orderby: "receivedDateTime asc", $top: String(size), $select: fields });
      return (await this.api<{ value?: GraphMessage[] }>(accessToken, "GET", `/me/messages?${query}`, undefined, reading, key)).value ?? [];
    };
    try {
      return await read(`${FIELDS},body`);
    } catch (error) {
      // Some very large emails never stop the mailbox: the page is kept with headers and no text.
      if (error instanceof TooLarge) return read(FIELDS);
      throw error;
    }
  }

  /** The IDs of the folders whose mail is not correspondence, and of Sent Items. They do not change, so a day is fine. */
  private async foldersOf(accessToken: string, key: string): Promise<Folders> {
    const known = this.folders.get(key);
    if (known && Date.now() - known.readAt < FOLDERS_MS) return known;
    const idOf = async (name: string) => {
      try {
        return (await this.api<{ id?: string }>(accessToken, "GET", `/me/mailFolders/${name}?$select=id`, undefined, reading, key)).id ?? null;
      } catch (error) {
        if (error instanceof GraphRefusal && error.status === 404) return null;
        throw error;
      }
    };
    const skipped = new Set<string>();
    for (const name of SKIPPED) {
      const id = await idOf(name);
      if (id) skipped.add(id);
    }
    const found = { skipped, sent: await idOf("sentitems"), readAt: Date.now() };
    this.folders.set(key, found);
    return found;
  }

  async attachments(accessToken: string, mailbox: { address: string }, messageId: string): Promise<MailAttachment[]> {
    const query = new URLSearchParams({ $select: "id,name,size,isInline", $top: String(ATTACHMENTS) });
    const path = `/me/messages/${encodeURIComponent(messageId)}/attachments?${query}`;
    try {
      const { value = [] } = await this.api<{ value?: Array<{ id?: string; name?: string | null; size?: number; isInline?: boolean }> }>(accessToken, "GET", path, undefined, reading, keyOf(mailbox.address));
      return value.flatMap((entry) => (entry.id && !entry.isInline ? [{ externalId: entry.id, name: entry.name ?? "", size: entry.size ?? 0 }] : []));
    } catch (error) {
      // The message was deleted meanwhile.
      if (error instanceof GraphRefusal && error.status === 404) return [];
      throw unexpected(error);
    }
  }

  async attachment(accessToken: string, mailbox: { address: string }, messageId: string, attachmentId: string): Promise<Buffer | null> {
    try {
      const { status, body } = await this.call(fetching, {
        method: "GET",
        url: `${API}/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`,
        connectionId: keyOf(mailbox.address),
        headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'IdType="ImmutableId"' },
      });
      // A link to a file in OneDrive has no content of its own: Microsoft answers 405.
      if (status === 404 || status === 405) return null;
      this.check(status);
      return body;
    } catch (error) {
      if (error instanceof TooLarge) throw new AttachmentTooLarge("The file is too large to read.");
      throw unexpected(error);
    }
  }

  /** `Mail.Send` alone returns no ID: the copy in Sent Items is looked up, and a sync adds the ID when it is not there yet. */
  async send(accessToken: string, mail: OutboundMail) {
    try {
      const earlier = mail.retry ? await this.find(accessToken, mail.rfcMessageId) : null;
      if (earlier) return earlier;
      const response = await this.call(endpoint, {
        method: "POST",
        url: `${API}/me/sendMail`,
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "text/plain" },
        body: rfcMessage(mail).toString("base64"),
      });
      this.check(response.status);
    } catch (error) {
      if (error instanceof GraphRefusal && (error.status === 400 || error.status === 413)) throw new SendRefused("Microsoft refused the message.");
      throw unexpected(error);
    }
    // It is sent: failing to find it now must not look like a failure to send.
    return (await this.find(accessToken, mail.rfcMessageId).catch(() => null)) ?? {};
  }

  private async find(accessToken: string, rfcMessageId: string): Promise<{ externalId: string; threadId?: string } | null> {
    const query = new URLSearchParams({ $filter: `internetMessageId eq '<${rfcMessageId.replace(/'/g, "''")}>'`, $select: "id,conversationId,isDraft", $top: "1" });
    const [found] = (await this.api<{ value?: GraphMessage[] }>(accessToken, "GET", `/me/messages?${query}`)).value ?? [];
    return found?.id && !found.isDraft ? { externalId: found.id, ...(found.conversationId ? { threadId: found.conversationId } : {}) } : null;
  }

  private async ownSubscriptions(accessToken: string, notificationUrl: string): Promise<string[]> {
    const { value = [] } = await this.api<{ value?: Array<{ id?: string; notificationUrl?: string }> }>(accessToken, "GET", "/subscriptions");
    return value.flatMap((entry) => (entry.id && entry.notificationUrl === notificationUrl ? [entry.id] : []));
  }

  private askForToken(clientId: string, clientSecret: string, form: Record<string, string>) {
    return this.call(endpoint, {
      method: "POST",
      url: `${LOGIN}/token`,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...form }).toString(),
    });
  }

  private async token(form: Record<string, string>) {
    const { clientId, clientSecret } = await this.providers.app("microsoft");
    const { status, body } = await this.askForToken(clientId, clientSecret, form);
    const answer = parsed<{ error?: string; access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }>(body);
    if (answer?.error === "invalid_grant" || answer?.error === "interaction_required" || answer?.error === "consent_required") throw new GrantRefused("Microsoft refused the grant.");
    if (status !== 200 || !answer?.access_token) throw new ProviderUnavailable(`Microsoft's token endpoint answered ${status}.`);
    // Scopes come back with or without the Graph address before them.
    const scopes = (answer.scope ?? "").split(" ").filter(Boolean).map((scope) => scope.slice(scope.lastIndexOf("/") + 1));
    const held = new Set(scopes.map((scope) => scope.toLowerCase()));
    if (!["mail.read", "mail.send"].every((scope) => held.has(scope))) throw new GrantRefused("Not every permission was granted.");
    return {
      accessToken: answer.access_token,
      ...(answer.refresh_token ? { refreshToken: answer.refresh_token } : {}),
      ...(answer.expires_in ? { expiresAt: new Date(Date.now() + answer.expires_in * 1000) } : {}),
      scopes,
    };
  }

  private async api<T>(accessToken: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object, through = endpoint, key?: string): Promise<T> {
    const response = await this.call(through, {
      method,
      url: `${API}${path}`,
      ...(key ? { connectionId: key } : {}),
      // Without this, a message's ID changes when it is moved to another folder.
      headers: { Authorization: `Bearer ${accessToken}`, Prefer: 'IdType="ImmutableId"', ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    this.check(response.status);
    return parsed<T>(response.body) ?? ({} as T);
  }

  private check(status: number) {
    if (status >= 200 && status < 300) return;
    if (status === 429) throw new ProviderThrottled("Microsoft's limit is reached.");
    if (status === 401 || status === 403) throw new GrantRefused("Microsoft refused the grant.");
    if (status === 400 || status === 404 || status === 413) throw new GraphRefusal(status);
    throw new ProviderUnavailable(`Microsoft Graph answered ${status}.`);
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

  /** Every notice of the batch must carry the secret Folio gave the subscription; hashing first hides its length. */
  private verified(raw: Buffer, secret: Buffer | undefined): boolean {
    const notices = parsed<{ value?: Array<{ clientState?: unknown }> }>(raw)?.value;
    if (!secret?.length || !Array.isArray(notices) || notices.length === 0) return false;
    const digest = (value: Buffer | string) => createHash("sha256").update(value).digest();
    const expected = digest(secret);
    return notices.map((notice) => typeof notice?.clientState === "string" && timingSafeEqual(digest(notice.clientState), expected)).every(Boolean);
  }

  /** One notice per message, naming only the mailbox: `Users/<user id>@<tenant>/Messages/<id>`. */
  private notices(raw: Buffer): NormalizedNotice[] {
    const value = parsed<{ value?: Array<{ resource?: string; subscriptionId?: string; resourceData?: { "@odata.etag"?: string; id?: string } }> }>(raw)?.value;
    return (Array.isArray(value) ? value : []).flatMap((notice): NormalizedNotice[] => {
      const user = /^\/?users\/([^/@]{1,100})/i.exec(notice?.resource ?? "")?.[1];
      if (!user) return [];
      const externalObjectId = createHash("sha256").update(`${notice.subscriptionId}\n${notice.resource}\n${notice.resourceData?.["@odata.etag"] ?? ""}`).digest("hex");
      return [{ kind: "mailbox-changed", externalAccountId: user.toLowerCase(), externalObjectId, occurredAt: new Date().toISOString() }];
    });
  }
}

/** A Graph message as Folio's port describes it, or null for a draft, junk, deleted mail, or one without a sender. */
function messageOf(row: GraphMessage, folders: Folders, own: string): MailboxMessage | null {
  const [from] = people(row.from ? [row.from] : []);
  if (!row.id || !from || !row.receivedDateTime || row.isDraft || (row.parentFolderId && folders.skipped.has(row.parentFolderId))) return null;
  const header = (name: string) => row.internetMessageHeaders?.find((entry) => entry.name?.toLowerCase() === name)?.value?.match(/<[^<>\s]+>/g) ?? [];
  const [inReplyTo] = header("in-reply-to");
  // Anyone can write the mailbox's own address as the sender. What came in from outside bears the marks of its way here.
  const arrived = row.internetMessageHeaders?.some((entry) => ["received", "authentication-results"].includes(entry.name?.toLowerCase() ?? "")) ?? false;
  const content = row.body?.content ?? "";
  const html = row.body?.contentType?.toLowerCase() === "html" ? content : undefined;
  return {
    externalId: row.id,
    ...(row.conversationId ? { threadId: row.conversationId } : {}),
    ...(row.internetMessageId ? { rfcMessageId: row.internetMessageId } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    references: header("references"),
    from,
    to: people(row.toRecipients),
    cc: people(row.ccRecipients),
    subject: row.subject ?? "",
    sentAt: new Date(row.receivedDateTime).toISOString(),
    text: html === undefined ? content : textOfHtml(html),
    ...(html === undefined ? {} : { html }),
    ...(row.hasAttachments ? { attachments: "ASK" as const } : {}),
    sent: (folders.sent !== null && row.parentFolderId === folders.sent) || (from.address === own && !arrived),
  };
}

function parsed<T>(body: Buffer): T | null {
  try {
    return body.length ? (JSON.parse(body.toString("utf8")) as T) : null;
  } catch {
    return null;
  }
}
/** A refusal no caller expected is a failure that may pass, not a crash. */
const unexpected = (error: unknown) => (error instanceof GraphRefusal ? new ProviderUnavailable(error.message) : error);
