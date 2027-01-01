import { z } from "zod";
import { normalizePhone, recordFields } from "./customers.js";
import { isTimeZone } from "./tenancy.js";

// Browser-safe wire validation for booking pages: what a member sets up and what a visitor sends. The API re-validates
// with these schemas and enforces what needs the clock, the page or other people's calendars.

/** BR-CAL-006. */
export const bookingLimits = {
  types: 10,
  slug: 60,
  typeName: 100,
  minMinutes: 15,
  maxMinutes: 240,
  buffer: 60,
  noticeHours: 14 * 24,
  horizonDays: 90,
  topic: 2000,
} as const;
/** The days one request for free times covers: a whole month as the visitor sees it, whatever their zone. */
export const slotWindowDays = 32;

/** What a page can ask beside the name and email address, which it always asks. */
export const bookingQuestionKeys = ["companyName", "phone", "topic"] as const;
export type BookingQuestionKey = (typeof bookingQuestionKeys)[number];
export const bookingQuestionLabels: Record<BookingQuestionKey, string> = {
  companyName: "Company",
  phone: "Phone",
  topic: "What would you like to cover?",
};
export interface BookingQuestion {
  key: BookingQuestionKey;
  required: boolean;
}

export const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A name as part of an address; empty when nothing of it can be written there. */
export const toSlug = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, bookingLimits.slug)
    .replace(/^-+|-+$/g, "");

const { requiredText, optionalText, version } = recordFields;
const uuid = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, message)
    .transform((value) => value.toLowerCase());
const whole = (min: number, max: number, what: string) => {
  const message = `Enter ${what} from ${min} to ${max}.`;
  return z.number({ error: message }).int(message).min(min, message).max(max, message);
};
const slugMessage = "Use lowercase letters, digits and single hyphens.";

/** One kind of meeting a page offers. Its name, length and how far ahead it can be booked are required. */
export const bookingTypeInput = z.strictObject({
  id: uuid("Choose a meeting type.").optional(),
  name: requiredText(bookingLimits.typeName, "a name"),
  durationMinutes: whole(bookingLimits.minMinutes, bookingLimits.maxMinutes, "a length in minutes"),
  bufferBeforeMinutes: whole(0, bookingLimits.buffer, "minutes").default(0),
  bufferAfterMinutes: whole(0, bookingLimits.buffer, "minutes").default(0),
  noticeHours: whole(0, bookingLimits.noticeHours, "hours").default(0),
  horizonDays: whole(1, bookingLimits.horizonDays, "days"),
  location: optionalText(500).default(null),
  questions: z
    .array(z.strictObject({ key: z.enum(bookingQuestionKeys, { error: "Choose a question from the list." }), required: z.boolean({ error: "Use true or false." }) }), {
      error: "Choose questions from the list.",
    })
    .refine((questions) => new Set(questions.map(({ key }) => key)).size === questions.length, "Ask each question once.")
    .default([]),
});
export type BookingTypeInput = z.infer<typeof bookingTypeInput>;

/** `saveBookingPage`: the whole page. Without a team it is the caller's own. */
export const saveBookingPageInput = z.strictObject({
  teamId: uuid("Choose a team.").optional(),
  slug: z.string({ error: "Enter an address." }).min(1, "Enter an address.").max(bookingLimits.slug, `Use up to ${bookingLimits.slug} characters.`).regex(slugPattern, slugMessage),
  active: z.boolean({ error: "Use true or false." }),
  meetingTypes: z
    .array(bookingTypeInput, { error: "Add at least one meeting type." })
    .min(1, "Add at least one meeting type.")
    .max(bookingLimits.types, `Use up to ${bookingLimits.types} meeting types.`)
    .superRefine((types, ctx) => {
      const names = new Set<string>();
      const ids = new Set<string>();
      for (const [index, type] of types.entries()) {
        const name = type.name.toLowerCase();
        if (names.has(name)) ctx.addIssue({ code: "custom", message: "Another meeting type has this name.", path: [index, "name"] });
        if (type.id && ids.has(type.id)) ctx.addIssue({ code: "custom", message: "List each meeting type once.", path: [index, "id"] });
        names.add(name);
        if (type.id) ids.add(type.id);
      }
    }),
  expectedVersion: version.optional(),
});
export type SaveBookingPageInput = z.infer<typeof saveBookingPageInput>;

