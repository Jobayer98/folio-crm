import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Time-based one-time codes (RFC 6238) with the values every authenticator app uses: SHA-1, 30 seconds, 6 digits.
const STEP_SECONDS = 30;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 160 bits. */
export const newTotpKey = () => randomBytes(20);

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let text = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      text += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? text + ALPHABET[(value << (5 - bits)) & 31] : text;
}

export function totpCode(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac[19] as number) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * The time step a code belongs to, or null. A clock may be one step off either way. Steps up to `lastStep` are spent, so
 * a code seen over a shoulder or on the wire is worth nothing after its first use.
 */
export function matchTotp(key: Buffer, code: string, lastStep: number | null, now = Date.now()): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  let match: number | null = null;
  for (const step of [current - 1, current, current + 1]) {
    const equal = timingSafeEqual(Buffer.from(totpCode(key, step)), Buffer.from(code));
    if (equal && step > (lastStep ?? 0)) match ??= step;
  }
  return match;
}

/** What the QR code holds. Apps show the issuer above the code. */
export function totpUri(key: Buffer, account: string, issuer: string): string {
  const query = new URLSearchParams({ secret: base32(key), issuer });
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?${query.toString().replaceAll("+", "%20")}`;
}
