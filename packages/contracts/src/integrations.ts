import { z } from "zod";

export const connectionStatuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] as const;
export type ConnectionStatus = (typeof connectionStatuses)[number];

/** States that need an Owner or Admin to act: shown as "needs attention". */
export const attentionStatuses: readonly ConnectionStatus[] = ["ERROR", "NEEDS_REAUTH"];

export const listConnectionsQuery = z.strictObject({
  provider: z
    .string()
    .max(50)
    .regex(/^[a-z]+(-[a-z]+)*$/, "Use a provider code.")
    .optional(),
  status: z.enum(connectionStatuses).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListConnectionsQuery = z.infer<typeof listConnectionsQuery>;

const displayName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine(
    (value) => Array.from(value).length <= 100 && !/[\p{Cc}\p{Cs}]/u.test(value),
    "Use up to 100 characters without control characters.",
  );
const version = z.number().int().min(1).max(2147483647);

/** `createWebhookConnection`. */
export const createWebhookInput = z.strictObject({ displayName });
export type CreateWebhookInput = z.infer<typeof createWebhookInput>;

/** `updateIntegrationConnection`: only the name can change. */
export const updateConnectionInput = z.strictObject({ expectedVersion: version, displayName });
export type UpdateConnectionInput = z.infer<typeof updateConnectionInput>;

/** `rotateWebhookSecret`. */
export const rotateSecretInput = z.strictObject({ expectedVersion: version });
export type RotateSecretInput = z.infer<typeof rotateSecretInput>;

/** `startOAuthConnection`. */
export const startOAuthInput = z.strictObject({
  provider: z
    .string()
    .max(50)
    .regex(/^[a-z]+(-[a-z]+)*$/, "Choose a provider."),
});
export type StartOAuthInput = z.infer<typeof startOAuthInput>;

/** `reauthorizeConnection` and `disconnectConnection`. */
export const connectionVersionInput = z.strictObject({ expectedVersion: version });
export type ConnectionVersionInput = z.infer<typeof connectionVersionInput>;

export const deliveryStatuses = ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"] as const;
/** `listConnectionDeliveries`. */
export const listDeliveriesQuery = z.strictObject({
  status: z.enum(deliveryStatuses).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuery>;
