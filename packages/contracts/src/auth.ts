import { z } from "zod";

export function validPassword(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256 || /[\uD800-\uDFFF]/u.test(value)) return false;
  const length = Array.from(value).length;
  return length >= 12 && length <= 128;
}

export const registration = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .refine(
      (value) => Array.from(value).length <= 200 && !/[\p{Cc}\p{Cs}]/u.test(value),
      "Use up to 200 characters without control characters.",
    ),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter a valid email address." }))
    .refine(
      (value) => new TextEncoder().encode(value).length <= 254,
      "Use an email address of up to 254 bytes.",
    ),
  password: z.string().refine(validPassword, "Use 12 to 128 characters."),
});

export const loginInput = registration.pick({ email: true, password: true });
export const forgotInput = registration.pick({ email: true });
export const sessionCommand = z.strictObject({});

export const verification = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const resetInput = verification.extend({ password: registration.shape.password });

/** The six digits of an authenticator app. */
export const mfaCode = z.string().regex(/^[0-9]{6}$/, "Enter the six digits.");
export const mfaCodeInput = z.strictObject({ code: mfaCode });

/** Recovery codes (BR-IDN-009): characters that are not mistaken for one another when they are copied from paper. */
export const RECOVERY_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const RECOVERY_CODE_LENGTH = 10;
const recoveryCodePattern = new RegExp(`^[${RECOVERY_CODE_ALPHABET}]{${RECOVERY_CODE_LENGTH}}$`);

/** What somebody typed, without the case, spaces and hyphens that only help reading. */
export const recoveryCode = z
  .string()
  .max(20, "Enter the 10 characters of one recovery code.")
  .transform((value) => value.toLowerCase().replace(/[\s-]/g, ""))
  .refine((value) => recoveryCodePattern.test(value), "Enter the 10 characters of one recovery code.");

/** The second step of a sign-in: the token of the first, and exactly one proof. */
export const mfaChallengeInput = z
  .strictObject({ challengeToken: verification.shape.token, code: mfaCode.optional(), recoveryCode: recoveryCode.optional() })
  .refine(({ code, recoveryCode: recovery }) => (code === undefined) !== (recovery === undefined), {
    path: ["code"],
    message: "Send a code or a recovery code.",
  });
