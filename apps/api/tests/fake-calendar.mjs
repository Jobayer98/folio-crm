import { Inject, Injectable, Module } from "@nestjs/common";
import { ApiModule } from "../dist/app.js";
import { CalendarAdapters, CalendarMissing, EventMissing } from "../dist/calendar/providers.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { GrantRefused } from "../dist/integrations/public.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { Participants } from "../dist/platform/public.js";

export const PROVIDER = "fake-calendar";
/** What a notice of the fake provider must carry, in place of a signature. */
export const PUSH_SECRET = "calendar-push-secret";

/**
 * A calendar provider that exists only in tests. Connecting with OAuth code `x` links `x@calendar.test`. `account(x)` is
 * that person's calendar: `events` by ID, the `busy` times they have themselves, `calls` in order, and `refuse`, which is
 * called before each of them and may throw. Create the app from `TestRoot`.
 */
export function fakeCalendar() {
  Object.assign(process.env, { FAKE_CALENDAR_APP_ID: "test", FAKE_CALENDAR_SECRET: PUSH_SECRET });
  const accounts = new Map();
  const issued = [];
  const revoked = [];
  const account = (code) => {
    if (!accounts.has(code)) accounts.set(code, { calendarId: null, made: 0, events: new Map(), busy: [], calls: [], refuse: () => {} });
    return accounts.get(code);
  };
  const use = (token, what) => {
    const found = account(token.replace(/^access-/, ""));
    found.calls.push(what);
    if (revoked.includes(token)) throw new GrantRefused("The grant ended.");
    found.refuse(what);
    return found;
  };
  const adapter = {
    async createCalendar(token) {
      const mine = use(token, "createCalendar");
      mine.made += 1;
      mine.calendarId = `folio-${mine.made}`;
      return mine.calendarId;
    },
    async write(token, calendarId, event, externalId) {
      const mine = use(token, "write");
      if (calendarId !== mine.calendarId) throw new CalendarMissing();
      if (externalId && !mine.events.has(externalId)) throw new EventMissing();
      const id = externalId ?? `event-${event.key}`;
      mine.events.set(id, event);
      // As when the connection breaks after the provider did its work.
      mine.afterWrite?.();
      return id;
    },
    async remove(token, _calendarId, externalId) {
      use(token, "remove").events.delete(externalId);
    },
    async busy(token, range) {
      const mine = use(token, "busy");
      mine.range = range;
      return [...[...mine.events].map(([eventId, { startsAt, endsAt }]) => ({ eventId, startsAt, endsAt })), ...mine.busy];
    },
  };
  const provider = {
    authorizer: {
      pkce: true,
      authorizationUrl: ({ state }) => new URL(`https://auth.calendar.test/authorize?state=${state}`),
      async exchange({ code }) {
        issued.push(code);
        const ended = revoked.indexOf(`access-${code}`);
        if (ended >= 0) revoked.splice(ended, 1);
        return { accessToken: `access-${code}`, refreshToken: `refresh-${code}`, scopes: ["busy.read"] };
      },
      async revoke({ accessToken }) {
        revoked.push(accessToken);
      },
      async account() {
        const code = issued.at(-1);
        return { id: code, name: `Calendar ${code}`, address: `${code}@Calendar.test` };
      },
    },
    verifier: { verify: (_raw, headers, secrets) => secrets.some((secret) => secret.toString() === headers["x-calendar-secret"]) },
    parser: { notices: (raw) => JSON.parse(raw.toString()).map(({ account: externalAccountId, id: externalObjectId }) => ({ kind: "calendar-changed", externalAccountId, externalObjectId, occurredAt: new Date().toISOString() })) },
  };
  class TestProviders {
    constructor(providers, participants) {
      this.providers = providers;
      this.participants = participants;
    }
    onModuleInit() {
      this.providers.register(
        {
          code: PROVIDER,
          name: "Fake Calendar",
          category: "CALENDAR",
          authKind: "OAUTH2",
          intake: "PER_APP",
          capabilities: [],
          allowedHosts: ["auth.calendar.test"],
          scopes: ["busy.read"],
          appConfig: ["FAKE_CALENDAR_APP_ID"],
          ceilingByCapability: {},
          webhookSecretVar: "FAKE_CALENDAR_SECRET",
          verification: { notePath: "apps/api/tests/fake-calendar.mjs", verifiedOn: "2027-01-01" },
        },
        provider,
      );
      this.participants.register(CalendarAdapters, { name: PROVIDER, impl: adapter });
    }
  }
  Injectable()(TestProviders);
  Inject(IntegrationProviders)(TestProviders, undefined, 0);
  Inject(Participants)(TestProviders, undefined, 1);
  class TestRoot {}
  Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProviders] })(TestRoot);
  return { TestRoot, account, revoked };
}
