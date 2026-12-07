import { request, type Schema } from "../tenancy/public";

export type Pipeline = Schema["Pipeline"];
export type Stage = Schema["Stage"];
export type StageCategory = Stage["category"];
export type CreatePipelineBody = Schema["CreatePipelineInput"];
export type CreateStageBody = Omit<Schema["CreateStageInput"], "expectedVersion">;
export type UpdateStageBody = Omit<Schema["UpdateStageInput"], "expectedVersion">;

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/pipelines`;
const one = (workspaceId: string, pipelineId: string) => `${base(workspaceId)}/${pipelineId}`;
const stage = (workspaceId: string, pipelineId: string, stageId: string) => `${one(workspaceId, pipelineId)}/stages/${stageId}`;

/**
 * Pipelines and stages (Sales §G) through the shared workspace transport: CSRF, session restore, standard errors.
 * Every stage command sends the pipeline's version, which guards the pipeline and all its stages.
 */
export const pipelinesApi = {
  list: (workspaceId: string, includeArchived: boolean, signal?: AbortSignal) =>
    request<Schema["PipelineListResponse"]>(`${base(workspaceId)}${includeArchived ? "?includeArchived=true" : ""}`, { signal }).then(
      (r) => r.data,
    ),
  create: (workspaceId: string, body: CreatePipelineBody) =>
    request<Schema["PipelineResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  rename: (workspaceId: string, pipeline: Pipeline, name: string) =>
    request<Schema["PipelineResponse"]>(one(workspaceId, pipeline.id), {
      method: "PATCH",
      body: { expectedVersion: pipeline.version, name },
    }).then((r) => r.data),
  archive: (workspaceId: string, pipeline: Pipeline) =>
    request<void>(`${one(workspaceId, pipeline.id)}?expectedVersion=${pipeline.version}`, { method: "DELETE" }),
  restore: (workspaceId: string, pipeline: Pipeline) =>
    request<Schema["PipelineResponse"]>(`${one(workspaceId, pipeline.id)}/restore`, {
      method: "POST",
      body: { expectedVersion: pipeline.version },
    }).then((r) => r.data),
  createStage: (workspaceId: string, pipeline: Pipeline, body: CreateStageBody) =>
    request<Schema["PipelineResponse"]>(`${one(workspaceId, pipeline.id)}/stages`, {
      method: "POST",
      body: { expectedVersion: pipeline.version, ...body },
    }).then((r) => r.data),
  updateStage: (workspaceId: string, pipeline: Pipeline, stageId: string, body: UpdateStageBody) =>
    request<Schema["PipelineResponse"]>(stage(workspaceId, pipeline.id, stageId), {
      method: "PATCH",
      body: { expectedVersion: pipeline.version, ...body },
    }).then((r) => r.data),
  archiveStage: (workspaceId: string, pipeline: Pipeline, stageId: string) =>
    request<void>(`${stage(workspaceId, pipeline.id, stageId)}?expectedVersion=${pipeline.version}`, { method: "DELETE" }),
  restoreStage: (workspaceId: string, pipeline: Pipeline, stageId: string) =>
    request<Schema["PipelineResponse"]>(`${stage(workspaceId, pipeline.id, stageId)}/restore`, {
      method: "POST",
      body: { expectedVersion: pipeline.version },
    }).then((r) => r.data),
};
