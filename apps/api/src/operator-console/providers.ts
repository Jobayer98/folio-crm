import type { OperatorProviderConfiguration, OperatorProviderConnectionPage, OperatorProviderPage, OperatorProviderSecret, OperatorProviderStatus, OperatorProviderSwitch } from "@folio/contracts/operator-console";
import { operatorBusinessConnections as connections, operatorAuditLogs as logs, operatorBusinesses as businesses } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { webOrigin } from "../auth/public.js";
import {
  HealthRecords, OperatorDatabase, ProviderSettings, ProviderTestFailed, apiError, deliveryHealth, lastFourOf, lockProvider, notFound, noteProviderTest, providerRows, serverApp, setProviderEnabled, storeProviderApp,
  type ProviderApp, type ProviderProfile, type ProviderRow, type Transaction,
} from "../platform/public.js";
import { Deliveries } from "./deliveries.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorProvider, OperatorProviderDetail, OperatorProviderTest } from "./providers-types.js";
import type { OperatorContext } from "./sign-in.js";

const EMAIL = "email";
/** What a failed test means, in plain words. Never anything the provider wrote. */
const meanings: Record<string, string> = {
  CREDENTIALS_REFUSED: "The provider refused these credentials.",
  UNREACHABLE: "The provider did not answer. Try again in a few minutes.",
  UNEXPECTED_ANSWER: "The provider gave an answer that does not show whether the credentials work.",
  NOT_A_KEY: "This is not a secret or restricted key of Stripe.",
  KEY_MODE_DIFFERENT: "This key is for another mode (test or live) than this server.",
  ACCOUNT_DIFFERENT: "This key belongs to another Stripe account: it does not have Folio's prices.",
  NOT_PERMITTED: "This key may not read prices.",
};
const meaning = (code: string) => meanings[code] ?? "The test failed.";

type Health = Pick<OperatorProvider, "connections" | "webhooks" | "connectedBusinesses" | "lastSuccessAt">;
const latest = (...times: Array<string | null | undefined>) => times.reduce<string | null>((last, time) => (time && (!last || time > last) ? time : last), null);

