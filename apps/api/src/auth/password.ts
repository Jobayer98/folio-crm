import { Algorithm, hash, verify } from "@node-rs/argon2";
import { validPassword } from "@folio/contracts/auth";

export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new RangeError("Password must contain 12 to 128 Unicode characters.");
  return hash(password, { algorithm: Algorithm.Argon2id, memoryCost: 65536, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (!validPassword(password)) return false;
  return verify(storedHash, password);
}
