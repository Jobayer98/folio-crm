import { request, type Schema } from "../tenancy/public";

export type Provider = Schema["IntegrationProvider"];
export type Connection = Schema["IntegrationConnection"];
export type ConnectionDetail = Schema["IntegrationConnectionDetail"];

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
};
