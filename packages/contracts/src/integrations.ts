import { z } from "zod";

export const connectionStatuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] as const;
export type ConnectionStatus = (typeof connectionStatuses)[number];

/** States that need an Owner or Admin to act: shown as "needs attention". */
export const attentionStatuses: readonly ConnectionStatus[] = ["ERROR", "NEEDS_REAUTH"];

export const listConnectionsQuery = z.strictObject({
  provider: z
    .string()
    .max(50)
    .regex(/^[a-z]+(-[a-z]+)*$/, "Use a provider code.")
    .optional(),
  status: z.enum(connectionStatuses).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListConnectionsQuery = z.infer<typeof listConnectionsQuery>;
