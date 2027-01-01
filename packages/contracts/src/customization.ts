import { z } from "zod";

/** BR-CFG-001: an option key. Lead sources and lifecycle stages on records hold one. */
export const optionKey = z.string().regex(/^[A-Z0-9_]{1,40}$/, "Use 1 to 40 capital letters, digits or _.");
export const optionSetPurposes = ["LEAD_SOURCE", "LIFECYCLE_STAGE", "TICKET_CATEGORY"] as const;
export type OptionSetPurpose = (typeof optionSetPurposes)[number];
/** BR-CFG-001: at most 100 options per set. */
export const optionLimit = 100;

const version = z.number().int().min(1).max(2147483647);
/** Trimmed text of 1–60 characters without control characters. */
export const optionLabel = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, "Enter a label.")
      .max(60, "Use up to 60 characters.")
      .refine((value) => !/\p{Cc}/u.test(value), "Remove control characters."),
  );

/** A suggested key for a new label: capitals, digits and _, at most 40 (the member may change it before saving). */
export function keyFromLabel(label: string) {
  return label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

export const listOptionSetsQuery = z.strictObject({
  purpose: z.enum(optionSetPurposes).optional(),
  includeArchived: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
});
export type ListOptionSetsQuery = z.infer<typeof listOptionSetsQuery>;
export const addOptionInput = z.strictObject({ key: optionKey, label: optionLabel });
export type AddOptionInput = z.infer<typeof addOptionInput>;
export const updateOptionInput = z.strictObject({ expectedVersion: version, label: optionLabel });
export type UpdateOptionInput = z.infer<typeof updateOptionInput>;
export const reorderOptionsInput = z.strictObject({
  keys: z
    .array(optionKey)
    .min(1, "List every active option once.")
    .max(optionLimit)
    .refine((keys) => new Set(keys).size === keys.length, "List every active option once."),
});
export type ReorderOptionsInput = z.infer<typeof reorderOptionsInput>;
export const optionVersionInput = z.strictObject({ expectedVersion: version });

export const customFieldEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL"] as const;
export type CustomFieldEntity = (typeof customFieldEntities)[number];
export const customFieldTypes = ["TEXT", "LONG_TEXT", "NUMBER", "MONEY", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT", "URL", "EMAIL", "PHONE"] as const;
export type CustomFieldType = (typeof customFieldTypes)[number];
/** BR-CFG-003: at most 100 fields per entity, archived ones included. */
export const customFieldLimit = 100;
const optionTypes: readonly CustomFieldType[] = ["SELECT", "MULTI_SELECT"];
export const hasOptions = (type: CustomFieldType) => optionTypes.includes(type);

/**
 * BR-CFG-003: the built-in fields' labels, which a custom field's label may not repeat (compared case-insensitively),
 * so forms, filters and exports never show two fields with one name.
 */
export const builtInFieldLabels: Record<CustomFieldEntity, readonly string[]> = {
  LEAD: ["First name", "Last name", "Company name", "Email", "Phone", "Source", "Status", "Owner", "Created", "Last updated"],
  CONTACT: ["First name", "Last name", "Email", "Phone", "Job title", "Company", "Lifecycle stage", "Owner", "Created", "Last updated"],
  COMPANY: ["Name", "Domain", "Website", "Industry", "Phone", "Address", "Lifecycle stage", "Owner", "Created", "Last updated"],
  DEAL: ["Title", "Amount", "Pipeline", "Stage", "Expected close date", "Company", "Contacts", "Owner", "Closing amount", "Loss reason", "State", "Created", "Last updated", "Closed"],
};

/** BR-CFG-003: a field key, fixed once saved. */
export const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Start with a small letter; use up to 40 small letters, digits or _.");

/** A suggested key for a new field label: small letters, digits and _, starting with a letter, at most 40. */
export function fieldKeyFromLabel(label: string) {
  const key = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/g, "");
  return key;
}

/** Help text: trimmed, at most 200 characters; empty means none. */
const helpText = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().max(200, "Use up to 200 characters.").refine((value) => !/\p{Cc}/u.test(value), "Remove control characters."))
  .transform((value) => (value === "" ? null : value));

