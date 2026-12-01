import { Algorithm, hash, verify } from "@node-rs/argon2";

function validPassword(value: unknown): value is string {
  // A Unicode code point takes at most two UTF-16 code units.
  if (typeof value !== "string" || value.length > 256 || /[\uD800-\uDFFF]/u.test(value)) return false;
  const length = Array.from(value).length;
  return length >= 12 && length <= 128;
}

export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new RangeError("Password must contain 12 to 128 Unicode characters.");
  return hash(password, { algorithm: Algorithm.Argon2id, memoryCost: 65536, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (!validPassword(password)) return false;
  return verify(storedHash, password);
}
