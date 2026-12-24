import { operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { count, eq, isNotNull, lt } from "drizzle-orm";
import { OperatorDatabase, PLATFORM_SCOPE, Participants, SealedSecretHolders, SecretVault, type SealedSecret } from "../platform/public.js";

const binding = (operatorId: string) => ({ workspaceId: PLATFORM_SCOPE, purpose: "operator.authenticator", recordId: operatorId });

type Stored = Pick<typeof operators.$inferSelect, "id" | "totpKeyVersion" | "totpWrappedKey" | "totpNonce" | "totpCiphertext">;
const columns = (sealed: SealedSecret) => ({
  totpKeyVersion: sealed.keyVersion,
  totpWrappedKey: sealed.wrappedKey,
  totpNonce: sealed.nonce,
  totpCiphertext: sealed.ciphertext,
});
function sealedIn(row: Stored): SealedSecret | null {
  const { totpKeyVersion: keyVersion, totpWrappedKey: wrappedKey, totpNonce: nonce, totpCiphertext: ciphertext } = row;
  return keyVersion !== null && wrappedKey && nonce && ciphertext ? { keyVersion, wrappedKey, nonce, ciphertext } : null;
}

/** Operators' authenticator keys, sealed by the vault and bound to their account. */
@Injectable()
export class AuthenticatorKeys implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    const name = "operator-console.authenticators";
    this.participants.register(SealedSecretHolders, {
      name,
      impl: { name, rewrap: (limit, current) => this.rewrap(limit, current), countByVersion: () => this.countByVersion() },
    });
  }

  /** The columns to store for a new key. */
  seal(operatorId: string, key: Buffer) {
    return columns(this.vault.seal(binding(operatorId), key));
  }

  /** The key, or null when none is stored. Overwrite it after use. */
  open(row: Stored): Buffer | null {
    const sealed = sealedIn(row);
    return sealed && this.vault.open(binding(row.id), sealed);
  }

  private async rewrap(limit: number, current: number): Promise<number> {
    if (!this.database.configured) return 0;
    return this.database.run(async (tx) => {
      const old = await tx.select().from(operators).where(lt(operators.totpKeyVersion, current)).limit(limit).for("update");
      for (const row of old) {
        const sealed = sealedIn(row);
        if (sealed) await tx.update(operators).set(columns(this.vault.rewrap(binding(row.id), sealed))).where(eq(operators.id, row.id));
      }
      return old.length;
    });
  }

  private async countByVersion(): Promise<Record<number, number>> {
    if (!this.database.configured) return {};
    const rows = await this.database.run((tx) =>
      tx.select({ version: operators.totpKeyVersion, rows: count() }).from(operators).where(isNotNull(operators.totpKeyVersion)).groupBy(operators.totpKeyVersion),
    );
    return Object.fromEntries(rows.map((row) => [row.version, row.rows]));
  }
}