export const listCustomFieldsQuery = z.strictObject({
  entity: z.enum(customFieldEntities),
  includeArchived: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
});
export type ListCustomFieldsQuery = z.infer<typeof listCustomFieldsQuery>;

export const createCustomFieldInput = z
  .strictObject({
    entity: z.enum(customFieldEntities),
    key: fieldKey,
    label: optionLabel,
    type: z.enum(customFieldTypes),
    helpText: helpText.nullable().optional(),
    required: z.boolean(),
    numberScale: z.number().int().min(0, "Use 0 to 6 decimals.").max(6, "Use 0 to 6 decimals.").optional(),
    options: z.array(addOptionInput).min(1, "Add at least one option.").max(optionLimit, `Use at most ${optionLimit} options.`).optional(),
  })
  .superRefine((input, context) => {
    if (input.type === "NUMBER" && input.numberScale === undefined) {
      context.addIssue({ code: "custom", path: ["numberScale"], message: "Choose how many decimals." });
    }
    if (input.type !== "NUMBER" && input.numberScale !== undefined) {
      context.addIssue({ code: "custom", path: ["numberScale"], message: "Only number fields have decimals." });
    }
    if (hasOptions(input.type) && input.options === undefined) {
      context.addIssue({ code: "custom", path: ["options"], message: "Add at least one option." });
    }
    if (!hasOptions(input.type) && input.options !== undefined) {
      context.addIssue({ code: "custom", path: ["options"], message: "Only pick list fields have options." });
    }
    const options = input.options ?? [];
    if (new Set(options.map((option) => option.key)).size !== options.length) {
      context.addIssue({ code: "custom", path: ["options"], message: "Give each option its own key." });
    }
    if (new Set(options.map((option) => option.label.toLowerCase())).size !== options.length) {
      context.addIssue({ code: "custom", path: ["options"], message: "Give each option its own label." });
    }
    if (builtInFieldLabels[input.entity].some((label) => label.toLowerCase() === input.label.toLowerCase())) {
      context.addIssue({ code: "custom", path: ["label"], message: "A built-in field already has this label." });
    }
  });
export type CreateCustomFieldInput = z.infer<typeof createCustomFieldInput>;

/** Properties a saved field never changes (BR-CFG-004); sending one is 400 `FIELD_IMMUTABLE`. */
export const immutableFieldProperties = ["entity", "key", "type", "numberScale", "options"] as const;
export const updateCustomFieldInput = z
  .strictObject({ expectedVersion: version, label: optionLabel.optional(), helpText: helpText.nullable().optional(), required: z.boolean().optional() })
  .refine((input) => input.label !== undefined || input.helpText !== undefined || input.required !== undefined, {
    message: "Change at least one detail.",
    path: ["body"],
  });
export type UpdateCustomFieldInput = z.infer<typeof updateCustomFieldInput>;
export const reorderCustomFieldsInput = z.strictObject({
  entity: z.enum(customFieldEntities),
  fieldIds: z
    .array(z.string().uuid())
    .min(1, "List every active field once.")
    .max(customFieldLimit)
    .refine((ids) => new Set(ids).size === ids.length, "List every active field once."),
});
export type ReorderCustomFieldsInput = z.infer<typeof reorderCustomFieldsInput>;

/**
 * `customFields` on the owners' create and update operations: values keyed by field key, `null` to clear. The shape
 * is checked here; each value is checked against its field by Customization (BR-CFG-007).
 */
export const customFieldsInput = z
  .record(z.string().max(40, "Use a field key."), z.unknown())
  .refine((values) => Object.keys(values).length <= customFieldLimit, `Send at most ${customFieldLimit} values.`);

/** BR-CFG-009: the tag colours, each a design-system tag token. */
export const tagColors = ["GRAY", "BLUE", "TEAL", "GREEN", "AMBER", "RED", "PURPLE", "PINK"] as const;
export type TagColor = (typeof tagColors)[number];
/** Tags on one record (BR-CFG-009). */
export const tagsPerRecord = 20;
/** Active and archived tags of one workspace. The owner has not set this limit yet; 500 is the proposal. */
export const tagsPerWorkspace = 500;

/** Trimmed text of 1–40 characters without control characters. */
export const tagName = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, "Enter a name.")
      .max(40, "Use up to 40 characters.")
      .refine((value) => !/\p{Cc}/u.test(value), "Remove control characters."),
  );
