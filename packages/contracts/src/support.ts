import { z } from "zod";

// Questions of members to Folio's own support (BR-OPS-039). Both the CRM and the console use these.

export const supportCategories = ["PROBLEM", "HOW_TO", "BILLING", "ACCOUNT", "OTHER"] as const;
export type SupportCategory = (typeof supportCategories)[number];
/** What a member is told of a request: that Folio has it, has answered, or that it is solved. */
export const supportStates = ["WAITING", "ANSWERED", "SOLVED"] as const;
export type SupportState = (typeof supportStates)[number];
export const supportLimits = { subject: 120, text: 2000 } as const;

/** Text over several lines, with line breaks as the only control characters. Counted after trimming. */
export const supportText = (empty: string) =>
  z
    .string(empty)
    .transform((value) => value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim())
    .pipe(z.string().min(1, empty).max(supportLimits.text, "Use up to 2,000 characters.").refine((value) => !/(?!\n)[\p{Cc}\p{Cs}]/u.test(value), "Leave out control characters."));

export const createSupportRequestInput = z.strictObject({
  category: z.enum(supportCategories, "Choose what it is about."),
  subject: z.string("Enter a subject.").trim().min(1, "Enter a subject.").max(supportLimits.subject, "Use up to 120 characters.").refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), "Leave out control characters."),
  message: supportText("Enter your message."),
});
export type CreateSupportRequestInput = z.output<typeof createSupportRequestInput>;
export const replyToSupportRequestInput = z.strictObject({ message: supportText("Enter your answer.") });
export type ReplyToSupportRequestInput = z.output<typeof replyToSupportRequestInput>;

export const listSupportRequestsQuery = z.strictObject({
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.").transform(Number).refine((value) => value <= 100, "Use a whole number from 1 to 100.").optional(),
});
export type ListSupportRequestsQuery = z.output<typeof listSupportRequestsQuery>;

/** How a request is named to customers and staff alike. */
export const supportNumber = (number: number) => `FS-${number}`;