/** The outside services Folio works with (BR-OPS-032). A secret comes in here, is tested, sealed, and never goes out again. */
@Injectable()
export class Providers implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(ProviderSettings) private readonly settings: ProviderSettings,
    @Inject(HealthRecords) private readonly health: HealthRecords,
    @Inject(Deliveries) private readonly deliveries: Deliveries,
  ) {}

  onModuleInit() {
    // This server deliberately holds no mail login: the workers do, and measure whether the service answers.
    this.settings.register({ code: EMAIL, name: "Email delivery", category: "EMAIL", clientIdVar: null, secretVar: null, editable: "NONE", switchable: false, connections: false, scopes: [], callbackPath: null, webhook: null });
  }

  list(): Promise<{ data: OperatorProvider[] }> {
    return this.console.run(async (tx) => {
      const profiles = this.settings.profiles().sort((a, b) => a.name.localeCompare(b.name));
      const [rows, facts, mail] = [await providerRows(tx), await this.facts(tx, profiles), await this.mail(tx)];
      return { data: profiles.map((profile) => summary(profile, rows.get(profile.code), facts(profile), mail)) };
    });
  }

  get(code: string): Promise<{ data: OperatorProviderDetail }> {
    const profile = this.known(code);
    return this.console.run(async (tx) => {
      const row = (await providerRows(tx)).get(code);
      const facts = await this.facts(tx, [profile]);
      const own = row?.rotatedAt ? null : serverApp(profile);
      const { webhook } = profile;
      const signing = webhook?.secretVar ? process.env[webhook.secretVar] : undefined;
      const data: OperatorProviderDetail = {
        ...summary(profile, row, facts(profile), await this.mail(tx)),
        enabled: row?.enabled ?? true,
        switchable: profile.switchable,
        editable: profile.editable,
        testable: Boolean(profile.test && (row?.rotatedAt || own)),
        source: row?.rotatedAt ? "CONSOLE" : own ? "SERVER" : null,
        clientId: row?.rotatedAt ? row.clientId : (own?.clientId ?? null),
        secret: row?.rotatedAt ? { lastFour: row.lastFour, replacedAt: row.rotatedAt.toISOString() } : own ? { lastFour: lastFourOf(own.secret), replacedAt: null } : null,
        testedAt: row?.testedAt?.toISOString() ?? null,
        testCode: row?.testCode ?? null,
        testMessage: row?.testCode ? meaning(row.testCode) : null,
        scopes: [...profile.scopes],
        callbackUrl: profile.callbackPath && address(profile.callbackPath),
        webhook: webhook && { url: address(webhook.path), events: [...webhook.events], signingSecret: signing ? { lastFour: lastFourOf(signing) } : null },
        version: row?.version ?? 0,
      };
      return { data };
    });
  }

  listDeliveries(code: string, page: OperatorProviderPage) {
    const source = this.known(code).webhook?.source;
    return source ? this.deliveries.list({ ...page, source: [source], sort: "-received" }) : { data: [], total: 0, more: false };
  }

  /** Which businesses use the provider and how it goes, without what they receive through it. */
  listConnections(code: string, query: OperatorProviderConnectionPage) {
    this.known(code);
    const { limit, offset } = pageOf(query);
    return this.console.run(async (tx) => {
      const text = query.search?.replace(/[\\%_]/g, "\\$&");
      const where = and(eq(connections.provider, code), query.status && inArray(connections.status, query.status), text === undefined ? undefined : ilike(businesses.name, `%${text}%`));
      const counted = await countRows(tx, sql`${connections} join ${businesses} on ${businesses.id} = ${connections.businessId}`, where);
      const rows = await tx
        .select({
          id: connections.id, businessId: connections.businessId, businessName: businesses.name, scope: connections.scope, status: connections.status, createdAt: connections.createdAt,
          lastSuccessAt: connections.lastSuccessAt, lastErrorAt: connections.lastErrorAt, lastErrorCode: connections.lastErrorCode,
        })
        .from(connections)
        .innerJoin(businesses, eq(businesses.id, connections.businessId))
        .where(where)
        .orderBy(desc(connections.createdAt), desc(connections.id))
        .limit(limit)
        .offset(offset);
      const data = rows.map(({ businessId, businessName, createdAt, lastSuccessAt, lastErrorAt, ...row }) => ({
        ...row, business: { id: businessId, name: businessName }, connectedAt: createdAt.toISOString(), lastSuccessAt: lastSuccessAt?.toISOString() ?? null, lastErrorAt: lastErrorAt?.toISOString() ?? null,
      }));
      return { data, ...counted };
    });
  }

  /** What staff did and tested, together with the latest failure of each connection. */
  listLogs(code: string, page: OperatorProviderPage) {
    this.known(code);
    const { limit, offset } = pageOf(page);
    return this.console.run(async (tx) => {
      const entries = sql`(
        select ${logs.id} as id, ${logs.occurredAt} as at, ${logs.action} as event, ${logs.result}::text as result,
          case when ${logs.result} = 'SUCCESS' then null else coalesce(${logs.details}->>'test', ${logs.details}->>'errorCode') end as error_code,
          ${logs.operatorName} as operator_name, null::text as business_name, ${logs.reason} as reason
        from ${logs} where ${logs.resourceType} = 'provider' and ${logs.resourceId} = ${code}
        union all
        select ${connections.id}, ${connections.lastErrorAt}, 'connection.fail', 'FAILURE', ${connections.lastErrorCode}, null, ${businesses.name}, null
        from ${connections} join ${businesses} on ${businesses.id} = ${connections.businessId}
        where ${connections.provider} = ${code} and ${connections.lastErrorAt} is not null
      ) as entries`;
      const counted = await countRows(tx, entries, undefined);
      const { rows } = await tx.execute<{ id: string; at: string | Date; event: string; result: "SUCCESS" | "FAILURE" | "DENIED"; error_code: string | null; operator_name: string | null; business_name: string | null; reason: string | null }>(
        sql`select * from ${entries} order by at desc, id desc limit ${limit} offset ${offset}`,
      );
      const data = rows.map((row) => ({
        id: row.id, occurredAt: new Date(row.at).toISOString(), event: row.event, result: row.result, errorCode: row.error_code, operatorName: row.operator_name, businessName: row.business_name, reason: row.reason,
      }));
      return { data, ...counted };
    });
  }

  /** Asks the provider whether it accepts the credentials in use. */
  async test(code: string, actor: OperatorContext, source: Source): Promise<{ data: OperatorProviderTest }> {
    const profile = this.known(code);
    const version = await this.versionOf(code);
    const app = await this.settings.app(code);
    if (!profile.test || !app) throw notSetUp();
    const startedAt = performance.now();
    const failed = await tried(profile, app);
    const durationMs = Math.round(performance.now() - startedAt);
    const testedAt = await this.console.run(async (tx) => {
      await noteProviderTest(tx, code, version, failed);
      await writeLog(tx, failed ? "FAILURE" : "SUCCESS", { ...about(profile, actor, source), action: "provider.test", details: { durationMs, ...(failed && { test: failed }) } });
      return new Date();
    });
    return { data: { ok: !failed, code: failed, message: failed && meaning(failed), durationMs, testedAt: testedAt.toISOString() } };
  }

  /** Folio's registration at the provider: another client ID, its secret, or both. */
  async configure(code: string, { version, clientId, clientSecret, reason }: OperatorProviderConfiguration, actor: OperatorContext, source: Source) {
    const profile = this.known(code);
    if (profile.editable !== "APP") throw notEditable();
    const before = (await this.settings.app(code))?.clientId ?? null;
    const entry: LogEntry = { ...about(profile, actor, source), action: "provider.configure", reason, before: { clientId: before }, after: { clientId, clientSecret: "changed", lastFour: lastFourOf(clientSecret) } };
    return this.replace(profile, version, { clientId, secret: clientSecret }, entry);
  }

  async rotate(code: string, { version, secret, reason }: OperatorProviderSecret, actor: OperatorContext, source: Source) {
    const profile = this.known(code);
    if (profile.editable === "NONE") throw notEditable();
    const current = await this.settings.app(code);
    if (!current) throw notSetUp();
    const entry: LogEntry = { ...about(profile, actor, source), action: "provider.rotate-secret", reason, before: { lastFour: lastFourOf(current.secret) }, after: { secret: "changed", lastFour: lastFourOf(secret) } };
    return this.replace(profile, version, { clientId: current.clientId, secret }, entry);
  }

  /** Stops the use of a provider for everyone, or allows it again. Connections and their settings stay. */
  async setEnabled(code: string, { version, enabled, reason }: OperatorProviderSwitch, actor: OperatorContext, source: Source) {
    const profile = this.known(code);
    if (!profile.switchable) throw apiError(409, "PROVIDER_NOT_SWITCHABLE", "This provider cannot be switched off here.");
    const entry: LogEntry = { ...about(profile, actor, source), action: enabled ? "provider.enable" : "provider.disable", reason, before: { enabled: !enabled }, after: { enabled } };
    await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const row = await lockProvider(tx, code, version);
        if (row.enabled === enabled) throw apiError(409, "NOTHING_CHANGED", "The provider is already set like this.");
        await setProviderEnabled(tx, code, enabled);
        await writeLog(tx, "SUCCESS", entry);
      }),
    );
    return this.get(code);
  }

  /** New credentials take the place of the old ones only after the provider accepted them. */
  private async replace(profile: ProviderProfile, version: number, app: ProviderApp, entry: LogEntry) {
    // Asked before the test, so that nobody waits for a provider only to hear that the page is out of date.
    if ((await this.versionOf(profile.code)) !== version) throw outOfDate();
    const sealed = this.settings.seal(app.secret);
    const failed = await tried(profile, app);
    await this.log.attempt(failed ? { ...entry, details: { test: failed } } : entry, async () => {
      if (failed) throw apiError(409, "PROVIDER_TEST_FAILED", `${meaning(failed)} Nothing was changed.`);
      await this.console.run(async (tx) => {
        await lockProvider(tx, profile.code, version);
        await storeProviderApp(tx, profile.code, app.clientId, sealed);
        await writeLog(tx, "SUCCESS", entry);
      });
    });
    return this.get(profile.code);
  }

  private known(code: string): ProviderProfile {
    const profile = this.settings.profile(code);
    if (!profile) throw notFound();
    return profile;
  }

  private versionOf(code: string): Promise<number> {
    return this.console.run(async (tx) => (await providerRows(tx)).get(code)?.version ?? 0);
  }

  private async mail(tx: Transaction) {
    return (await this.health.states(tx, new Date())).find(({ id }) => id === "email");
  }

  /** How the connections and webhooks of these providers go, each counted once for all of them. */
  private async facts(tx: Transaction, profiles: readonly ProviderProfile[]): Promise<(profile: ProviderProfile) => Health> {
    const count = (statuses: readonly string[]) => sql<number>`(count(*) filter (where ${inArray(connections.status, statuses as never)}))::int`;
    const used = await tx
      .select({
        provider: connections.provider, active: count(["ACTIVE"]), failing: count(["ERROR", "SUSPENDED"]), needsReauth: count(["NEEDS_REAUTH"]),
        businesses: sql<number>`(count(distinct ${connections.businessId}) filter (where ${connections.status} <> 'REVOKED'))::int`,
        lastSuccessAt: sql<string | null>`max(${connections.lastSuccessAt})`,
      })
      .from(connections)
      .where(inArray(connections.provider, profiles.map(({ code }) => code)))
      .groupBy(connections.provider);
    const received = await deliveryHealth(tx, profiles.flatMap(({ webhook }) => (webhook ? [webhook.source] : [])));
    return ({ code, connections: connectable, webhook }) => {
      const mine = used.find(({ provider }) => provider === code);
      const hooks = webhook && received.get(webhook.source);
      return {
        connections: connectable ? { active: mine?.active ?? 0, failing: mine?.failing ?? 0, needsReauth: mine?.needsReauth ?? 0 } : null,
        webhooks: webhook && { received: hooks?.received ?? 0, failed: hooks?.failed ?? 0, lastReceivedAt: hooks?.lastReceivedAt ?? null },
        connectedBusinesses: connectable ? (mine?.businesses ?? 0) : null,
        lastSuccessAt: latest(mine?.lastSuccessAt && new Date(mine.lastSuccessAt).toISOString(), hooks?.lastProcessedAt),
      };
    };
  }
}

