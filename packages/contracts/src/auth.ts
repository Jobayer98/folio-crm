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
