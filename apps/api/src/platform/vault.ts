import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readSecretKeys, type SecretKeys } from "@folio/config/env";
import { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { Participants, defineKind } from "./participants.js";

/** What an owner stores for one secret, for example in four columns. */
export interface SealedSecret {
  keyVersion: number;
  /** The data key, encrypted by the key-encryption key: nonce, tag and ciphertext. */
  wrappedKey: Buffer;
  nonce: Buffer;
  /** The plaintext encrypted by the data key, with its 16-byte tag appended. */
  ciphertext: Buffer;
}

/** Where a secret belongs. A sealed value opens only with the same binding. */
export interface SecretBinding {
  workspaceId: string;
  /** From the owner's closed list, for example `integration.oauth-token`. */
  purpose: string;
  /** The owner's row, whose ID it generates before sealing. */
  recordId: string;
}

/** The `workspaceId` of a secret that belongs to Folio itself and to no workspace. No workspace ever has this ID. */
export const PLATFORM_SCOPE = "00000000-0000-0000-0000-000000000000";

/** A module that stores sealed secrets re-wraps its rows when the current key changes. */
export interface SealedSecretHolder {
  /** `<context>.<what>`. */
  name: string;
  /** Re-wraps at most `limit` rows below `current` in one transaction of its own; returns how many. */
  rewrap(limit: number, current: number): Promise<number>;
  /** Rows per key version still stored. */
  countByVersion(): Promise<Record<number, number>>;
}

export const SealedSecretHolders = defineKind<SealedSecretHolder>("sealed-secret-holder", { owner: "platform" });

/** Sealing or opening failed. Never carries key, plaintext or ciphertext. */
export class VaultError extends Error {}

const PURPOSE = /^[a-z]+(-[a-z]+)*\.[a-z]+(-[a-z]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BATCH = 500;

function aad(binding: SecretBinding, keyVersion?: number) {
  if (!UUID.test(binding.workspaceId) || !UUID.test(binding.recordId) || !PURPOSE.test(binding.purpose)) {
    throw new VaultError("Invalid secret binding.");
  }
  const parts = [binding.workspaceId, binding.purpose, binding.recordId];
  if (keyVersion !== undefined) parts.push(String(keyVersion));
  return Buffer.from(parts.join("|"));
}

function encrypt(key: Buffer, plaintext: Buffer, additional: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(additional);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { nonce, sealed: Buffer.concat([body, cipher.getAuthTag()]) };
}

function decrypt(key: Buffer, nonce: Buffer, sealed: Buffer, additional: Buffer) {
  if (nonce.length !== 12 || sealed.length < 16) throw new VaultError("The secret cannot be opened.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(additional);
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  } catch {
    throw new VaultError("The secret cannot be opened.");
  }
}

/**
 * Envelope encryption for secrets kept in the database (B5, D115). Each secret has its own random data key; the
 * key-encryption key wraps only that data key, so rotation re-wraps without touching the ciphertext. The binding is
 * authenticated, so a value copied to another workspace, purpose or record does not open.
 */
@Injectable()
export class SecretVault implements OnModuleInit {
  private readonly secrets: SecretKeys | null = readSecretKeys(process.env);
  private readonly processKey = randomBytes(32);

  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
  ) {}

  onModuleInit() {
    this.jobs.cron({ name: "platform.secrets-rewrap", cron: "30 3 * * *", run: async () => void (await this.rewrapAll()) });
  }

  /**
   * Keys for signing short-lived tokens of one purpose, the current one first: sign with it, accept any, so that a
   * rotation does not break tokens already given out. Without configured keys (development) they last as long as the
   * process.
   */
  signingKeys(purpose: string): Buffer[] {
    if (!PURPOSE.test(purpose)) throw new VaultError("Invalid signing purpose.");
    const { keys, current } = this.secrets ?? { keys: new Map([[1, this.processKey]]), current: 1 };
    const versions = [current, ...[...keys.keys()].filter((version) => version !== current)];
    return versions.map((version) => createHmac("sha256", keys.get(version) as Buffer).update(`folio-signing|${purpose}`).digest());
  }

  /** The version new secrets are sealed with. */
  currentVersion(): number {
    return this.keys().current;
  }

  seal(binding: SecretBinding, plaintext: Buffer): SealedSecret {
    const { keys, current } = this.keys();
    const dataKey = randomBytes(32);
    try {
      const body = encrypt(dataKey, plaintext, aad(binding));
      return { keyVersion: current, wrappedKey: this.wrap(keys, current, dataKey, binding), nonce: body.nonce, ciphertext: body.sealed };
    } finally {
      dataKey.fill(0);
    }
  }

  /** The plaintext. Use it within the call and overwrite it afterwards. */
  open(binding: SecretBinding, sealed: SealedSecret): Buffer {
    const dataKey = this.unwrap(binding, sealed);
    try {
      return decrypt(dataKey, sealed.nonce, sealed.ciphertext, aad(binding));
    } finally {
      dataKey.fill(0);
    }
  }

  /** The same secret under the current key version; the ciphertext is unchanged. */
  rewrap(binding: SecretBinding, sealed: SealedSecret): SealedSecret {
    const { keys, current } = this.keys();
    if (sealed.keyVersion === current) return sealed;
    const dataKey = this.unwrap(binding, sealed);
    try {
      return { ...sealed, keyVersion: current, wrappedKey: this.wrap(keys, current, dataKey, binding) };
    } finally {
      dataKey.fill(0);
    }
  }

  /**
   * The rotation job: every holder re-wraps its old rows in batches until none is left, then the counts per version
   * are logged, so an old key is removed only when its count is zero. A holder that fails does not stop the others.
   * Safe to repeat after an interruption: each batch commits on its own and only old rows are chosen.
   */
  async rewrapAll(): Promise<Record<string, Record<number, number>>> {
    const current = this.currentVersion();
    const counts: Record<string, Record<number, number>> = {};
    let failure: unknown;
    for (const { name, impl } of this.participants.list(SealedSecretHolders)) {
      try {
        for (let done = BATCH; done >= BATCH; ) done = await impl.rewrap(BATCH, current);
        counts[name] = await impl.countByVersion();
        log.info("Secrets re-wrapped.", { handler: name, count: Object.values(counts[name]).reduce((a, b) => a + b, 0) });
      } catch (error) {
        failure ??= error;
        log.error("Secret re-wrap failed.", { handler: name });
      }
    }
    if (failure) throw failure;
    return counts;
  }

  private keys(): SecretKeys {
    if (!this.secrets) throw new VaultError("No secret keys are configured (SECRET_KEYS).");
    return this.secrets;
  }

  private wrap(keys: ReadonlyMap<number, Buffer>, version: number, dataKey: Buffer, binding: SecretBinding) {
    const kek = keys.get(version);
    if (!kek) throw new VaultError("Unknown key version.");
    const { nonce, sealed } = encrypt(kek, dataKey, aad(binding, version));
    return Buffer.concat([nonce, sealed]);
  }

  private unwrap(binding: SecretBinding, sealed: SealedSecret) {
    const kek = this.keys().keys.get(sealed.keyVersion);
    if (!kek) throw new VaultError("The secret cannot be opened.");
    const dataKey = decrypt(kek, sealed.wrappedKey.subarray(0, 12), sealed.wrappedKey.subarray(12), aad(binding, sealed.keyVersion));
    if (dataKey.length !== 32) throw new VaultError("The secret cannot be opened.");
    return dataKey;
  }
}
