import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { integrationCredentials as credentials, type credentialPurposes } from "@folio/database/schema/integrations";
import { and, eq, getTableColumns, inArray, lt, sql } from "drizzle-orm";
import { Database, Participants, SealedSecretHolders, SecretVault, type SecretBinding, type Transaction } from "../platform/public.js";

export type CredentialPurpose = (typeof credentialPurposes)[number];

/**
 * The vault binding for a credential. A previous secret keeps the binding of the current one, so rotation only moves the
 * row to its `.previous` purpose and never re-seals it.
 */
const binding = (workspaceId: string, connectionId: string, purpose: CredentialPurpose): SecretBinding => ({
  workspaceId,
  purpose: purpose.replace(/\.previous$/, ""),
  recordId: connectionId,
});

/**
 * Sealed connection credentials (BR-INT-008): written and opened only here, never listed, logged or returned. Every
 * call runs in the caller's unit of work, whose workspace the row must belong to.
 */
@Injectable()
export class Credentials implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.participants.register(SealedSecretHolders, {
      name: "integrations.credentials",
      impl: { name: "integrations.credentials", rewrap: (limit, current) => this.rewrap(limit, current), countByVersion: () => this.countByVersion() },
    });
  }

  /** Seals and stores a value, replacing any earlier one for the same purpose. */
  async put(tx: Transaction, workspaceId: string, connectionId: string, purpose: CredentialPurpose, value: Buffer, expiresAt: Date | null = null) {
    const sealed = this.vault.seal(binding(workspaceId, connectionId, purpose), value);
    await tx
      .insert(credentials)
      .values({ workspaceId, connectionId, purpose, ...sealed, expiresAt })
      .onConflictDoUpdate({
        target: [credentials.workspaceId, credentials.connectionId, credentials.purpose],
        set: { ...sealed, expiresAt, updatedAt: sql`statement_timestamp()` },
      });
  }

  /** The opened values for these purposes that have not expired. */
  async open(tx: Transaction, workspaceId: string, connectionId: string, purposes: readonly CredentialPurpose[]) {
    const rows = await tx
      .select()
      .from(credentials)
      .where(
        and(
          eq(credentials.workspaceId, workspaceId),
          eq(credentials.connectionId, connectionId),
          inArray(credentials.purpose, [...purposes]),
          sql`(${credentials.expiresAt} is null or ${credentials.expiresAt} > statement_timestamp())`,
        ),
      );
    return new Map(rows.map((row) => [row.purpose, this.vault.open(binding(workspaceId, connectionId, row.purpose), row)]));
  }

  /** Opened values with their expiry and last write, for a compare-and-set refresh. Expired rows are included. */
  async stamped(tx: Transaction, workspaceId: string, connectionId: string, purposes: readonly CredentialPurpose[]) {
    const rows = await tx
      .select({
        ...getTableColumns(credentials),
        // The database's microseconds: a JavaScript date would round them away and never match again.
        stamp: sql<string>`to_char(${credentials.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(credentials)
      .where(and(eq(credentials.workspaceId, workspaceId), eq(credentials.connectionId, connectionId), inArray(credentials.purpose, [...purposes])));
    return new Map(
      rows.map((row) => [
        row.purpose,
        { value: this.vault.open(binding(workspaceId, connectionId, row.purpose), row), expiresAt: row.expiresAt, stamp: row.stamp },
      ]),
    );
  }

  /** Moves the current value to `previous`, valid until `until`, replacing an older previous one. */
  async retire(tx: Transaction, workspaceId: string, connectionId: string, current: CredentialPurpose, previous: CredentialPurpose, until: Date) {
    const where = (purpose: CredentialPurpose) =>
      and(eq(credentials.workspaceId, workspaceId), eq(credentials.connectionId, connectionId), eq(credentials.purpose, purpose));
    await tx.delete(credentials).where(where(previous));
    await tx.update(credentials).set({ purpose: previous, expiresAt: until, updatedAt: sql`statement_timestamp()` }).where(where(current));
  }

  /** Removes the given purposes, or all of a connection's credentials. */
  async remove(tx: Transaction, workspaceId: string, connectionId: string, purposes?: readonly CredentialPurpose[]) {
    await tx
      .delete(credentials)
      .where(
        and(
          eq(credentials.workspaceId, workspaceId),
          eq(credentials.connectionId, connectionId),
          purposes ? inArray(credentials.purpose, [...purposes]) : undefined,
        ),
      );
  }

  /** Key rotation: re-wraps rows sealed under an older key, across workspaces, under the rotation's own setting. */
  private rewrap(limit: number, current: number): Promise<number> {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx.select().from(credentials).where(lt(credentials.keyVersion, current)).limit(limit).for("update", { skipLocked: true });
      for (const row of rows) {
        const sealed = this.vault.rewrap(binding(row.workspaceId, row.connectionId, row.purpose), row);
        await tx
          .update(credentials)
          .set({ keyVersion: sealed.keyVersion, wrappedKey: sealed.wrappedKey })
          .where(and(eq(credentials.workspaceId, row.workspaceId), eq(credentials.connectionId, row.connectionId), eq(credentials.purpose, row.purpose)));
      }
      return rows.length;
    });
  }

  private countByVersion(): Promise<Record<number, number>> {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx
        .select({ version: credentials.keyVersion, count: sql<number>`count(*)::int` })
        .from(credentials)
        .groupBy(credentials.keyVersion);
      return Object.fromEntries(rows.map((row) => [row.version, row.count]));
    });
  }
}
