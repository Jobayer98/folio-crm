import { z } from "zod";
import { customFieldsInput, tagIdsInput } from "./customization.js";
import { archiveCompanyQuery, earliestDate, recordFields, tooEarlyMessage } from "./customers.js";

// Browser-safe wire validation for Sales pipelines and stages (BR-SAL-001, BR-SAL-004, BR-SAL-010 to BR-SAL-012,
// BR-SAL-022). The API re-validates with these same schemas and enforces the rules that need the stored pipeline
// (limits, positions, last stage of a category); database constraints back the invariants.

export const stageCategories = ["OPEN", "WON", "LOST"] as const;
export type StageCategory = (typeof stageCategories)[number];

/** BR-SAL-012: active pipelines per workspace and active stages per pipeline. */
export const pipelineLimits = { pipelines: 20, stages: 30 } as const;

/** BR-SAL-004, BR-SAL-010: Won is always 100 and Lost always 0; Open stages are editable (null here). */
export const fixedProbability = (category: StageCategory): number | null =>
  category === "WON" ? 100 : category === "LOST" ? 0 : null;

/** BR-SAL-022: the stages a new pipeline starts with, in board order; fully editable in the form. */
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

const { requiredText, optionalText, version, ownerMembershipId } = recordFields;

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
 * `createPipeline` (BR-SAL-001, BR-SAL-011): a name and the stages in board order, at least one of each category, at
 * most 30, with names unique ignoring case.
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

/** `updatePipeline`: the pipeline's name. */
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
 * sending one is 400 like any unknown field. A Won or Lost probability other than 100 or 0 is refused by the service,
 * which knows the stored category.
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

// Deals (Sales BR-SAL-015 to BR-SAL-017, BR-SAL-021).

const uuid = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, message)
    .transform((value) => value.toLowerCase());

/** The most contacts on one deal (BR-SAL-017). */
export const dealContactLimit = 50;
export const amountMessage = "Enter an amount from 0 to 9999999999999999.99 with at most 2 decimals, such as 1500 or 1500.50.";
/**
 * BR-SAL-015: a decimal string, never a JSON number, so no precision is lost: 0 to 9999999999999999.99 with at most 2
 * decimals and no sign, exponent or leading zeros.
 */
export const amountPattern = /^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$/;
const amount = z.string({ error: amountMessage }).trim().regex(amountPattern, amountMessage);

/** A calendar date, `YYYY-MM-DD` (BR-SAL-015). */
export const isCalendarDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const closeDate = z
  .string({ error: "Enter a date such as 2027-03-31." })
  .refine(isCalendarDate, "Enter a date such as 2027-03-31.")
  // BR-SAL-015. Anything that is not a date has already been reported above.
  .refine((value) => !isCalendarDate(value) || value >= earliestDate, tooEarlyMessage)
  .nullable();

const relationshipLabel = optionalText(100);
const dealContact = z.strictObject({
  contactId: uuid("Choose a contact."),
  isPrimary: z.boolean({ error: "Say whether this is the primary contact." }),
  relationshipLabel: relationshipLabel.optional(),
});
export const primaryContactMessage = "Choose at most one primary contact.";
export const contactLimitMessage = `Add at most ${dealContactLimit} contacts.`;

/** Single-field rules for inline validation in forms. */
export const dealFieldRules = { title: requiredText(200, "a title"), amount, expectedCloseDate: closeDate, relationshipLabel };

/**
 * `createDeal`: a title, an amount and an Open stage of the pipeline; optionally a company, contacts (each once, at
 * most one primary, at most 50), an owner and an expected close date.
 */
