import { randomInt } from "node:crypto";
import { Algorithm, hashRaw } from "@node-rs/argon2";
import { RECOVERY_CODE_ALPHABET, RECOVERY_CODE_LENGTH } from "@folio/contracts/auth";

/** Wrong codes that end a challenge, and how long one lasts (BR-IDN-008). */
export const CHALLENGE_TRIES = 5;
export const CHALLENGE_LASTS_MS = 5 * 60_000;
/** Recovery codes made at a time (BR-IDN-009). */
export const RECOVERY_CODES = 10;

export type MfaState = "OFF" | "STARTED" | "ON";

/** A key that no code has confirmed yet protects nothing, so it must not be asked for either. */
export function mfaState(row: { enabledAt: Date | null } | undefined): MfaState {
  if (!row) return "OFF";
  return row.enabledAt ? "ON" : "STARTED";
}

export const challengeOpen = (challenge: { expiresAt: Date; attempts: number } | undefined, now: Date): boolean =>
  challenge !== undefined && challenge.attempts < CHALLENGE_TRIES && challenge.expiresAt.getTime() > now.getTime();

/** After one more wrong code. With none left the challenge is over. */
export function wrongCode(attempts: number): { attempts: number; left: number } {
  const next = Math.min(attempts + 1, CHALLENGE_TRIES);
  return { attempts: next, left: CHALLENGE_TRIES - next };
}

export function newRecoveryCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODES) {
    codes.add(Array.from({ length: RECOVERY_CODE_LENGTH }, () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)]).join(""));
  }
  return [...codes];
}

/** In two halves, which are easier to copy. The hyphen is not part of the code. */
export const shownRecoveryCode = (code: string) => `${code.slice(0, RECOVERY_CODE_LENGTH / 2)}-${code.slice(RECOVERY_CODE_LENGTH / 2)}`;

/**
 * The stored form of a recovery code. About 50 bits could be guessed against a fast hash in a copy of the database, so
 * it is a slow one. The account is the salt: the same code of two people differs, and one computation finds a code among
 * the account's ten.
 */
export async function recoveryCodeDigest(userId: string, code: string): Promise<string> {
  const salt = Buffer.from(userId.replaceAll("-", ""), "hex");
  const digest = await hashRaw(code, { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1, outputLen: 32, salt });
  return digest.toString("hex");
}
