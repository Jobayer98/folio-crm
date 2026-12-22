import { z } from "zod";

/** BR-CFG-001: an option key. Lead sources and lifecycle stages on records hold one. */
export const optionKey = z.string().regex(/^[A-Z0-9_]{1,40}$/, "Use 1 to 40 capital letters, digits or _.");
export const optionSetPurposes = ["LEAD_SOURCE", "LIFECYCLE_STAGE"] as const;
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
