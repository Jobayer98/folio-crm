import { request, type Schema } from "../tenancy/public";

export type Provider = Schema["IntegrationProvider"];
export type Connection = Schema["IntegrationConnection"];
export type ConnectionDetail = Schema["IntegrationConnectionDetail"];
export type WebhookCreated = Schema["WebhookCreated"];
export type RotatedSecret = Schema["RotatedSecret"];
export type OAuthStart = Schema["OAuthStart"];
export type Delivery = Schema["IntegrationDelivery"];

export const integrationsApi = {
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
