import { createHash } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { GrantRefused, IntegrationProviders, ProviderThrottled, ProviderUnavailable, judgeCredentials, type NormalizedNotice, type ProviderAdapter } from "../../integrations/public.js";
import { Participants, SafeHttp, type ProviderEndpoint } from "../../platform/public.js";
import { CalendarAdapters, EventMissing, EventRefused, type BusySpan, type CalendarAdapter, type OutsideEvent } from "../providers.js";
import { dayStart } from "../sync-rules.js";
import { Refusal, form, parsed, sameSecret, send, unexpected } from "./http.js";

const CODE = "microsoft-calendar";
const GRAPH = "https://graph.microsoft.com";
const API = `${GRAPH}/v1.0`;
const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SCOPES = ["offline_access", "User.Read", "Calendars.Read", "Calendars.ReadWrite"] as const;
const HOSTS = ["graph.microsoft.com", "login.microsoftonline.com"] as const;
const endpoint: ProviderEndpoint = { provider: CODE, allowedHosts: HOSTS };
/** Microsoft's limit for a subscription to events is a little under seven days. */
const SUBSCRIPTION_MS = 6 * 86_400_000;
const DAY_MS = 86_400_000;
const PAGE = 200;
const MAX_PAGES = 25;
const PREFER = 'IdType="ImmutableId", outlook.timezone="UTC"';
/** What leaves a person available; anything else, an unknown value too, takes the time. */
const AVAILABLE = new Set(["free", "workingElsewhere"]);

interface GraphTime {
  dateTime?: string;
  timeZone?: string;
}
interface GraphEvent {
  id?: string;
  start?: GraphTime;
  end?: GraphTime;
  showAs?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  transactionId?: string | null;
}

/**
 * Outlook calendars through Microsoft Graph: sign-in, Folio's meetings in the default calendar, and when that calendar
 * is busy. Of a person's own events only the times are asked for. Offered only when the server has Microsoft's client
 * credentials for it.
 */
@Injectable()
export class MicrosoftCalendar implements CalendarAdapter, OnModuleInit {
  constructor(
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(SafeHttp) private readonly http: SafeHttp,
  ) {}

  onModuleInit() {
    this.providers.register(
      {
        code: CODE,
        name: "Outlook Calendar",
        category: "CALENDAR",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: ["subscriptions"],
        allowedHosts: HOSTS,
        scopes: SCOPES,
        appConfig: ["MICROSOFT_CALENDAR_CLIENT_ID", "MICROSOFT_CALENDAR_CLIENT_SECRET"],
        ceilingByCapability: {},
        webhookSecretVar: "MICROSOFT_CALENDAR_PUSH_SECRET",
        webhookEvents: ["events: created, updated, deleted"],
        verification: { notePath: "docs/integrations/providers/microsoft-calendar.md", verifiedOn: "2026-12-31" },
      },
      this.provider,
    );
    this.participants.register(CalendarAdapters, { name: CODE, impl: this });
  }

