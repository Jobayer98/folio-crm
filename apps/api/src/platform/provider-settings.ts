import { randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { platformProviders as providers } from "@folio/database/schema/platform";
import { and, eq, lt, sql } from "drizzle-orm";
import { Database, type Transaction } from "./database.js";
import { apiError } from "./errors.js";
import { Participants, defineKind } from "./participants.js";
import { PLATFORM_SCOPE, SealedSecretHolders, SecretVault } from "./vault.js";

/** Folio's own registration at a provider. Held in memory only while it is used. */
export interface ProviderApp {
  /** Null for a provider that knows Folio by the secret alone. */
  clientId: string | null;
  secret: string;
}

/** The provider said no to a test, or answered in a way that proves nothing. Carries a short code, never an answer. */
export class ProviderTestFailed extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** A provider as the console shows and changes it (BR-OPS-032). The module that owns the adapter registers it. */
export interface ProviderProfile {
  code: string;
  name: string;
  category: "LEAD_SOURCE" | "MAILBOX" | "CALENDAR" | "MESSAGING" | "PAYMENTS" | "EMAIL";
  /** Server settings that count until something is stored. */
  clientIdVar: string | null;
  secretVar: string | null;
  /** What staff can replace: ID and secret together or the secret alone, only the secret, or nothing. */
  editable: "APP" | "SECRET" | "NONE";
  /** Whether it can be switched off. Never for one that Folio itself cannot do without. */
  switchable: boolean;
  /** Whether customers connect accounts of their own to it. */
  connections: boolean;
  scopes: readonly string[];
  /** Where the provider sends people back to, on Folio's public address. */
  callbackPath: string | null;
  webhook: { path: string; source: string; events: readonly string[]; secretVar: string | null } | null;
  /** A harmless request with these credentials. Throws `ProviderTestFailed`. Runs outside any transaction. */
  test?(app: ProviderApp): Promise<void>;
}

export const ProviderProfiles = defineKind<ProviderProfile>("provider-profile", { owner: "platform" });

/** Everything about a stored provider except its secret, which the console's role cannot read. */
const shown = {
  provider: providers.provider,
  enabled: providers.enabled,
  clientId: providers.clientId,
  lastFour: providers.lastFour,
  rotatedAt: providers.rotatedAt,
  testedAt: providers.testedAt,
  testCode: providers.testCode,
  version: providers.version,
  updatedAt: providers.updatedAt,
};
export type ProviderRow = { [Key in keyof typeof shown]: (typeof providers.$inferSelect)[Key] };

/** Four characters of a short secret would give too much of it away. */
const SHORTEST_SHOWN = 12;
export const lastFourOf = (secret: string): string | null => (secret.length >= SHORTEST_SHOWN ? secret.slice(-4) : null);

const binding = (id: string) => ({ workspaceId: PLATFORM_SCOPE, purpose: "platform.provider-secret", recordId: id });
const setting = (name: string | null) => (name ? (process.env[name] ?? "").trim() : "");

/**
 * What staff set for the outside providers, over the server's settings. Read from the database at every use, so a
 * change counts at once in every process. A stored secret is used together with the client ID stored beside it, never
 * with one from the server.
 */
@Injectable()
export class ProviderSettings implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.participants.register(SealedSecretHolders, {
      name: "platform.providers",
      impl: { name: "platform.providers", rewrap: (limit, current) => this.rewrap(limit, current), countByVersion: () => this.countByVersion() },
    });
  }

  register(profile: ProviderProfile) {
    this.participants.register(ProviderProfiles, { name: profile.code, impl: Object.freeze({ ...profile }) });
  }

  profiles(): ProviderProfile[] {
    return this.participants.list(ProviderProfiles).map(({ impl }) => impl);
  }

  profile(code: string): ProviderProfile | undefined {
    return this.participants.find(ProviderProfiles, code);
  }

  /** The codes of the providers that are switched off. Inside a unit of work pass its `tx`. */
  async disabled(tx?: Transaction): Promise<Set<string>> {
    if (!tx) return this.database.run({}, (own) => this.disabled(own));
    const rows = await tx.select({ provider: providers.provider }).from(providers).where(eq(providers.enabled, false));
    return new Set(rows.map(({ provider }) => provider));
  }

  async isOn(code: string, tx?: Transaction): Promise<boolean> {
    return !(await this.disabled(tx)).has(code);
  }

  /** The credentials in use, stored or from the server; null when there are none. Whether it is switched on is not asked. */
  async app(code: string): Promise<ProviderApp | null> {
    const profile = this.profile(code);
    if (!profile || profile.editable === "NONE") return null;
    const [row] = await this.database.run({}, (tx) => tx.select().from(providers).where(eq(providers.provider, code)));
    if (row?.keyVersion && row.wrappedKey && row.nonce && row.ciphertext) {
      const { keyVersion, wrappedKey, nonce, ciphertext } = row;
      return { clientId: row.clientId, secret: this.vault.open(binding(row.id), { keyVersion, wrappedKey, nonce, ciphertext }).toString("utf8") };
    }
    return serverApp(profile);
  }

  /** Seals a secret for `storeProviderApp`. 409 `SECRETS_OFF` on a server without keys to seal with. */
  seal(secret: string) {
    const id = randomUUID();
    try {
      return { id, ...this.vault.seal(binding(id), Buffer.from(secret, "utf8")), lastFour: lastFourOf(secret) };
    } catch {
      throw apiError(409, "SECRETS_OFF", "This server has no keys to store secrets with. Set SECRET_KEYS first.");
    }
  }

  private rewrap(limit: number, current: number): Promise<number> {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx.select().from(providers).where(lt(providers.keyVersion, current)).limit(limit).for("update", { skipLocked: true });
      for (const { id, keyVersion, wrappedKey, nonce, ciphertext } of rows) {
        if (!keyVersion || !wrappedKey || !nonce || !ciphertext) continue;
        const sealed = this.vault.rewrap(binding(id), { keyVersion, wrappedKey, nonce, ciphertext });
        await tx.update(providers).set({ keyVersion: sealed.keyVersion, wrappedKey: sealed.wrappedKey }).where(and(eq(providers.id, id), eq(providers.keyVersion, keyVersion)));
      }
      return rows.length;
    });
  }

  private countByVersion(): Promise<Record<number, number>> {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx.select({ version: providers.keyVersion, count: sql<number>`count(*)::int` }).from(providers).where(sql`${providers.keyVersion} is not null`).groupBy(providers.keyVersion);
      return Object.fromEntries(rows.map((row) => [row.version, row.count]));
    });
  }
}