export const createDealInput = z
  .strictObject({
    title: requiredText(200, "a title"),
    amount,
    pipelineId: uuid("Choose a pipeline."),
    stageId: uuid("Choose a stage."),
    companyId: uuid("Choose a company.").nullable().optional(),
    contacts: z.array(dealContact).max(dealContactLimit, contactLimitMessage).optional(),
    ownerMembershipId: ownerMembershipId.optional(),
    expectedCloseDate: closeDate.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .superRefine((input, ctx) => {
    const contacts = input.contacts ?? [];
    if (contacts.filter((c) => c.isPrimary).length > 1) ctx.addIssue({ code: "custom", path: ["contacts"], message: primaryContactMessage });
    if (new Set(contacts.map((c) => c.contactId)).size !== contacts.length) {
      ctx.addIssue({ code: "custom", path: ["contacts"], message: "Add each contact once." });
    }
  });
export type CreateDealInput = z.infer<typeof createDealInput>;

/** `updateDeal`: expectedVersion plus at least one change; the owner needs `deals.reassign`. */
export const updateDealInput = z
  .strictObject({
    expectedVersion: version,
    title: requiredText(200, "a title").optional(),
    amount: amount.optional(),
    companyId: uuid("Choose a company.").nullable().optional(),
    expectedCloseDate: closeDate.optional(),
    ownerMembershipId: ownerMembershipId.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field." });
export type UpdateDealInput = z.infer<typeof updateDealInput>;

/** `putDealContact`: add a contact to the deal, or change its primary flag or label. */
export const putDealContactInput = z.strictObject({
  expectedVersion: version,
  isPrimary: z.boolean({ error: "Say whether this is the primary contact." }),
  relationshipLabel: relationshipLabel.optional(),
});
export type PutDealContactInput = z.infer<typeof putDealContactInput>;

/** `archiveDeal`, `removeDealContact` query string; `restoreDeal` body. */
export const dealVersionQuery = archiveCompanyQuery;
export const restoreDealInput = z.strictObject({ expectedVersion: version });

// Moves, closes and reopens (Sales, BR-SAL-016). Whether the target stage is Open, Won or Lost is known only to the
// API, which holds the stage: it requires the loss reason for a Lost target (400 LOST_REASON_REQUIRED) and refuses
// close fields for an Open one.

export const lostReasonMessage = "Enter a reason of up to 500 characters.";
/** Control characters other than a line break, or unpaired surrogates (as for the lead disqualification reason). */
const controlExceptNewline = (value: string) =>
  /\p{Cs}/u.test(value) ||
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
  });
/** BR-SAL-016: free text, 1–500 code points, line breaks kept. */
export const lostReason = z
  .string({ error: lostReasonMessage })
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => value.length > 0 && Array.from(value).length <= 500 && !controlExceptNewline(value), lostReasonMessage);

const neighbour = uuid("Choose a deal.").optional();
const distinctNeighbours = (input: { afterDealId?: string | undefined; beforeDealId?: string | undefined }) =>
  input.afterDealId === undefined || input.afterDealId !== input.beforeDealId;
const neighbourMessage = { message: "A deal can't be both above and below.", path: ["beforeDealId"] };

/**
 * `moveDeal`: the target stage; closingAmount and lostReason apply to a Won or Lost target only; afterDealId (the card
 * above) and beforeDealId (the card below) place the deal in an Open target.
 */
export const moveDealInput = z
  .strictObject({
    expectedVersion: version,
    targetStageId: uuid("Choose a stage."),
    closingAmount: amount.optional(),
    lostReason: lostReason.optional(),
    afterDealId: neighbour,
    beforeDealId: neighbour,
  })
  .refine(distinctNeighbours, neighbourMessage);
export type MoveDealInput = z.infer<typeof moveDealInput>;

/** `reopenDeal`: the Open stage the closed deal returns to. */
export const reopenDealInput = z.strictObject({ expectedVersion: version, targetStageId: uuid("Choose a stage.") });
export type ReopenDealInput = z.infer<typeof reopenDealInput>;

/** `reorderDeal`: the cards above and below the new place within the stage; at least one (BR-SAL-019). */
export const reorderDealInput = z
  .strictObject({ expectedVersion: version, afterDealId: neighbour, beforeDealId: neighbour })
  .refine((input) => input.afterDealId !== undefined || input.beforeDealId !== undefined, {
    message: "Say which card the deal goes above or below.",
  })
  .refine(distinctNeighbours, neighbourMessage);
export type ReorderDealInput = z.infer<typeof reorderDealInput>;

/** Cards per board column page (50 by default, at most 100). */
export const boardPage = { default: 50, max: 100 } as const;

/** `getBoard` query string: one column (stageId or state) with cursor, or every column. */
export const boardQuery = z
  .strictObject({
    stageId: uuid("Choose a stage.").optional(),
    state: z.enum(["won", "lost"]).optional(),
    cursor: recordFields.cursor,
    limit: recordFields.limit,
    owner: recordFields.owner,
  })
  .refine((query) => query.stageId === undefined || query.state === undefined, { message: "Use either stageId or state.", path: ["state"] })
  .refine((query) => query.cursor === undefined || query.stageId !== undefined || query.state !== undefined, {
    message: "A cursor continues one column: give its stageId or state.",
    path: ["cursor"],
  });
export type BoardQuery = z.infer<typeof boardQuery>;

/** Single-field rules for the close dialog. */
export const closeFieldRules = { closingAmount: amount, lostReason };

export const dealSorts = ["createdAt", "updatedAt", "title", "amount"] as const;
export type DealSort = (typeof dealSorts)[number];
export const dealStates = ["open", "won", "lost"] as const;

const queryId = (message: string) => uuid(message).optional();
/** `listDeals` query string; `page` and `cursor` are exclusive, as for every list. */
export const listDealsQuery = z
  .strictObject({
    cursor: recordFields.cursor,
    limit: recordFields.limit,
    page: recordFields.page,
    sort: z.enum(dealSorts).optional(),
    direction: recordFields.direction,
    pipelineId: queryId("Choose a pipeline."),
    stageId: queryId("Choose a stage."),
    state: z.enum(dealStates).optional(),
    owner: recordFields.owner,
    companyId: queryId("Choose a company."),
    contactId: queryId("Choose a contact."),
    q: recordFields.q,
    archived: z.enum(["false", "true", "all"]).optional(),
  })
  .refine((query) => query.page === undefined || query.cursor === undefined, {
    message: "Use either page or cursor, not both.",
    path: ["page"],
  });
export type ListDealsQuery = z.infer<typeof listDealsQuery>;

/** `getDealHistory` query string. */
export const dealHistoryQuery = z.strictObject({
  cursor: z.string().regex(/^[1-9][0-9]{0,9}$/, "Start again from the first page.").transform(Number).optional(),
  limit: recordFields.limit,
});