const timeMessage = "Choose one of the free times.";
/** The database reads four-digit years only, and an offset can carry a time out of them. */
const instant = z.iso
  .datetime({ offset: true, error: timeMessage })
  .refine((value) => Date.parse(value) >= Date.parse("2000-01-01T00:00:00Z") && Date.parse(value) < Date.parse("9999-01-01T00:00:00Z"), timeMessage);
/** The zone by the name Folio knows it by: browsers do not agree on "Asia/Kolkata" and "Asia/Calcutta". */
export function knownTimeZone(value: string): string | null {
  if (isTimeZone(value)) return value;
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    return isTimeZone(name) ? name : null;
  } catch {
    return null;
  }
}
const zoneMessage = "Choose a valid time zone.";
const timeZone = z
  .string({ error: "Choose a time zone." })
  .max(64, zoneMessage)
  .transform((value, ctx) => {
    const known = knownTimeZone(value);
    if (known) return known;
    ctx.addIssue({ code: "custom", message: zoneMessage });
    return z.NEVER;
  });

/** `getPublicSlots` query string. */
export const publicSlotsQuery = z.strictObject({ type: uuid("Choose a meeting type."), from: instant.optional() });
export type PublicSlotsQuery = z.infer<typeof publicSlotsQuery>;
/** `getBookingSlots` query string. */
export const bookingSlotsQuery = z.strictObject({ from: instant.optional() });

const topicMessage = `Use up to ${bookingLimits.topic.toLocaleString("en-US")} characters.`;
/** Several lines, without control characters or halves of characters. */
const topic = z
  .string({ error: topicMessage })
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => Array.from(value).length <= bookingLimits.topic && !/[\p{Cs}\p{Cc}]/u.test(value.replaceAll("\n", "").replaceAll("\t", "")), topicMessage);
const emailMessage = "Enter your email address.";
const email = z
  .string({ error: emailMessage })
  .trim()
  .min(1, emailMessage)
  .transform((value, ctx) => {
    const { success, data, error } = recordFields.email.safeParse(value);
    if (success && data) return data;
    ctx.addIssue({ code: "custom", message: error?.issues[0]?.message ?? emailMessage });
    return z.NEVER;
  });

export const visitorFieldRules = { firstName: requiredText(200, "your first name"), lastName: requiredText(200, "your last name"), email };

/** `bookSlot`: what a visitor sends. Which answers a type needs is `checkBookingAnswers`'s to say. */
export const bookSlotInput = z.strictObject({
  token: z.string({ error: "Reload the page." }).max(400, "Reload the page."),
  typeId: uuid("Choose a meeting type."),
  startsAt: instant,
  timeZone,
  ...visitorFieldRules,
  answers: z
    .strictObject({ companyName: optionalText(200).optional(), phone: z.string().trim().max(32, "Use up to 32 characters.").optional(), topic: topic.optional() }, { error: "Check your answers." })
    .default({}),
  website: z.string().max(2000).default(""),
});
export type BookSlotInput = z.infer<typeof bookSlotInput>;

/** `rescheduleBooking`. */
export const rescheduleBookingInput = z.strictObject({ startsAt: instant, timeZone });
export type RescheduleBookingInput = z.infer<typeof rescheduleBookingInput>;

export type BookingAnswers = Partial<Record<BookingQuestionKey, string | null>>;

/** Answers against the questions of a meeting type: a message for each one to correct, or the values to keep. */
export function checkBookingAnswers(questions: readonly BookingQuestion[], answers: BookingAnswers, phoneRegion: string | null) {
  const errors: Partial<Record<BookingQuestionKey, string>> = {};
  const values: Partial<Record<BookingQuestionKey, string>> = {};
  for (const key of bookingQuestionKeys) {
    const question = questions.find((one) => one.key === key);
    const given = answers[key]?.trim() ?? "";
    if (!question) {
      if (given) errors[key] = "This is not asked here.";
    } else if (!given) {
      if (question.required) errors[key] = "This is required.";
    } else if (key === "phone") {
      const phone = normalizePhone(given, phoneRegion);
      if (!phone.ok) errors.phone = phoneRegion ? phone.message : "Start the number with + and the country code.";
      else if (phone.e164) values.phone = phone.e164;
    } else values[key] = given;
  }
  return { errors, values };
}
