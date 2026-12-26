import { z } from "zod";

/** Stands for "no limit" wherever a plan's number is stored, compared or sent. */
export const UNLIMITED = Number.MAX_SAFE_INTEGER;
/** The most seats a plan can have. */
export const MAX_SEATS = 100_000;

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
});
export type CreateCheckoutInput = z.infer<typeof createCheckoutInput>;
