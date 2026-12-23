import { z } from "zod";

// Browser-safe wire validation for Sales operations (BR-SOP-001 to BR-SOP-011). The API re-validates with these same schemas;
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

// Quotes (BR-SOP-002 to BR-SOP-006, BR-SOP-009). Rules that need the stored quote, the deal or the calendar of the
// workspace are the service's.

export const quoteStatuses = ["DRAFT", "SENT", "ACCEPTED", "DECLINED", "EXPIRED", "SUPERSEDED"] as const;
export type QuoteStatus = (typeof quoteStatuses)[number];
export const quoteLineLimit = 200;
export const quoteNoteLimit = 500;

const id = (message: string) => z.uuid({ error: message }).transform((value) => value.toLowerCase());

const quoteNote = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => codePoints(value) <= quoteNoteLimit && !CONTROL.test(value.replaceAll("\n", "")), `Use up to ${quoteNoteLimit} characters.`)
  .transform((value) => (value === "" ? null : value))
  .nullable();

const isDay = (value: string) => {
  const at = new Date(`${value}T00:00:00Z`);
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
};
const dayMessage = "Enter a date as YYYY-MM-DD.";
const validUntil = z
  .string({ error: dayMessage })
  .trim()
  .min(1, "Choose the last day this quote holds.")
  .refine(isDay, dayMessage)
  .refine((value) => !isDay(value) || value <= "2100-12-31", "Choose a date up to 31 December 2100.");

export const quantityMessage = "Enter a quantity above 0 and up to 999999999.999 with at most 3 decimals, such as 40 or 1.5.";
/** Decimal strings, never JSON numbers, so no precision is lost. */
export const quantityPattern = /^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$/;
const quantity = z
  .string({ error: quantityMessage })
  .trim()
  .min(1, "Enter a quantity.")
  .regex(quantityPattern, quantityMessage)
  .refine((value) => !/^[0.]*$/.test(value), quantityMessage);

export const discountMessage = "Enter a discount from 0 to 100 percent with at most 2 decimals, such as 5 or 12.5.";
export const discountPattern = /^(100(\.0{1,2})?|[1-9]?[0-9](\.[0-9]{1,2})?)$/;
const discountPercent = z.string({ error: discountMessage }).trim().regex(discountPattern, discountMessage);

const optionalUnit = z
  .string()
  .trim()
  .refine((value) => codePoints(value) <= 20 && !CONTROL.test(value), "Use up to 20 characters without control characters.")
  .transform((value) => (value === "" ? null : value))
  .nullable();

/** Single-field rules for inline validation in forms. */
export const quoteFieldRules = { validUntil, note: quoteNote, quantity, discountPercent, lineName: line(200, "a name"), lineUnit: optionalUnit, unitPrice, lineDescription: description };

/**
 * One line of a quote. With `id` it is a line the quote has already: what is left out stays as it is. With `productId` it is a
 * new line copied from the catalog, where what is given replaces the copy. With neither it is typed by hand and needs a
 * name and a price.
 */
export const quoteLineInput = z
  .strictObject({
    id: id("Choose a line of this quote.").optional(),
    productId: id("Choose a product.").optional(),
    name: line(200, "a name").optional(),
    description: description.optional(),
    unit: optionalUnit.optional(),
    quantity: quantity.optional(),
    unitPrice: unitPrice.optional(),
    discountPercent: discountPercent.optional(),
  })
  .superRefine((input, ctx) => {
    const need = (field: "name" | "quantity" | "unitPrice", message: string) => {
      if (input[field] === undefined) ctx.addIssue({ code: "custom", path: [field], message });
    };
    if (input.id !== undefined) {
      if (input.productId !== undefined) ctx.addIssue({ code: "custom", path: ["productId"], message: "A line keeps the product it was added from." });
      return;
    }
    need("quantity", "Enter a quantity.");
    if (input.productId !== undefined) return;
    need("name", "Enter a name.");
    need("unitPrice", "Enter a price.");
  });
export type QuoteLineInput = z.infer<typeof quoteLineInput>;

const lines = z
  .array(quoteLineInput, { error: "Send the lines as a list." })
  .max(quoteLineLimit, `A quote has at most ${quoteLineLimit} lines.`)
  .refine((all) => {
    const ids = all.flatMap((entry) => (entry.id ? [entry.id] : []));
    return new Set(ids).size === ids.length;
  }, "Send each line once.");

const quoteContact = id("Choose a contact of the deal.").nullable();

/** `createQuote`: everything is optional; a quote starts as a draft and may be empty until it is sent. */
export const createQuoteInput = z.strictObject({
  contactId: quoteContact.optional(),
  validUntil: validUntil.optional(),
  note: quoteNote.optional(),
  lines: lines
    .refine((all) => all.every((entry) => entry.id === undefined), "A new quote has no lines to keep.")
    .optional(),
});
export type CreateQuoteInput = z.infer<typeof createQuoteInput>;

/** `updateQuote`: expectedVersion (the `rowVersion` that was loaded) plus at least one change. */
export const updateQuoteInput = z
  .strictObject({ expectedVersion: version, contactId: quoteContact.optional(), validUntil: validUntil.optional(), note: quoteNote.optional() })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field.", path: ["body"] });
export type UpdateQuoteInput = z.infer<typeof updateQuoteInput>;

