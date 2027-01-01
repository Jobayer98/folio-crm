import { request, type Schema } from "../tenancy/public";

export type Segment = Schema["Segment"];
export type SegmentEntity = Segment["entity"];
export type SegmentCondition = Schema["CreateSegmentInput"]["filter"];
export type CreateSegmentBody = Schema["CreateSegmentInput"];
export type SegmentChanges = Omit<Schema["UpdateSegmentInput"], "expectedVersion">;

const at = (workspaceId: string, path = "") => `/api/v1/workspaces/${workspaceId}/segments${path}`;

/** Segments of contacts and leads, through the shared workspace transport. */
export const segmentsApi = {
  list: (workspaceId: string, signal?: AbortSignal) => request<Schema["SegmentListResponse"]>(at(workspaceId), { signal }).then((r) => r.data),
  /** How many people each segment holds now, as far as the member can see. */
  counts: (workspaceId: string, signal?: AbortSignal) => request<Schema["SegmentCountListResponse"]>(at(workspaceId, "/counts"), { signal }).then((r) => r.data),
  /** How many people meet a condition that need not be saved. */
  count: (workspaceId: string, entity: SegmentEntity, filter: SegmentCondition, signal?: AbortSignal) =>
    request<Schema["SegmentCountResponse"]>(at(workspaceId, "/count"), { method: "POST", body: { entity, filter }, signal }).then((r) => r.data.count),
  create: (workspaceId: string, body: CreateSegmentBody) => request<Schema["SegmentResponse"]>(at(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, { id, version }: Pick<Segment, "id" | "version">, changes: SegmentChanges) =>
    request<Schema["SegmentResponse"]>(at(workspaceId, `/${id}`), { method: "PATCH", body: { expectedVersion: version, ...changes } }).then((r) => r.data),
  delete: (workspaceId: string, { id, version }: Pick<Segment, "id" | "version">) => request<void>(at(workspaceId, `/${id}?expectedVersion=${version}`), { method: "DELETE" }),
};
