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

/** The events a webhook may ask for (BR-INT-019). A server offers those whose module it has. */
export const webhookEvents = [
  "lead.created", "lead.converted", "contact.created", "deal.created", "deal.stage-changed", "deal.won", "deal.lost",
  "ticket.created", "meeting.booked", "invoice.paid",
] as const;
export type WebhookEvent = (typeof webhookEvents)[number];
export const webhookStatuses = ["ACTIVE", "PAUSED"] as const;
export const webhookDeliveryStatuses = ["PENDING", "DELIVERED", "FAILED"] as const;

/**
 * Why Folio cannot send to an address, as far as its text shows, or null. Where its name leads is checked by the
 * server, before saving and again at every delivery.
 */
export function webhookUrlIssue(value: string): string | null {
  if (value.length > 2048) return "Use an address of up to 2,048 characters.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "Enter a full address, such as https://example.com/hooks.";
  }
  if (url.protocol !== "https:") return "Use an address that starts with https://.";
  if (url.username || url.password) return "Leave out the user name and password.";
  if (url.hash) return "Leave out the part after #.";
  if (url.port) return "Use the standard HTTPS port.";
  const host = url.hostname;
  if (host.startsWith("[") || /^[0-9.]+$/.test(host)) return "Use a domain name, not an IP address.";
  if (!host.includes(".") || /\.(localhost|local|internal)\.?$/.test(host)) return "Use a public address that Folio can reach.";
  return null;
}
const webhookUrl = z
  .string({ error: "Enter the address." })
  .trim()
  .min(1, "Enter the address.")
  .superRefine((value, context) => {
    const issue = value ? webhookUrlIssue(value) : null;
    if (issue) context.addIssue({ code: "custom", message: issue });
  })
  // One spelling of an address: its host in lower case, its spaces and other characters encoded.
  .transform((value) => (webhookUrlIssue(value) ? value : new URL(value).href))
  .refine((value) => value.length <= 2048, "Use an address of up to 2,048 characters.");
const chosenEvents = z
  .array(z.enum(webhookEvents, "Choose events from the list."), { error: "Choose at least one event." })
  .min(1, "Choose at least one event.")
  .max(webhookEvents.length)
  .refine((events) => new Set(events).size === events.length, "Each event may appear once.");

/** `createWebhook`. */
export const createWebhookSubscriptionInput = z.strictObject({ url: webhookUrl, events: chosenEvents });
export type CreateWebhookSubscriptionInput = z.infer<typeof createWebhookSubscriptionInput>;

/** `updateWebhook`: what is left out stays as it is. */
export const updateWebhookSubscriptionInput = z
  .strictObject({ expectedVersion: version, url: webhookUrl.optional(), events: chosenEvents.optional() })
  .refine((input) => input.url !== undefined || input.events !== undefined, "Change the address or the events.");
export type UpdateWebhookSubscriptionInput = z.infer<typeof updateWebhookSubscriptionInput>;

/** `listWebhookDeliveries`. */
export const listWebhookDeliveriesQuery = listDeliveriesQuery.omit({ status: true }).extend({ status: z.enum(webhookDeliveryStatuses).optional() });
export type ListWebhookDeliveriesQuery = z.infer<typeof listWebhookDeliveriesQuery>;