/** `setQuoteLines`: the whole list in order; a line that is left out is removed. */
export const setQuoteLinesInput = z.strictObject({ expectedVersion: version, lines });
export type SetQuoteLinesInput = z.infer<typeof setQuoteLinesInput>;

/** `sendQuote`, `reviseQuote`. */
export const quoteVersionInput = z.strictObject({ expectedVersion: version });

export const declineQuoteInput = z.strictObject({ expectedVersion: version, note: quoteNote.optional() });
export type DeclineQuoteInput = z.infer<typeof declineQuoteInput>;
export const acceptQuoteInput = declineQuoteInput.extend({ updateDealAmount: z.boolean({ error: "Say whether to change the deal's amount." }).optional() });
export type AcceptQuoteInput = z.infer<typeof acceptQuoteInput>;

/** `listDealQuotes` query string. */
export const listDealQuotesQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListDealQuotesQuery = z.infer<typeof listDealQuotesQuery>;

/** How long after a quote's last day a link to it may work, and how many links to one quote may work at a time (BR-SOP-008). */
export const quoteLinkExtraDays = 30;
export const quoteLinkLimit = 5;
export const linkDayMessage = "Choose the last day this link works.";
/** `createQuoteLink`: without a day the link works as long as it may. */
export const createQuoteLinkInput = z.strictObject({ expiresOn: z.string({ error: dayMessage }).trim().min(1, linkDayMessage).refine(isDay, dayMessage).optional() });
export type CreateQuoteLinkInput = z.infer<typeof createQuoteLinkInput>;

/** `listQuoteDocuments` query string: the deals of one record. */
export const listQuoteDocumentsQuery = z
  .strictObject({ dealId: id("Choose a deal.").optional(), contactId: id("Choose a contact.").optional(), companyId: id("Choose a company.").optional() })
  .refine((query) => Object.values(query).filter((value) => value !== undefined).length === 1, { message: "Name one deal, contact or company.", path: ["dealId"] });
export type ListQuoteDocumentsQuery = z.infer<typeof listQuoteDocumentsQuery>;

export const quotePdfStatuses = ["PREPARING", "DELAYED", "READY", "UNAVAILABLE"] as const;
export type QuotePdfStatus = (typeof quotePdfStatuses)[number];

export const quotePrefixMessage = "Use 1 to 10 letters, digits, dots, slashes, dashes or underscores, without spaces.";
export const quotePrefix = z.string({ error: quotePrefixMessage }).trim().min(1, "Enter a prefix.").regex(/^[A-Za-z0-9./_-]{1,10}$/, quotePrefixMessage);
export const updateQuoteSettingsInput = z.strictObject({ prefix: quotePrefix });

// Sales targets (BR-SOP-011).

export const targetMetrics = ["WON_VALUE", "WON_COUNT"] as const;
export type TargetMetric = (typeof targetMetrics)[number];
export const targetSubjects = ["MEMBER", "TEAM"] as const;
export type TargetSubject = (typeof targetSubjects)[number];

/** A calendar quarter such as `2026-Q4` or month such as `2026-12`, from 2000 to 2099. */
export const targetPeriodPattern = /^20[0-9]{2}-(Q[1-4]|0[1-9]|1[0-2])$/;
const targetPeriod = z.string({ error: "Choose a month or a quarter." }).regex(targetPeriodPattern, "Choose a month or a quarter, such as 2026-12 or 2026-Q4.");

export const targetValueMessage = "Enter an amount above 0 with at most 2 decimals, such as 90000 or 1250.50.";
export const targetCountMessage = "Enter a whole number of deals above 0, such as 12.";
const targetAmount = z
  .string({ error: "Enter a target." })
  .trim()
  .min(1, "Enter a target.")
  .regex(unitPricePattern, targetValueMessage)
  .refine((value) => !/^[0.]*$/.test(value), targetValueMessage);

/** Why a goal does not fit what is measured; undefined when it does. */
export function targetAmountProblem(metric: TargetMetric, value: string): string | undefined {
  if (value.trim() === "") return "Enter a target.";
  const parsed = targetAmount.safeParse(value);
  if (metric === "WON_COUNT") return parsed.success && !parsed.data.includes(".") ? undefined : targetCountMessage;
  return parsed.success ? undefined : targetValueMessage;
}

/** `listTargets` query string. Without a period: the current quarter of the workspace. */
export const listTargetsQuery = z.strictObject({ period: targetPeriod.optional() });

/** `setTarget`: a goal for one member or one team. */
export const setTargetInput = z
  .strictObject({
    subjectType: z.enum(targetSubjects, { error: "Choose a member or a team." }),
    subjectId: id("Choose a member or a team."),
    period: targetPeriod,
    metric: z.enum(targetMetrics, { error: "Choose what to measure." }),
    amount: targetAmount,
  })
  .superRefine((input, ctx) => {
    const problem = targetAmountProblem(input.metric, input.amount);
    if (problem) ctx.addIssue({ code: "custom", path: ["amount"], message: problem });
  });
export type SetTargetInput = z.infer<typeof setTargetInput>;

/** `updateTarget`: only the goal changes; whose it is and what it measures do not. */
export const updateTargetInput = z.strictObject({ expectedVersion: version, amount: targetAmount });
export type UpdateTargetInput = z.infer<typeof updateTargetInput>;

/** `removeTarget` query string. */
export const removeTargetQuery = archiveProductQuery;
