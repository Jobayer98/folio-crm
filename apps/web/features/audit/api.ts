import { request, type Schema } from "../tenancy/public";

export type AuditEntry = Schema["AuditLogEntry"];
/** What the list shows; an empty value means no limit. Days are the workspace's, both included. */
export interface AuditFilter {
  entityType: string;
  entityId: string;
  actorMembershipId: string;
  from: string;
  to: string;
}

export const auditApi = {
  list: (workspaceId: string, filter: AuditFilter, cursor: string | null, signal?: AbortSignal) => {
    const params = Object.entries({ ...filter, cursor: cursor ?? "" }).filter(([, value]) => value);
    return request<Schema["AuditListResponse"]>(`/api/v1/workspaces/${workspaceId}/audit?${new URLSearchParams(params)}`, { signal });
  },
};
