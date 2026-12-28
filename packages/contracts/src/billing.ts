import { z } from "zod";

/** Stands for "no limit" wherever a plan's number is stored, compared or sent. */
export const UNLIMITED = Number.MAX_SAFE_INTEGER;
/** The most seats a plan can have. */
export const MAX_SEATS = 100_000;

/** The most add-ons one version of a plan can have. */
export const MAX_ADDONS = 10;
/** What a coupon's code looks like. */
export const couponCodePattern = /^[A-Z0-9]{4,20}$/;

/** `createCheckout`. Which plans exist and how many seats each allows is for the server to decide. */
export const createCheckoutInput = z.strictObject({
  planCode: z
    .string({ error: "Choose a plan." })
    .regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose a plan."),
  /** Left out: by the month if the plan is sold that way, else by the year. */
  interval: z.enum(["MONTH", "YEAR"], { error: "Choose how to pay." }).optional(),
  seats: z
    .number({ error: "Enter the number of seats." })
    .int("Use a whole number of seats.")
    .min(1, "Use at least 1 seat.")
    .max(MAX_SEATS, "Use at most 100,000 seats."),
  /** Which of the plan's add-ons, each once. */
  addonIds: z
    .array(z.uuid("Choose add-ons from the list."), { error: "Choose add-ons from the list." })
    .max(MAX_ADDONS, "Choose add-ons from the list.")
    .refine((ids) => new Set(ids).size === ids.length, "Choose each add-on once.")
    .optional(),
  /** People type codes in any case. */
  couponCode: z
    .string({ error: "Enter a coupon code." })
    .max(100, "This is not a coupon code.")
    .transform((text) => text.trim().toUpperCase())
    .pipe(z.string().regex(couponCodePattern, "A code has 4 to 20 letters and digits."))
    .optional(),
});
export type CreateCheckoutInput = z.infer<typeof createCheckoutInput>;