export const listTagsQuery = z.strictObject({
  includeArchived: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  q: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().min(1, "Enter 1 to 40 characters.").max(40, "Enter 1 to 40 characters."))
    .optional(),
});
export type ListTagsQuery = z.infer<typeof listTagsQuery>;
export const createTagInput = z.strictObject({ name: tagName, color: z.enum(tagColors, "Choose a colour from the list.") });
export type CreateTagInput = z.infer<typeof createTagInput>;
export const updateTagInput = z
  .strictObject({ expectedVersion: version, name: tagName.optional(), color: z.enum(tagColors, "Choose a colour from the list.").optional() })
  .refine((input) => input.name !== undefined || input.color !== undefined, { message: "Change the name or the colour.", path: ["body"] });
export type UpdateTagInput = z.infer<typeof updateTagInput>;
export const tagVersionInput = z.strictObject({ expectedVersion: version });

/**
 * `tagIds` on the owners' create and update operations: the record's whole set of tags, each once, at most 20. Which
 * IDs are acceptable is Customization's check (BR-CFG-009).
 */
export const tagIdsInput = z
  .array(z.string().uuid("Choose tags from the list."))
  .max(tagsPerRecord, `Use at most ${tagsPerRecord} tags.`)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, "Choose each tag once.");

/** BR-CFG-010: who may use a saved view. */
export const viewVisibilities = ["PRIVATE", "TEAM", "WORKSPACE"] as const;
export type ViewVisibility = (typeof viewVisibilities)[number];
/** Views one member has created, across entities (BR-CFG-010). */
export const viewsPerMember = 50;
/** Columns one view may show (BR-CFG-010). */
export const viewColumns = 20;

export const viewName = z
  .string()
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, "Enter a name.")
      .max(60, "Use up to 60 characters.")
      .refine((value) => !/\p{Cc}/u.test(value), "Remove control characters."),
  );
/** The field keys a view shows as columns, each once. Which keys exist is the entity's to say. */
export const viewColumnsInput = z
  .array(z.string().min(1).max(100))
  .max(viewColumns, `Show at most ${viewColumns} columns.`)
  .refine((keys) => new Set(keys).size === keys.length, "Show each column once.");
export const viewSortInput = z.strictObject({ field: z.string().min(1).max(100), direction: z.enum(["asc", "desc"], "Use asc or desc.") }).nullable();
const visibility = z.enum(viewVisibilities, "Choose who can use the view.");
const teamId = z.string().uuid("Choose one of your teams.");

export const listSavedViewsQuery = z.strictObject({ entity: z.enum(customFieldEntities, "Choose leads, contacts, companies or deals.") });
export type ListSavedViewsQuery = z.infer<typeof listSavedViewsQuery>;

/** The filter is a Platform filter tree, checked against the entity's fields by the server. */
export const createSavedViewInput = z
  .strictObject({
    entity: z.enum(customFieldEntities, "Choose leads, contacts, companies or deals."),
    name: viewName,
    filter: z.unknown().optional(),
    columns: viewColumnsInput.optional(),
    sort: viewSortInput.optional(),
    visibility,
    teamId: teamId.optional(),
  })
  .refine((input) => (input.visibility === "TEAM") === (input.teamId !== undefined), {
    message: "Choose a team for a team view, and only then.",
    path: ["teamId"],
  });
export type CreateSavedViewInput = z.infer<typeof createSavedViewInput>;

export const updateSavedViewInput = z
  .strictObject({
    expectedVersion: version,
    name: viewName.optional(),
    filter: z.unknown().optional(),
    columns: viewColumnsInput.optional(),
    sort: viewSortInput.optional(),
    visibility: visibility.optional(),
    teamId: teamId.nullable().optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change something about the view.", path: ["body"] });
export type UpdateSavedViewInput = z.infer<typeof updateSavedViewInput>;

export const setDefaultViewInput = z.strictObject({ savedViewId: z.string().uuid("Choose a view from the list.").nullable() });
export type SetDefaultViewInput = z.infer<typeof setDefaultViewInput>;
export const deleteSavedViewQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Use the version you loaded.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Use the version you loaded."),
});
