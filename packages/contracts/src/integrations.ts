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

/** What an API key may be allowed to do: the leads, contacts and companies part of the delegable permissions. */
export const apiKeyPermissions = [
  "leads.create", "leads.read", "leads.update", "leads.assign",
  "contacts.create", "contacts.read", "contacts.update",
  "companies.create", "companies.read", "companies.update",
] as const;
export type ApiKeyPermission = (typeof apiKeyPermissions)[number];
export const apiKeyVisibilities = ["NONE", "WORKSPACE"] as const;
/** The lifetimes a creator picks from, in days (BR-INT-013). */
export const apiKeyLifetimes = [30, 90, 180, 365] as const;

/** `listApiKeys`. */
export const listApiKeysQuery = listConnectionsQuery.pick({ cursor: true, limit: true });
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuery>;

/**
 * `createApiKey`: the shape only. Which permissions and lifetimes are allowed has its own error codes, so the server
 * decides those after this.
 */
export const createApiKeyInput = z.strictObject({
  name: displayName,
  ceiling: z
    .array(z.string().max(50).regex(/^[a-z]+(\.[a-z]+)+$/, "Use a permission code."))
    .min(1, "Choose at least one thing the key may do.")
    .max(20)
    .refine((codes) => new Set(codes).size === codes.length, "Each permission may appear once."),
  visibility: z.enum(apiKeyVisibilities, { error: "Choose whether the key may read records." }),
  expiresInDays: z.number({ error: "Choose when the key expires." }).int().min(1),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInput>;
