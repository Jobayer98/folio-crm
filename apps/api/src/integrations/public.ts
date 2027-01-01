// Integrations' public interface. Other contexts import only from here; provider types never appear (BR-INT-012).
export { IntegrationProviders } from "./registry.js";
// Consumers (Acquisition, later Conversations) register for a capability, read a delivery's notices and record their
// outcome through `Deliveries`, on the event `integrations.delivery-received` v1.
export { Deliveries, deliveryReceived, type NormalizedNotice } from "./deliveries.js";
// Consumers act as the connection's principal and call providers with a fresh access token, outside any transaction.
export { ConnectionPrincipals } from "./principals.js";
export { AccessTokens } from "./tokens.js";
// Provider modules register a descriptor with its adapter; the port types are provider-neutral.
export { GrantRefused, ProviderThrottled, ProviderUnavailable, judgeCredentials, type ExternalAccount, type GrantedCredentials, type ProviderAdapter, type ReceivedHeaders } from "./ports.js";
export type { ProviderDescriptor } from "./registry.js";
// Consumers record provider-call outcomes for health, and backfill or reconcile runs.
export { ConnectionHealth } from "./health.js";
export { SyncRuns, latestSyncRuns, type SyncRunEnd, type SyncRunKind, type SyncRunRequester } from "./sync-runs.js";
// Acquisition checks the connection a capture source belongs to.
export { connectionStates, connectionSummary, type ConnectionState } from "./connections.js";
export { connectionAttentionEvent, webhookPausedEvent, type ConnectionAttentionPayloadV1, type WebhookPausedPayloadV1 } from "./events.js";
// Conversations keeps its mailbox accounts in step with connections, and Calendar its linked calendars; both start and
// end members' own connections.
export { ConnectionListeners, type ConnectedConnection, type ConnectionListener } from "./listeners.js";
export { Disconnections } from "./disconnect.js";
export { OAuthConnections, type ConnectionScope } from "./oauth.js";
// The public API authenticates its callers with keys and acts as the key's principal.
export { API_KEY_RESOLVER, ApiKeys } from "./api-keys.js";
// The platform's console counts what a business has, never what it is.
export { activeKeyCount } from "./api-keys.js";
// The module that has an event and its record's public shape registers it for outbound webhooks.
export { WebhookSources, type WebhookSource } from "./webhook-sources.js";