/** What this process has in its settings; null unless complete. */
export function serverApp({ clientIdVar, secretVar }: ProviderProfile): ProviderApp | null {
  const [clientId, secret] = [setting(clientIdVar), setting(secretVar)];
  return secret && (clientId || !clientIdVar) ? { clientId: clientId || null, secret } : null;
}

/** What is stored about the providers, for the console's role. `version` counts the changes; tests are not changes. */
export async function providerRows(tx: Transaction): Promise<Map<string, ProviderRow>> {
  const rows = await tx.select(shown).from(providers);
  return new Map(rows.map((row) => [row.provider, { ...row, version: row.version - 1 }]));
}

/** The provider's row, locked until the unit of work ends, as the caller last saw it. Version 0 is one nobody changed. */
export async function lockProvider(tx: Transaction, code: string, version: number): Promise<ProviderRow> {
  await tx.insert(providers).values({ provider: code }).onConflictDoNothing({ target: providers.provider });
  const [row] = await tx.select(shown).from(providers).where(eq(providers.provider, code)).for("no key update");
  // A test may have made the row; only a change counts up from there.
  if (!row || row.version - 1 !== version) throw apiError(409, "VERSION_CONFLICT", "This provider was changed meanwhile. Reload the page and try again.");
  return { ...row, version };
}

const changed = { version: sql`${providers.version} + 1`, updatedAt: sql`statement_timestamp()` };

/** Puts new credentials in place of the ones in use. They were tested just before. */
export async function storeProviderApp(tx: Transaction, code: string, clientId: string | null, sealed: ReturnType<ProviderSettings["seal"]>): Promise<void> {
  await tx
    .update(providers)
    .set({ ...sealed, clientId, rotatedAt: sql`statement_timestamp()`, testedAt: sql`statement_timestamp()`, testCode: null, ...changed })
    .where(eq(providers.provider, code));
}

export async function setProviderEnabled(tx: Transaction, code: string, enabled: boolean): Promise<void> {
  await tx.update(providers).set({ enabled, ...changed }).where(eq(providers.provider, code));
}

/** The result of a test, unless the provider was changed since `version`, which the test then says nothing about. */
export async function noteProviderTest(tx: Transaction, code: string, version: number, testCode: string | null): Promise<void> {
  await tx
    .insert(providers)
    .values({ provider: code, testedAt: sql`statement_timestamp()`, testCode })
    .onConflictDoUpdate({ target: providers.provider, set: { testedAt: sql`statement_timestamp()`, testCode }, setWhere: eq(providers.version, version + 1) });
}
