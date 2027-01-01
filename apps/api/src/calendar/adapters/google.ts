import { createHash, createHmac, randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { GrantRefused, IntegrationProviders, ProviderThrottled, ProviderUnavailable, judgeCredentials, type NormalizedNotice, type ProviderAdapter, type ReceivedHeaders } from "../../integrations/public.js";
import { Participants, SafeHttp, type ProviderEndpoint } from "../../platform/public.js";
import { CalendarAdapters, CalendarMissing, EventMissing, EventRefused, type BusySpan, type CalendarAdapter, type OutsideEvent } from "../providers.js";
import { Refusal, form, parsed, sameSecret, send, unexpected } from "./http.js";

const CODE = "google-calendar";
const API = "https://www.googleapis.com/calendar/v3";
const TOKEN = "https://oauth2.googleapis.com/token";
const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.app.created", "https://www.googleapis.com/auth/calendar.events.freebusy"] as const;
const SCOPES = ["openid", "email", ...CALENDAR_SCOPES] as const;
const HOSTS = ["accounts.google.com", "oauth2.googleapis.com", "openidconnect.googleapis.com", "www.googleapis.com"] as const;
const endpoint: ProviderEndpoint = { provider: CODE, allowedHosts: HOSTS };
/** Free/busy is asked for in parts of at most this length: Google states no longest range. */
const PART_MS = 60 * 24 * 60 * 60 * 1000;
/** Google ends a channel after a week unless asked for less. */
const WATCH_SECONDS = 604_800;

/** Google's event IDs take a-v and 0-9, which a UUID without its dashes fits. */
const eventIdOf = (key: string) => key.replaceAll("-", "").toLowerCase();
const reasonOf = (body: Buffer) => {
  const error = parsed<{ error?: string | { errors?: Array<{ reason?: string }> } }>(body)?.error;
  return typeof error === "string" ? error : (error?.errors?.[0]?.reason ?? "");
};
const single = (headers: ReceivedHeaders, name: string) => {
  const value = headers[name];
  return typeof value === "string" ? value : "";
};

/**
 * Google Calendar: sign-in, a calendar of Folio's own for its events, and free/busy of the main calendar. Folio asks for
 * no access to the events a person made. Offered only when the server has Google's client credentials for it.
 */
@Injectable()
export class GoogleCalendar implements CalendarAdapter, OnModuleInit {
  constructor(
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(SafeHttp) private readonly http: SafeHttp,
  ) {}

  onModuleInit() {
    this.providers.register(
      {
        code: CODE,
        name: "Google Calendar",
        category: "CALENDAR",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: [],
        allowedHosts: HOSTS,
        scopes: SCOPES,
        appConfig: ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET"],
        ceilingByCapability: {},
        webhookSecretVar: "GOOGLE_CALENDAR_PUSH_SECRET",
        webhookEvents: ["events: exists"],
        verification: { notePath: "docs/integrations/providers/google-calendar.md", verifiedOn: "2026-12-31" },
      },
      this.provider,
    );
    this.participants.register(CalendarAdapters, { name: CODE, impl: this });
  }

  readonly provider: ProviderAdapter = {
    authorizer: {
      pkce: true,
      authorizationUrl: async ({ state, codeChallenge, redirectUri, scopes }) => {
        const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        url.search = new URLSearchParams({
          client_id: (await this.providers.app(CODE)).clientId,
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
        if (token) await send(this.http, endpoint, { method: "POST", url: "https://oauth2.googleapis.com/revoke", ...form({ token }) });
      },
      account: async ({ accessToken }) => {
        const person = await this.api<{ sub?: string; email?: string }>(accessToken, "GET", "https://openidconnect.googleapis.com/v1/userinfo").catch((error: unknown) => {
          throw unexpected(error);
        });
        if (!person.sub || !person.email) throw new ProviderUnavailable("Google named no account.");
        const address = person.email.toLowerCase();
        return { id: person.sub, name: address, address };
      },
    },
    verifier: { bodiless: true, verify: (_raw, headers, [secret]) => this.verified(headers, secret) },
    parser: { notices: (_raw, headers) => this.notices(headers) },
    // Google looks at the registration first and at the grant after it, and no grant is spent on this.
    check: async ({ clientId, secret }) => {
      const { status, body } = await send(this.http, endpoint, {
        method: "POST",
        url: TOKEN,
        ...form({ client_id: clientId ?? "", client_secret: secret, grant_type: "refresh_token", refresh_token: "folio-credential-check" }),
      });
      judgeCredentials(status, reasonOf(body));
    },
  };

  async createCalendar(accessToken: string): Promise<string> {
    try {
      const { id } = await this.api<{ id?: string }>(accessToken, "POST", "/calendars", { summary: "Folio", description: "Your meetings from Folio. Change them in Folio: changes made here are replaced." });
      if (!id) throw new ProviderUnavailable("Google named no calendar.");
      return id;
    } catch (error) {
      throw unexpected(error);
    }
  }

  async write(accessToken: string, calendarId: string | null, event: OutsideEvent, externalId: string | null): Promise<string> {
    if (!calendarId) throw new CalendarMissing();
    const path = `/calendars/${encodeURIComponent(calendarId)}/events`;
    const body = {
      status: "confirmed",
      summary: event.title,
      description: event.url,
      ...(event.location ? { location: event.location } : {}),
      start: { dateTime: event.startsAt.toISOString() },
      end: { dateTime: event.endsAt.toISOString() },
      // Folio reminds its members itself.
      reminders: { useDefault: false, overrides: [] },
    };
    const id = externalId ?? eventIdOf(event.key);
    try {
      if (!externalId) {
        try {
          await this.api(accessToken, "POST", `${path}?sendUpdates=none`, { id, ...body });
          return id;
        } catch (error) {
          if (error instanceof Refusal && error.status === 404) throw new CalendarMissing();
          // An earlier attempt made it and its answer was lost: it is changed instead.
          if (!(error instanceof Refusal) || error.status !== 409) throw error;
        }
      }
      await this.api(accessToken, "PUT", `${path}/${encodeURIComponent(id)}?sendUpdates=none`, body);
      return id;
    } catch (error) {
      if (error instanceof Refusal && (error.status === 404 || error.status === 410)) throw new EventMissing();
      if (error instanceof Refusal && error.status === 400) throw new EventRefused();
      throw unexpected(error);
    }
  }

  async remove(accessToken: string, calendarId: string | null, externalId: string): Promise<void> {
    if (!calendarId) return;
    try {
      await this.api(accessToken, "DELETE", `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(externalId)}?sendUpdates=none`);
    } catch (error) {
      if (error instanceof Refusal && (error.status === 404 || error.status === 410)) return;
      throw unexpected(error);
    }
  }

  /** Of the main calendar only, so Folio's own events are never among them. */
  async busy(accessToken: string, { from, to, timeZone }: { from: Date; to: Date; timeZone: string }): Promise<BusySpan[]> {
    const parts: Array<Promise<BusySpan[]>> = [];
    for (let start = from.getTime(); start < to.getTime(); start += PART_MS) {
      parts.push(this.busyPart(accessToken, { from: new Date(start), to: new Date(Math.min(start + PART_MS, to.getTime())), timeZone }));
    }
    return (await Promise.all(parts)).flat();
  }

  private async busyPart(accessToken: string, { from, to, timeZone }: { from: Date; to: Date; timeZone: string }): Promise<BusySpan[]> {
    type Answer = { calendars?: Record<string, { errors?: unknown[]; busy?: Array<{ start?: string; end?: string }> }> };
    const answer = await this.api<Answer>(accessToken, "POST", "/freeBusy", { timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone, items: [{ id: "primary" }] }).catch((error: unknown) => {
      throw unexpected(error);
    });
    const primary = answer.calendars?.primary;
    // Taking a failed read for a free calendar would erase the busy times.
    if (!primary?.busy || primary.errors?.length) throw new ProviderUnavailable("Google gave no free/busy times.");
    return primary.busy.map(({ start = "", end = "" }) => ({ startsAt: new Date(start), endsAt: new Date(end) }));
  }

  async watch(accessToken: string, accountId: string): Promise<Date | null> {
    const address = process.env.GOOGLE_CALENDAR_PUSH_URL;
    const secret = process.env.GOOGLE_CALENDAR_PUSH_SECRET;
    if (!address || !secret) return null;
    const id = randomUUID();
    try {
      const { expiration } = await this.api<{ expiration?: string }>(accessToken, "POST", "/calendars/primary/events/watch", {
        id,
        type: "web_hook",
        address,
        token: channelToken(secret, id, accountId),
        params: { ttl: String(WATCH_SECONDS) },
      });
      const until = Number(expiration);
      return new Date(Number.isFinite(until) && until > 0 ? until : Date.now() + WATCH_SECONDS * 1000);
    } catch (error) {
      throw unexpected(error);
    }
  }

  private async token(values: Record<string, string>) {
    const { clientId, clientSecret } = await this.providers.app(CODE);
    const { status, body } = await send(this.http, endpoint, { method: "POST", url: TOKEN, ...form({ client_id: clientId, client_secret: clientSecret, ...values }) });
    if (status >= 400 && status < 500 && ["invalid_grant", "unauthorized_client"].includes(reasonOf(body))) throw new GrantRefused("Google refused the grant.");
    const granted = parsed<{ access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }>(body);
    if (status !== 200 || !granted?.access_token) throw new ProviderUnavailable(`Google's token endpoint answered ${status}.`);
    const scopes = (granted.scope ?? "").split(" ").filter(Boolean);
    // Google lets a person untick a permission. Without either one the calendar is only half connected.
    if (!CALENDAR_SCOPES.every((scope) => scopes.includes(scope))) throw new GrantRefused("Not every permission was granted.");
    return {
      accessToken: granted.access_token,
      ...(granted.refresh_token ? { refreshToken: granted.refresh_token } : {}),
      ...(granted.expires_in ? { expiresAt: new Date(Date.now() + granted.expires_in * 1000) } : {}),
      scopes,
    };
  }

  private async api<T>(accessToken: string, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: object): Promise<T> {
    const response = await send(this.http, endpoint, {
      method,
      url: path.startsWith("/") ? `${API}${path}` : path,
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const { status } = response;
    if (status >= 200 && status < 300) return parsed<T>(response.body) ?? ({} as T);
    const reason = reasonOf(response.body);
    if (status === 429 || (status === 403 && /ratelimit|quota|usagelimit/i.test(reason))) throw new ProviderThrottled("Google Calendar's limit is reached.");
    // The API is not switched on for Folio's own registration: reconnecting would not help the member.
    if (status === 403 && reason === "accessNotConfigured") throw new ProviderUnavailable("Google Calendar is not set up for this server.");
    // It refuses the address for notices, which is this server's setup and says nothing about the grant.
    if (reason.startsWith("push.")) throw new ProviderUnavailable("Google refused the address for notices.");
    if (status === 401 || status === 403) throw new GrantRefused("Google refused the grant.");
    if ([400, 404, 409, 410].includes(status)) throw new Refusal(status);
    throw new ProviderUnavailable(`Google Calendar answered ${status}.`);
  }

  /** A notice has no body and no signature. Its token names the account and proves that Folio opened this channel for it. */
  private verified(headers: ReceivedHeaders, secret: Buffer | undefined): boolean {
    const channel = single(headers, "x-goog-channel-id");
    const token = single(headers, "x-goog-channel-token");
    const account = accountOf(token);
    if (!secret?.length || !channel || !account) return false;
    return sameSecret(token, channelToken(secret, channel, account));
  }

  /** The first notice of a channel, `sync`, only says that it is open. */
  private notices(headers: ReceivedHeaders): NormalizedNotice[] {
    const account = accountOf(single(headers, "x-goog-channel-token"));
    if (!account || single(headers, "x-goog-resource-state") === "sync") return [];
    const externalObjectId = createHash("sha256").update(`${single(headers, "x-goog-channel-id")}:${single(headers, "x-goog-message-number")}`).digest("hex");
    return [{ kind: "calendar-changed", externalAccountId: account, externalObjectId, occurredAt: new Date().toISOString() }];
  }
}

/** `<account>.<proof>`: the proof binds the account to this one channel. */
const channelToken = (secret: Buffer | string, channelId: string, accountId: string) =>
  `${accountId}.${createHmac("sha256", secret).update(`${channelId}|${accountId}`).digest("base64url")}`;
const accountOf = (token: string) => /^([\w-]{1,200})\.[\w-]{43}$/.exec(token)?.[1];
