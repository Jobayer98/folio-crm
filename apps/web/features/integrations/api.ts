import { request, type Schema } from "../tenancy/public";

export type Provider = Schema["IntegrationProvider"];
export type Connection = Schema["IntegrationConnection"];
export type ConnectionDetail = Schema["IntegrationConnectionDetail"];
export type WebhookCreated = Schema["WebhookCreated"];
export type RotatedSecret = Schema["RotatedSecret"];
export type OAuthStart = Schema["OAuthStart"];
export type ApiKey = Schema["ApiKey"];
export type ApiKeyCreated = Schema["ApiKeyCreated"];
export type Delivery = Schema["IntegrationDelivery"];
export type Webhook = Schema["WebhookSubscription"];
export type WebhookList = Schema["WebhookSubscriptionListResponse"];
export type WebhookSecret = Schema["WebhookSubscriptionCreated"];
export type WebhookAttempt = Schema["WebhookDelivery"];

export const integrationsApi = {
  webhooks: (workspaceId: string, signal?: AbortSignal) => request<WebhookList>(`/api/v1/workspaces/${workspaceId}/webhooks`, { signal }),
  createSubscription: (workspaceId: string, body: Schema["CreateWebhookSubscriptionInput"], idempotencyKey: string) =>
    request<Schema["WebhookSubscriptionCreatedResponse"]>(`/api/v1/workspaces/${workspaceId}/webhooks`, { method: "POST", body, idempotencyKey }).then((r) => r.data),
  updateSubscription: (workspaceId: string, webhookId: string, body: Schema["UpdateWebhookSubscriptionInput"]) =>
    request<Schema["WebhookSubscriptionResponse"]>(`/api/v1/workspaces/${workspaceId}/webhooks/${webhookId}`, { method: "PATCH", body }).then((r) => r.data),
  deleteSubscription: (workspaceId: string, webhookId: string) => request<void>(`/api/v1/workspaces/${workspaceId}/webhooks/${webhookId}`, { method: "DELETE" }),
  testSubscription: (workspaceId: string, webhookId: string) =>
    request<Schema["WebhookTestResponse"]>(`/api/v1/workspaces/${workspaceId}/webhooks/${webhookId}/test`, { method: "POST" }).then((r) => r.data),
  resumeSubscription: (workspaceId: string, webhookId: string, body: Schema["WebhookVersionInput"]) =>
    request<Schema["WebhookSubscriptionResponse"]>(`/api/v1/workspaces/${workspaceId}/webhooks/${webhookId}/resume`, { method: "POST", body }).then((r) => r.data),
  attempts: (workspaceId: string, webhookId: string, status: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["WebhookDeliveryListResponse"]>(
      `/api/v1/workspaces/${workspaceId}/webhooks/${webhookId}/deliveries?${new URLSearchParams({ ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) })}`,
      { signal },
    ),
  apiKeys: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["ApiKeyListResponse"]>(`/api/v1/workspaces/${workspaceId}/api-keys?${new URLSearchParams(cursor ? { cursor } : {})}`, { signal }),
  createApiKey: (workspaceId: string, body: Schema["CreateApiKeyInput"], idempotencyKey: string) =>
    request<Schema["ApiKeyCreatedResponse"]>(`/api/v1/workspaces/${workspaceId}/api-keys`, { method: "POST", body, idempotencyKey }).then((r) => r.data),
  revokeApiKey: (workspaceId: string, apiKeyId: string) =>
    request<Schema["ApiKeyResponse"]>(`/api/v1/workspaces/${workspaceId}/api-keys/${apiKeyId}/revoke`, { method: "POST" }).then((r) => r.data),
  providers: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["IntegrationProviderListResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/providers`, { signal }),
  connections: (workspaceId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["IntegrationConnectionListResponse"]>(
      `/api/v1/workspaces/${workspaceId}/integrations/connections?${new URLSearchParams(cursor ? { cursor } : {})}`,
      { signal },
    ),
  connection: (workspaceId: string, connectionId: string, signal?: AbortSignal) =>
    request<Schema["IntegrationConnectionResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}`, { signal }),
  createWebhook: (workspaceId: string, body: Schema["CreateWebhookInput"], idempotencyKey: string) =>
    request<Schema["WebhookCreatedResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/webhook`, {
      method: "POST",
      body,
      idempotencyKey,
    }).then((r) => r.data),
  rename: (workspaceId: string, connectionId: string, body: Schema["UpdateConnectionInput"]) =>
    request<Schema["IntegrationConnectionResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}`, {
      method: "PATCH",
      body,
    }).then((r) => r.data),
  rotate: (workspaceId: string, connectionId: string, body: Schema["RotateSecretInput"]) =>
    request<Schema["RotatedSecretResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}/rotate-secret`, {
      method: "POST",
      body,
    }).then((r) => r.data),
  startOAuth: (workspaceId: string, provider: string) =>
    request<Schema["OAuthStartResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/oauth`, {
      method: "POST",
      body: { provider },
    }).then((r) => r.data),
  reauthorize: (workspaceId: string, connectionId: string, body: Schema["ConnectionVersionInput"]) =>
    request<Schema["OAuthStartResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}/reauthorize`, {
      method: "POST",
      body,
    }).then((r) => r.data),
  disconnect: (workspaceId: string, connectionId: string, body: Schema["ConnectionVersionInput"]) =>
    request<Schema["IntegrationConnectionResponse"]>(`/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}/disconnect`, {
      method: "POST",
      body,
    }).then((r) => r.data),
  deliveries: (workspaceId: string, connectionId: string, status: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["IntegrationDeliveryListResponse"]>(
      `/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}/deliveries?${new URLSearchParams({
        ...(status ? { status } : {}),
        ...(cursor ? { cursor } : {}),
      })}`,
      { signal },
    ),
  replay: (workspaceId: string, connectionId: string, deliveryId: string) =>
    request<Schema["IntegrationDeliveryResponse"]>(
      `/api/v1/workspaces/${workspaceId}/integrations/connections/${connectionId}/deliveries/${deliveryId}/replay`,
      { method: "POST" },
    ).then((r) => r.data),
};
