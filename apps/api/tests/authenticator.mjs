import { totpCode } from "../dist/auth/totp.js";

/** An authenticator app: the codes of the key that the set-up shows. `later` is in steps of 30 seconds. */
export function authenticator(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const at = (later = 0) => totpCode(key, Math.floor(Date.now() / 30_000) + later);
  return {
    code: at,
    /** Six digits that no step near now has. */
    wrong: () => ["000000", "111111", "222222", "333333", "444444", "555555"].find((code) => ![-2, -1, 0, 1, 2].some((later) => at(later) === code)),
  };
}

/** Lets the current code be used again, as if 30 seconds or more had passed since the last one. */
export const nextCode = (admin, userId) => admin.query("update user_mfa set last_step = 1 where user_id = $1", [userId]);
