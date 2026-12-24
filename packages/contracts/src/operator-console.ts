import { z } from "zod";
import { registration, validPassword } from "./auth.js";

/** Every permission of the operator console, by area. A `manage` permission needs its area's `view`. */
export const operatorPermissions = [
  "businesses.view", "businesses.manage", "businesses.suspend",
  "users.view", "users.manage",
  "plans.view", "plans.manage", "plans.publish",
  "subscriptions.view", "subscriptions.manage",
  "billing.view", "billing.refund",
  "coupons.view", "coupons.manage",
  "features.view", "features.manage",
  "integrations.view", "integrations.manage",
  "content.view", "content.manage",
  "operations.view", "operations.manage",
  "support.view", "support.manage", "support.access",
  "admins.view", "admins.manage",
  "audit.view",
  "settings.view", "settings.manage", "settings.security",
] as const;
export type OperatorPermission = (typeof operatorPermissions)[number];

export const operatorPassword = z
  .string()
  .refine(validPassword, "Use 12 to 128 characters.")
  .refine((value) => /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value) && /\p{Nd}/u.test(value), "Use an upper-case letter, a lower-case letter and a digit.");

/** Sign-in checks only that a password could exist, so that the answer says nothing about the rules. */
export const operatorLogin = z.strictObject({ email: registration.shape.email, password: z.string().min(1).max(256) });
export const operatorCode = z.strictObject({ code: z.string().regex(/^[0-9]{6}$/, "Enter the six digits.") });
export const operatorForgot = z.strictObject({ email: registration.shape.email });
export const operatorNewPassword = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "The link is incomplete."), password: operatorPassword });

const day = z.iso.date("Use a date like 2026-01-31.");
export const operatorAuditQuery = z.strictObject({
  operatorId: z.uuid().optional(),
  businessId: z.uuid().optional(),
  action: z.string().max(80).regex(/^[a-z]+(-[a-z]+)*[.][a-z]+(-[a-z]+)*$/).optional(),
  result: z.enum(["SUCCESS", "FAILURE", "DENIED"]).optional(),
  /** Whole days in UTC, both included. */
  from: day.optional(),
  to: day.optional(),
  cursor: z.string().max(1024).optional(),
  limit: z.string().regex(/^[0-9]{1,3}$/).transform(Number).pipe(z.number().min(1).max(100)).default(25),
}).refine((q) => !q.from || !q.to || q.from <= q.to, { path: ["to"], message: "Choose an end after the start." });
export type OperatorAuditFilter = z.output<typeof operatorAuditQuery>;
