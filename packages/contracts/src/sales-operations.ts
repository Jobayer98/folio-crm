import { z } from "zod";

// Browser-safe wire validation for Sales operations (BR-SOP-001). The API re-validates with these same schemas;
// database constraints back the durable invariants.

const CONTROL = /[\p{Cc}\p{Cs}]/u;
const codePoints = (value: string) => Array.from(value).length;

const line = (max: number, label: string) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .refine((value) => codePoints(value) <= max && !CONTROL.test(value), `Use up to ${max} characters without control characters.`);

const skuMessage = "Use 1 to 40 letters, digits, dots, dashes or underscores, without spaces.";
const sku = z
  .string({ error: "Enter a SKU." })
  .trim()
  .min(1, "Enter a SKU.")
  .regex(/^[A-Za-z0-9._-]{1,40}$/, skuMessage);

export const productDescriptionLimit = 2000;
const description = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => codePoints(value) <= productDescriptionLimit && !CONTROL.test(value.replaceAll("\n", "")), "Use up to 2,000 characters.")
  .transform((value) => (value === "" ? null : value))
  .nullable();

export const unitPriceMessage = "Enter a price from 0 to 9999999999999.99 with at most 2 decimals, such as 85 or 6.40.";
/** A decimal string, never a JSON number, so no precision is lost: below 10^13 with at most 2 decimals. */
export const unitPricePattern = /^(0|[1-9][0-9]{0,12})(\.[0-9]{1,2})?$/;
const unitPrice = z.string({ error: unitPriceMessage }).trim().min(1, "Enter a price.").regex(unitPricePattern, unitPriceMessage);

const active = z.boolean({ error: "Say whether new quotes offer it." });
const version = z.number().int().min(1).max(2147483647);

/** Single-field rules for inline validation in forms (the object schemas below use the same definitions). */
export const productFieldRules = { sku, name: line(200, "a name"), description, unit: line(20, "a unit, such as hour or box"), unitPrice };

/** `createProduct` (BR-SOP-001): a SKU, a name, a unit and a price. */
export const createProductInput = z.strictObject({
  sku: productFieldRules.sku,
  name: productFieldRules.name,
  description: description.optional(),
  unit: productFieldRules.unit,
  unitPrice,
  active: active.optional(),
});
export type CreateProductInput = z.infer<typeof createProductInput>;

/** `updateProduct`: expectedVersion plus at least one change. */
export const updateProductInput = z
  .strictObject({
    expectedVersion: version,
    sku: productFieldRules.sku.optional(),
    name: productFieldRules.name.optional(),
    description: description.optional(),
    unit: productFieldRules.unit.optional(),
    unitPrice: unitPrice.optional(),
    active: active.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field.", path: ["body"] });
export type UpdateProductInput = z.infer<typeof updateProductInput>;

export const restoreProductInput = z.strictObject({ expectedVersion: version });

/** `archiveProduct` query string. */
export const archiveProductQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Use the version you loaded.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Use the version you loaded."),
});

export const productSorts = ["name", "sku", "unitPrice"] as const;
export type ProductSort = (typeof productSorts)[number];
export const productStatuses = ["active", "archived", "all"] as const;
export type ProductStatus = (typeof productStatuses)[number];

/** `listProducts` query string; values arrive as strings. */
export const listProductsQuery = z
  .strictObject({
    cursor: z.string().min(1).max(512).optional(),
    limit: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
      .transform(Number)
      .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
      .optional(),
    sort: z.enum(productSorts).optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    status: z.enum(productStatuses).optional(),
    active: z.enum(["true", "false"]).optional(),
    q: z.string().min(1).max(100).optional(),
    page: z
      .string()
      .regex(/^[1-9][0-9]{0,4}$/, "Use a page number from 1 to 10,000.")
      .transform(Number)
      .refine((value) => value <= 10000, "Use a page number from 1 to 10,000.")
      .optional(),
  })
  .refine((query) => query.page === undefined || query.cursor === undefined, { message: "Use either page or cursor, not both.", path: ["page"] });
export type ListProductsQuery = z.infer<typeof listProductsQuery>;
