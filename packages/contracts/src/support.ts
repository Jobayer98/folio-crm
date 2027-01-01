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

// Access of Folio's staff to a business, which one of its Owners approves (BR-OPS-040, BR-OPS-041).

export const accessScopes = ["CONFIGURATION", "INTEGRATIONS", "JOBS", "BILLING"] as const;
export type AccessScope = (typeof accessScopes)[number];
/** What each scope shows, in the words that the Owner, the email and the console use. */
export const accessScopeText: Record<AccessScope, { name: string; about: string }> = {
  CONFIGURATION: { name: "Workspace configuration", about: "Settings, pipelines, roles and the member list" },
  INTEGRATIONS: { name: "Integration and sync logs", about: "Connections, sync runs and deliveries, without their content" },
  JOBS: { name: "Job diagnostics", about: "States and error codes of background jobs" },
  BILLING: { name: "Billing profile", about: "Invoices and the billing contact" },
};
export const accessNever = "leads, deals, contacts, companies, activities, files or conversations";
export const accessHours = [1, 4, 24] as const;
export type AccessHours = (typeof accessHours)[number];
export const accessHoursText = (hours: number) => (hours === 1 ? "1 hour" : `${hours} hours`);
/** An answer has to come within this time. */
export const accessAnswerDays = 7;
export const accessStates = ["PENDING_APPROVAL", "ACTIVE", "DENIED", "REVOKED", "EXPIRED"] as const;
export type AccessState = (typeof accessStates)[number];
export const accessLimits = { reasonMin: 15, reason: 400, note: 200 } as const;

/** What is left of access, in full minutes that are never shown as none; null once its time is over. */
export function accessTimeLeft(endsAt: string, now: number): string | null {
  const minutes = Math.ceil((Date.parse(endsAt) - now) / 60_000);
  if (!(minutes > 0)) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(" ");
}

/** The request's number as people say and write it. */
export const accessNumber = (number: number) => `SA-${number}`;

/** An empty note is none. */
export const denySupportAccessInput = z.strictObject({
  note: z
    .string()
    .trim()
    .max(accessLimits.note, "Use up to 200 characters.")
    .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), "Leave out control characters.")
    .transform((value) => value || undefined)
    .optional(),
});
export type DenySupportAccessInput = z.output<typeof denySupportAccessInput>;
export const listSupportAccessQuery = z.strictObject(listSupportRequestsQuery.shape);
export type ListSupportAccessQuery = z.output<typeof listSupportAccessQuery>;