  /** Microsoft documents no way for an app to revoke a grant, so disconnecting only forgets the tokens. */
  readonly provider: ProviderAdapter = {
    authorizer: {
      pkce: true,
      authorizationUrl: async ({ state, codeChallenge, redirectUri, scopes }) => {
        const url = new URL(`${LOGIN}/authorize`);
        url.search = new URLSearchParams({
          client_id: (await this.providers.app(CODE)).clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          response_mode: "query",
          scope: scopes.join(" "),
          state,
          // A member may be signed in to several accounts: they choose the calendar.
          prompt: "select_account",
          ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}),
        }).toString();
        return url;
      },
      exchange: ({ code, codeVerifier, redirectUri }) =>
        this.token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(codeVerifier ? { code_verifier: codeVerifier } : {}) }),
      refresh: (refreshToken) => this.token({ grant_type: "refresh_token", refresh_token: refreshToken }),
      account: async ({ accessToken }) => {
        const me = await this.api<{ id?: string; mail?: string | null; userPrincipalName?: string }>(accessToken, "GET", "/me?$select=id,mail,userPrincipalName").catch((error: unknown) => {
          throw unexpected(error);
        });
        const address = (me.mail || me.userPrincipalName || "").toLowerCase();
        if (!me.id || !address.includes("@")) throw new ProviderUnavailable("Microsoft named no account.");
        return { id: me.id.toLowerCase(), name: address, address };
      },
    },
    verifier: {
      verify: (raw, _headers, [secret]) => this.verified(raw, secret),
      validate: (query) => {
        const token = query.validationToken;
        return process.env.MICROSOFT_CALENDAR_PUSH_URL && token && token.length <= 4096 ? token : null;
      },
    },
    parser: { notices: (raw) => this.notices(raw) },
    subscriptions: {
      subscribe: async (accessToken) => (await this.subscribe(accessToken))?.id,
      unsubscribe: async (accessToken) => {
        const notificationUrl = process.env.MICROSOFT_CALENDAR_PUSH_URL;
        if (!notificationUrl) return;
        for (const id of await this.ownSubscriptions(accessToken, notificationUrl)) await this.api(accessToken, "DELETE", `/subscriptions/${encodeURIComponent(id)}`);
      },
    },
    check: async ({ clientId, secret }) => {
      const { status, body } = await this.askForToken(clientId ?? "", secret, { grant_type: "refresh_token", refresh_token: "folio-credential-check", scope: SCOPES.join(" ") });
      judgeCredentials(status, parsed<{ error?: string }>(body)?.error ?? "");
    },
  };

  async write(accessToken: string, _calendarId: string | null, event: OutsideEvent, externalId: string | null): Promise<string> {
    const time = (at: Date) => ({ dateTime: at.toISOString().slice(0, 19), timeZone: "UTC" });
    const body = {
      subject: event.title,
      body: { contentType: "text", content: event.url },
      location: { displayName: event.location ?? "" },
      start: time(event.startsAt),
      end: time(event.endsAt),
      // Folio reminds its members itself.
      isReminderOn: false,
    };
    try {
      if (externalId) {
        await this.api(accessToken, "PATCH", `/me/events/${encodeURIComponent(externalId)}`, body);
        return externalId;
      }
      // With the same transaction ID, Microsoft makes no second event for a repeated attempt.
      const { id } = await this.api<{ id?: string }>(accessToken, "POST", "/me/events", { ...body, transactionId: event.key }).catch(async (error: unknown) => {
        if (!(error instanceof Refusal) || error.status !== 409) throw error;
        // An earlier attempt made it and its answer was lost. One that cannot be found is made again under a new key.
        const made = await this.madeBefore(accessToken, event);
        if (!made) throw new EventMissing();
        await this.api(accessToken, "PATCH", `/me/events/${encodeURIComponent(made)}`, body);
        return { id: made };
      });
      if (!id) throw new ProviderUnavailable("Microsoft named no event.");
      return id;
    } catch (error) {
      if (externalId && error instanceof Refusal && error.status === 404) throw new EventMissing();
      if (error instanceof Refusal && (error.status === 400 || error.status === 413)) throw new EventRefused();
      throw unexpected(error);
    }
  }

  async remove(accessToken: string, _calendarId: string | null, externalId: string): Promise<void> {
    try {
      await this.api(accessToken, "DELETE", `/me/events/${encodeURIComponent(externalId)}`);
    } catch (error) {
      if (error instanceof Refusal && error.status === 404) return;
      throw unexpected(error);
    }
  }

  async busy(accessToken: string, { from, to, timeZone }: { from: Date; to: Date; timeZone: string }): Promise<BusySpan[]> {
    // An all-day event has no zone: its days begin up to a day earlier or later than in UTC.
    try {
      return (await this.around(accessToken, from, to, "id,start,end,showAs,isAllDay,isCancelled")).flatMap((event) => spanOf(event, timeZone));
    } catch (error) {
      throw unexpected(error);
    }
  }

  /** The event an earlier attempt made under the same key. Graph can't filter by it, so the days around it are read. */
  private async madeBefore(accessToken: string, { key, startsAt, endsAt }: OutsideEvent): Promise<string | undefined> {
    return (await this.around(accessToken, startsAt, endsAt, "id,transactionId")).find((event) => event.transactionId === key)?.id;
  }

  /** The chosen fields of every event between the two times and a day to either side. */
  private async around(accessToken: string, from: Date, to: Date, $select: string): Promise<GraphEvent[]> {
    const query = new URLSearchParams({
      startDateTime: new Date(from.getTime() - DAY_MS).toISOString(),
      endDateTime: new Date(to.getTime() + DAY_MS).toISOString(),
      $select,
      $top: String(PAGE),
    });
    const events: GraphEvent[] = [];
    let path: string | undefined = `/me/calendarView?${query}`;
    for (let page = 0; path; page++) {
      // A calendar read in part would show its owner free where they are not.
      if (page === MAX_PAGES) throw new ProviderUnavailable("The calendar has too many events to read.");
      const answer: { value?: GraphEvent[]; "@odata.nextLink"?: string } = await this.api(accessToken, "GET", path);
      events.push(...(answer.value ?? []));
      const next: string | undefined = answer["@odata.nextLink"];
      if (next && !next.startsWith(`${API}/`)) throw new ProviderUnavailable("Microsoft named an unexpected next page.");
      path = next?.slice(API.length);
    }
    return events;
  }

  async watch(accessToken: string): Promise<Date | null> {
    try {
      return (await this.subscribe(accessToken))?.until ?? null;
    } catch (error) {
      throw unexpected(error);
    }
  }

  private async subscribe(accessToken: string): Promise<{ id: string; until: Date } | undefined> {
    const notificationUrl = process.env.MICROSOFT_CALENDAR_PUSH_URL;
    const clientState = process.env.MICROSOFT_CALENDAR_PUSH_SECRET;
    if (!notificationUrl || !clientState) return undefined;
    const until = new Date(Date.now() + SUBSCRIPTION_MS);
    const expirationDateTime = until.toISOString();
    const [current] = await this.ownSubscriptions(accessToken, notificationUrl);
    if (current) {
      await this.api(accessToken, "PATCH", `/subscriptions/${encodeURIComponent(current)}`, { expirationDateTime });
      return { id: current, until };
    }
    const made = await this.api<{ id?: string }>(accessToken, "POST", "/subscriptions", { changeType: "created,updated,deleted", notificationUrl, resource: "me/events", expirationDateTime, clientState });
    if (!made.id) throw new ProviderUnavailable("Microsoft named no subscription.");
    return { id: made.id, until };
  }

  private async ownSubscriptions(accessToken: string, notificationUrl: string): Promise<string[]> {
    const { value = [] } = await this.api<{ value?: Array<{ id?: string; notificationUrl?: string }> }>(accessToken, "GET", "/subscriptions");
    return value.flatMap((entry) => (entry.id && entry.notificationUrl === notificationUrl ? [entry.id] : []));
  }

  private askForToken(clientId: string, clientSecret: string, values: Record<string, string>) {
    return send(this.http, endpoint, { method: "POST", url: `${LOGIN}/token`, ...form({ client_id: clientId, client_secret: clientSecret, ...values }) });
  }

  private async token(values: Record<string, string>) {
    const { clientId, clientSecret } = await this.providers.app(CODE);
    const { status, body } = await this.askForToken(clientId, clientSecret, values);
    const answer = parsed<{ error?: string; access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }>(body);
    if (["invalid_grant", "interaction_required", "consent_required"].includes(answer?.error ?? "")) throw new GrantRefused("Microsoft refused the grant.");
    if (status !== 200 || !answer?.access_token) throw new ProviderUnavailable(`Microsoft's token endpoint answered ${status}.`);
    // Scopes come back with or without the Graph address before them.
    const scopes = (answer.scope ?? "").split(" ").filter(Boolean).map((scope) => scope.slice(scope.lastIndexOf("/") + 1));
    if (!scopes.some((scope) => scope.toLowerCase() === "calendars.readwrite")) throw new GrantRefused("Not every permission was granted.");
    return {
      accessToken: answer.access_token,
      ...(answer.refresh_token ? { refreshToken: answer.refresh_token } : {}),
      ...(answer.expires_in ? { expiresAt: new Date(Date.now() + answer.expires_in * 1000) } : {}),
      scopes,
    };
  }

  private async api<T>(accessToken: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object): Promise<T> {
    const { status, body: answer } = await send(this.http, endpoint, {
      method,
      url: `${API}${path}`,
      // Without the first, an event's ID changes when it is moved to another calendar.
      headers: { Authorization: `Bearer ${accessToken}`, Prefer: PREFER, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (status >= 200 && status < 300) return parsed<T>(answer) ?? ({} as T);
    if (status === 429) throw new ProviderThrottled("Microsoft's limit is reached.");
    if (status === 401 || status === 403) throw new GrantRefused("Microsoft refused the grant.");
    if ([400, 404, 409, 413].includes(status)) throw new Refusal(status);
    throw new ProviderUnavailable(`Microsoft Graph answered ${status}.`);
  }

  /** Every notice of the batch must carry the secret Folio gave the subscription. */
  private verified(raw: Buffer, secret: Buffer | undefined): boolean {
    const notices = parsed<{ value?: Array<{ clientState?: unknown } | null> }>(raw)?.value;
    if (!secret?.length || !Array.isArray(notices) || notices.length === 0) return false;
    return notices.map((notice) => typeof notice?.clientState === "string" && sameSecret(notice.clientState, secret)).every(Boolean);
  }

  /** Each notice names one event of one user, `Users/<user id>/Events/<id>`; only the user is used. */
  private notices(raw: Buffer): NormalizedNotice[] {
    const value = parsed<{ value?: Array<{ resource?: string; subscriptionId?: string; changeType?: string; resourceData?: { "@odata.etag"?: string } } | null> }>(raw)?.value;
    return (Array.isArray(value) ? value : []).flatMap((notice): NormalizedNotice[] => {
      const user = /^\/?users\/([^/@]{1,100})/i.exec(notice?.resource ?? "")?.[1];
      if (!user) return [];
      const externalObjectId = createHash("sha256").update(`${notice?.subscriptionId}\n${notice?.resource}\n${notice?.changeType}\n${notice?.resourceData?.["@odata.etag"] ?? ""}`).digest("hex");
      return [{ kind: "calendar-changed", externalAccountId: user.toLowerCase(), externalObjectId, occurredAt: new Date().toISOString() }];
    });
  }
}

function spanOf(event: GraphEvent, timeZone: string): BusySpan[] {
  const [start, end] = [event.start?.dateTime, event.end?.dateTime];
  if (event.isCancelled || AVAILABLE.has(event.showAs ?? "")) return [];
  if (!start || !end) throw new ProviderUnavailable("Microsoft gave an event without times.");
  const at = (time: string) => (event.isAllDay ? dayStart(time.slice(0, 10), timeZone) : new Date(`${time.slice(0, 19)}Z`));
  return [{ startsAt: at(start), endsAt: at(end), eventId: event.id }];
}
