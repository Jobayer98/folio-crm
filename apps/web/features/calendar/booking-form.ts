import { bookingQuestionKeys, saveBookingPageInput, toSlug, type BookingQuestionKey, type SaveBookingPageInput } from "@folio/contracts/booking";
import type { BookingPage } from "./api";

// A booking page as its form holds it: numbers as typed, each question as asked, asked for certain, or not.

export type Ask = "no" | "optional" | "required";
export interface TypeDraft {
  key: number;
  id: string | null;
  name: string;
  minutes: string;
  horizon: string;
  notice: string;
  before: string;
  after: string;
  location: string;
  asks: Record<BookingQuestionKey, Ask>;
}
export interface PageDraft {
  slug: string;
  active: boolean;
  types: TypeDraft[];
}

let serial = 0;
const key = () => {
  serial += 1;
  return serial;
};

export const newType = (): TypeDraft => ({
  key: key(), id: null, name: "", minutes: "30", horizon: "30", notice: "0", before: "0", after: "0", location: "", asks: { companyName: "optional", phone: "no", topic: "optional" },
});

/** The form of a page, or of a new one whose address starts from its owner's name. */
export function draftOf(page: BookingPage | undefined, ownerName: string): PageDraft {
  if (!page) return { slug: toSlug(ownerName), active: true, types: [newType()] };
  return {
    slug: page.slug,
    active: page.active,
    types: page.meetingTypes.map((type) => {
      const ask = (question: BookingQuestionKey): Ask => {
        const asked = type.questions.find((one) => one.key === question);
        return asked ? (asked.required ? "required" : "optional") : "no";
      };
      return {
        key: key(),
        id: type.id,
        name: type.name,
        minutes: String(type.durationMinutes),
        horizon: String(type.horizonDays),
        notice: String(type.noticeHours),
        before: String(type.bufferBeforeMinutes),
        after: String(type.bufferAfterMinutes),
        location: type.location ?? "",
        asks: { companyName: ask("companyName"), phone: ask("phone"), topic: ask("topic") },
      };
    }),
  };
}

/** Digits only: an empty or half-typed number is told as missing, never read as 0. */
const number = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);

/** The page as the API takes it, or what to correct by the place of its field, such as `meetingTypes.0.name`. */
export function readDraft(draft: PageDraft, page: { teamId: string | null; version?: number | undefined }): { input: SaveBookingPageInput } | { errors: Record<string, string> } {
  const result = saveBookingPageInput.safeParse({
    ...(page.teamId ? { teamId: page.teamId } : {}),
    ...(page.version === undefined ? {} : { expectedVersion: page.version }),
    slug: draft.slug.trim(),
    active: draft.active,
    meetingTypes: draft.types.map((type) => ({
      ...(type.id ? { id: type.id } : {}),
      name: type.name,
      durationMinutes: number(type.minutes),
      horizonDays: number(type.horizon),
      noticeHours: number(type.notice),
      bufferBeforeMinutes: number(type.before),
      bufferAfterMinutes: number(type.after),
      location: type.location,
      questions: bookingQuestionKeys.flatMap((question) => (type.asks[question] === "no" ? [] : [{ key: question, required: type.asks[question] === "required" }])),
    })),
  });
  if (result.success) return { input: result.data };
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) errors[issue.path.join(".")] ??= issue.message;
  return { errors };
}
