import { z } from "zod";

/** `createCheckout`. Which plans exist and how many seats each allows is for the server to decide. */
export const createCheckoutInput = z.strictObject({
  planCode: z
    .string({ error: "Choose a plan." })
    .regex(/^[a-z][a-z0-9-]{0,39}$/, "Choose a plan."),
  seats: z
    .number({ error: "Enter the number of seats." })
    .int("Use a whole number of seats.")
    .min(1, "Use at least 1 seat.")
    .max(100_000, "Use at most 100,000 seats."),
});
export type CreateCheckoutInput = z.infer<typeof createCheckoutInput>;