type Mail = { state: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN"; checkedAt: string | null } | undefined;

function summary(profile: ProviderProfile, row: ProviderRow | undefined, facts: Health, mail: Mail): OperatorProvider {
  const { code, name, category } = profile;
  if (code === EMAIL) {
    const status = !mail || mail.state === "UNKNOWN" ? "UNKNOWN" : mail.state === "OPERATIONAL" ? "READY" : "FAILING";
    return { code, name, category, status, ...facts, lastSuccessAt: status === "READY" ? (mail?.checkedAt ?? null) : null };
  }
  const status = ((): OperatorProviderStatus => {
    if (row && !row.enabled) return "DISABLED";
    if (!row?.rotatedAt && !serverApp(profile)) return "NOT_SET_UP";
    return row?.testCode ? "FAILING" : "READY";
  })();
  return { code, name, category, status, ...facts, lastSuccessAt: latest(facts.lastSuccessAt, row?.testCode ? null : row?.testedAt?.toISOString()) };
}

/** Null when the provider accepted the credentials, or the code of what went wrong. */
async function tried(profile: ProviderProfile, app: ProviderApp): Promise<string | null> {
  try {
    await profile.test?.(app);
    return null;
  } catch (error) {
    if (error instanceof ProviderTestFailed) return error.code;
    throw error;
  }
}

const address = (path: string) => `${webOrigin().replace(/\/$/, "")}${path}`;
const about = ({ code, name }: ProviderProfile, actor: OperatorContext, source: Source) => ({ actor, source, resource: { type: "provider" as const, id: code, label: name } });
const outOfDate = () => apiError(409, "VERSION_CONFLICT", "This provider was changed meanwhile. Reload the page and try again.");
const notSetUp = () => apiError(409, "PROVIDER_NOT_SET_UP", "This provider has no credentials yet.");
const notEditable = () => apiError(409, "PROVIDER_NOT_EDITABLE", "The credentials of this provider are set on the server.");
