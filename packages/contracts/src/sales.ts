import { z } from "zod";
import { archiveCompanyQuery, recordFields } from "./customers.js";

// Browser-safe wire validation for Sales pipelines and stages (Sales specification BR-SAL-001, BR-SAL-004,
// BR-SAL-010 to BR-SAL-012, BR-SAL-022; D64). The API re-validates with these same schemas and enforces the rules that
// need the stored pipeline (limits, positions, last stage of a category); database constraints back the invariants.

export const stageCategories = ["OPEN", "WON", "LOST"] as const;
export type StageCategory = (typeof stageCategories)[number];

/** BR-SAL-012 (D34): active pipelines per workspace and active stages per pipeline. */
export const pipelineLimits = { pipelines: 20, stages: 30 } as const;

/** BR-SAL-004, BR-SAL-010 (D64): Won is always 100 and Lost always 0; Open stages are editable (null here). */
export const fixedProbability = (category: StageCategory): number | null =>
  category === "WON" ? 100 : category === "LOST" ? 0 : null;

/** BR-SAL-022 (D34): the stages a new pipeline starts with, in board order; fully editable in the form. */
export const stageTemplate: ReadonlyArray<{ name: string; category: StageCategory; probability: number }> = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Qualified", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Negotiation", category: "OPEN", probability: 75 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

export const categoryMessage = "Add at least one Open, one Won and one Lost stage.";
export const fixedProbabilityMessage = (category: "WON" | "LOST") =>
  category === "WON" ? "Won stages always have a probability of 100%." : "Lost stages always have a probability of 0%.";
export const duplicateStageMessage = "Give each stage a different name.";

const { requiredText, version } = recordFields;

/** BR-SAL-011: 1–100 code points, trimmed, single line. */
const name = (label: string) => requiredText(100, label);
const category = z.enum(stageCategories, { error: "Choose Open, Won or Lost." });
/** BR-SAL-010: a whole number from 0 to 100. */
const probability = z
  .number({ error: "Enter a whole number from 0 to 100." })
  .int("Enter a whole number from 0 to 100.")
  .min(0, "Enter a whole number from 0 to 100.")
  .max(100, "Enter a whole number from 0 to 100.");
/** 1-based place among the pipeline's active stages; the service checks the upper bound against the stored stages. */
const position = z
  .number({ error: "Choose a position." })
  .int("Choose a position.")
  .min(1, "Choose a position.")
  .max(pipelineLimits.stages, "Choose a position.");

/** Single-field rules for inline validation in forms (the object schemas below use the same definitions). */
export const salesFieldRules = { pipelineName: name("a pipeline name"), stageName: name("a stage name"), probability };

const stageShape = z
  .strictObject({ name: name("a stage name"), category, probability })
  .superRefine((stage, ctx) => {
    const fixed = fixedProbability(stage.category);
    if (fixed !== null && stage.probability !== fixed) {
      ctx.addIssue({ code: "custom", path: ["probability"], message: fixedProbabilityMessage(stage.category as "WON" | "LOST") });
    }
  });

/**
 * `createPipeline` (REQ-SAL-001, BR-SAL-001, BR-SAL-011): a name and the stages in board order, at least one of each
 * category, at most 30, with names unique ignoring case.
 */
export const createPipelineInput = z
  .strictObject({
    name: name("a pipeline name"),
    stages: z
      .array(stageShape, { error: categoryMessage })
      .min(3, categoryMessage)
      .max(pipelineLimits.stages, `Use at most ${pipelineLimits.stages} stages.`),
  })
  .superRefine((input, ctx) => {
    const present = new Set(input.stages.map((stage) => stage.category));
    if (!stageCategories.every((c) => present.has(c))) ctx.addIssue({ code: "custom", path: ["stages"], message: categoryMessage });
    const seen = new Set<string>();
    input.stages.forEach((stage, index) => {
      const key = stage.name.toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["stages", index, "name"], message: duplicateStageMessage });
      seen.add(key);
    });
  });
export type CreatePipelineInput = z.infer<typeof createPipelineInput>;

/** `updatePipeline`: the pipeline's name (REQ-SAL-002). */
export const updatePipelineInput = z.strictObject({ expectedVersion: version, name: name("a pipeline name") });
export type UpdatePipelineInput = z.infer<typeof updatePipelineInput>;

/** `restorePipeline`, `restoreStage`: the pipeline version the caller loaded. */
export const restorePipelineInput = z.strictObject({ expectedVersion: version });
export const restoreStageInput = restorePipelineInput;

/** `archivePipeline`, `archiveStage` query string. */
export const archivePipelineQuery = archiveCompanyQuery;
export const archiveStageQuery = archiveCompanyQuery;

/**
 * `createStage`: a stage added to the pipeline at `position` (1-based among active stages; omitted means last). The
 * pipeline's version guards every stage change, because stage edits change the pipeline as a whole (BR-SAL-001).
 */
export const createStageInput = z
  .strictObject({ expectedVersion: version, name: name("a stage name"), category, probability, position: position.optional() })
  .superRefine((stage, ctx) => {
    const fixed = fixedProbability(stage.category);
    if (fixed !== null && stage.probability !== fixed) {
      ctx.addIssue({ code: "custom", path: ["probability"], message: fixedProbabilityMessage(stage.category as "WON" | "LOST") });
    }
  });
export type CreateStageInput = z.infer<typeof createStageInput>;

/**
 * `updateStage`: rename, re-weight or move a stage. There is no `category`: a category never changes (BR-SAL-010), so
 * sending one is 400 like any unknown field (AC-SAL-004). A Won or Lost probability other than 100 or 0 is refused by
 * the service, which knows the stored category (AC-SAL-045).
 */
export const updateStageInput = z
  .strictObject({ expectedVersion: version, name: name("a stage name").optional(), probability: probability.optional(), position: position.optional() })
  .refine((input) => input.name !== undefined || input.probability !== undefined || input.position !== undefined, {
    message: "Change the name, probability or position.",
  });
export type UpdateStageInput = z.infer<typeof updateStageInput>;

/** `listPipelines`: archived pipelines and stages are left out unless asked for. */
export const listPipelinesQuery = z.strictObject({
  includeArchived: z
    .enum(["true", "false"], { error: "Use true or false." })
    .optional()
    .transform((value) => value === "true"),
});
