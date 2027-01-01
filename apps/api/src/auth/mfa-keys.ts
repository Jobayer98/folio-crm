import { userMfa } from "@folio/database/schema/auth";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { count, eq, lt } from "drizzle-orm";
import { Database, PLATFORM_SCOPE, Participants, SealedSecretHolders, SecretVault, type SealedSecret } from "../platform/public.js";

// Bound to the account: a key copied to another account's row does not open there.
const binding = (userId: string) => ({ workspaceId: PLATFORM_SCOPE, purpose: "identity.authenticator", recordId: userId });

type Stored = Pick<typeof userMfa.$inferSelect, "userId" | "secretKeyVersion" | "secretWrappedKey" | "secretNonce" | "secretCiphertext">;
const columns = (sealed: SealedSecret) => ({
  secretKeyVersion: sealed.keyVersion,
  secretWrappedKey: sealed.wrappedKey,
  secretNonce: sealed.nonce,
  secretCiphertext: sealed.ciphertext,
});
const sealedIn = (row: Stored): SealedSecret => ({ keyVersion: row.secretKeyVersion, wrappedKey: row.secretWrappedKey, nonce: row.secretNonce, ciphertext: row.secretCiphertext });

/** The authenticator keys of accounts, sealed by the vault. */
@Injectable()
export class MfaKeys implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    const name = "identity.authenticators";
    this.participants.register(SealedSecretHolders, {
      name,
      impl: { name, rewrap: (limit, current) => this.rewrap(limit, current), countByVersion: () => this.countByVersion() },
    });
  }

  /** The columns to store for a new key. */
  seal(userId: string, key: Buffer) {
    return columns(this.vault.seal(binding(userId), key));
  }

  /** The key. Overwrite it after use. */
  open(row: Stored): Buffer {
    return this.vault.open(binding(row.userId), sealedIn(row));
  }

  private rewrap(limit: number, current: number): Promise<number> {
    return this.database.run({}, async (tx) => {
      const old = await tx.select().from(userMfa).where(lt(userMfa.secretKeyVersion, current)).limit(limit).for("update");
      for (const row of old) await tx.update(userMfa).set(columns(this.vault.rewrap(binding(row.userId), sealedIn(row)))).where(eq(userMfa.userId, row.userId));
      return old.length;
    });
  }

  private async countByVersion(): Promise<Record<number, number>> {
    const rows = await this.database.db.select({ version: userMfa.secretKeyVersion, rows: count() }).from(userMfa).groupBy(userMfa.secretKeyVersion);
    return Object.fromEntries(rows.map((row) => [row.version, row.rows]));
  }
}
