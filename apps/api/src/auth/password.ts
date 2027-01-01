import { Algorithm, hash, verify } from "@node-rs/argon2";
import { validPassword } from "@folio/contracts/auth";
import { longEnough, passwordRule } from "@folio/contracts/platform-settings";
import type { PlatformSettings } from "../platform/public.js";
import { authError } from "./http.js";

export async function hashPassword(password: string): Promise<string> {
  if (!validPassword(password)) throw new RangeError("Password must contain 12 to 128 Unicode characters.");
  return hash(password, { algorithm: Algorithm.Argon2id, memoryCost: 65536, timeCost: 2, parallelism: 1 });
}

/** Refuses a new password that is shorter than staff ask for. Passwords from before go on working. */
export async function checkNewPassword(settings: PlatformSettings, password: string): Promise<void> {
  const { userPasswordLength } = await settings.read("security");
  if (!longEnough(password, userPasswordLength)) throw authError(400, "INVALID_INPUT", "Choose another password.", { password: passwordRule(userPasswordLength) });
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (!validPassword(password)) return false;
  return verify(storedHash, password);
}
