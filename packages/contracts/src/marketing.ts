import { z } from "zod";

// Segments of contacts and leads (BR-MKT-001). Both the API and the web app use these.

export const segmentEntities = ["CONTACT", "LEAD"] as const;
export type SegmentEntity = (typeof segmentEntities)[number];

/** `segments`: the most a workspace keeps. */
export const segmentLimits = { segments: 100, nameLength: 80 } as const;

export const segmentName = z
  .string("Enter a name.")
  .trim()
  .min(1, "Enter a name.")
  .refine((value) => Array.from(value).length <= segmentLimits.nameLength, `Use up to ${segmentLimits.nameLength} characters.`)
  // The database counts the line and paragraph separators (Zl, Zp) among the control characters.
  .refine((value) => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value), "Remove control characters.");

const entity = z.enum(segmentEntities, "Choose contacts or leads.");
/** A filter tree; the server checks it against the fields of the kind of record. */
const filter = z.record(z.string(), z.unknown(), "Add at least one condition.");
const version = z.number().int().min(1).max(2147483647);

export const createSegmentInput = z.strictObject({ name: segmentName, entity, filter });
export type CreateSegmentInput = z.infer<typeof createSegmentInput>;

/** What kind of record a segment holds never changes: its condition would mean nothing for the other one. */
export const updateSegmentInput = z
  .strictObject({ expectedVersion: version, name: segmentName.optional(), filter: filter.optional() })
  .refine((input) => input.name !== undefined || input.filter !== undefined, { message: "Change something about the segment.", path: ["body"] });
export type UpdateSegmentInput = z.infer<typeof updateSegmentInput>;

export const countSegmentInput = z.strictObject({ entity, filter });
export type CountSegmentInput = z.infer<typeof countSegmentInput>;

export const deleteSegmentQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Use the version you loaded.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Use the version you loaded."),
});
