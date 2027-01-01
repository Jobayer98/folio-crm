"use client";
import { bookSlotInput, bookingQuestionLabels, checkBookingAnswers, type BookSlotInput } from "@folio/contracts/booking";
import type { FormQuestion } from "@folio/contracts/capture-forms";
import { CalendarClock, CircleCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { FormFields, firstInvalid, type Answers } from "../public-form/public";
import { BookingFailure, bookingFailureText, bookingPageApi, type BookedSlot, type PublicBookingPage } from "./api";
import { SlotPicker, SlotPickerSkeleton, useOwnZone } from "./slot-picker";
import { periodOf } from "./times";

/** The server takes nothing sent sooner after the page was made; a quick visitor waits the rest here. */
const EARLIEST_MS = 3_100;
/** The server's limit is 24 hours; a page open nearly that long asks for a new token first. */
const LATEST_MS = 23 * 60 * 60 * 1000;
const MINUTE = 60_000;
const idPrefix = "booking";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type BookingType = PublicBookingPage["meetingTypes"][number];

const own = (key: string, label: string, type: FormQuestion["type"], required: boolean): FormQuestion => ({ key, label, type, required, help: null, options: null, numberScale: null });
/** What the form asks: always who it is, then the questions of the type. */
const questionsOf = (type: BookingType): FormQuestion[] => [
  own("firstName", "First name", "TEXT", true),
  own("lastName", "Last name", "TEXT", true),
  own("email", "Email", "EMAIL", true),
  ...type.questions.map(({ key, required }) => own(key, bookingQuestionLabels[key], key === "phone" ? "PHONE" : key === "topic" ? "LONG_TEXT" : "TEXT", required)),
];

/** A message per field, from the first part of an issue's place or, for an answer, its key. */
function read(type: BookingType, answers: Answers, region: string, rest: Omit<BookSlotInput, "firstName" | "lastName" | "email" | "answers">): { input: BookSlotInput } | { errors: Record<string, string> } {
  const text = (key: string) => (typeof answers[key] === "string" ? (answers[key] as string) : "");
  const checked = checkBookingAnswers(type.questions, { companyName: text("companyName"), phone: text("phone"), topic: text("topic") }, region || null);
  const parsed = bookSlotInput.safeParse({ ...rest, firstName: text("firstName"), lastName: text("lastName"), email: text("email"), answers: checked.values });
  const errors: Record<string, string> = { ...checked.errors };
  for (const issue of parsed.error?.issues ?? []) errors[String(issue.path[0] === "answers" ? issue.path[1] : issue.path[0])] ??= issue.message;
  return parsed.success && Object.keys(errors).length === 0 ? { input: parsed.data } : { errors };
}

/** A booking page: choose what and when, say who you are, and it is booked. */
export function PublicBooking({ address, page }: { address: string; page: PublicBookingPage }) {
  const [zone, setZone] = useOwnZone();
  const [typeId, setTypeId] = useState(page.meetingTypes.length === 1 ? (page.meetingTypes[0]?.id ?? null) : null);
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [lastPick, setLastPick] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [region, setRegion] = useState(page.phoneRegion ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [booked, setBooked] = useState<BookedSlot | null>(null);
  /** Rises when a time turned out to be taken, so the free times are read again. */
  const [round, setRound] = useState(0);
  const token = useRef({ value: page.token, at: 0 });
  const busy = useRef(false);
  const trap = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    token.current.at = Date.now();
    // A page brought back by the Back button still holds its used token, which would make no second booking.
    const onShow = (event: PageTransitionEvent) => event.persisted && window.location.reload();
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  // Each step replaces the one before; the focus follows, so that a keyboard or a screen reader goes on there.
  const step = booked ? "booked" : !typeId ? "type" : startsAt ? "details" : "time";
  useEffect(() => {
    if (!moved.current) {
      moved.current = true;
      return;
    }
    if (step) heading.current?.focus();
  }, [step]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round makes a new function, which asks again.
  const load = useCallback((from: string, signal: AbortSignal) => bookingPageApi.slots(address, typeId ?? "", from, signal), [address, typeId, round]);

  const type = page.meetingTypes.find((one) => one.id === typeId);
  const who = page.hostName ? `${page.workspaceName} · ${page.hostName}` : page.workspaceName;
  const form = type && { questions: questionsOf(type), consent: null };

  const show = (next: Record<string, string>) => {
    setErrors(next);
    // After the messages are in the page, so that a screen reader reads the field with its error.
    if (form) requestAnimationFrame(() => firstInvalid(idPrefix, form, next)?.focus());
  };
  const send = async () => {
    if (busy.current || !type || !startsAt || !zone) return;
    setFailure(null);
    const result = read(type, answers, region, { token: token.current.value, typeId: type.id, startsAt, timeZone: zone, website: trap.current?.value ?? "" });
    if ("errors" in result) return show(result.errors);
    setErrors({});
    busy.current = true;
    setSending(true);
    try {
      if (Date.now() - token.current.at > LATEST_MS) token.current = { value: (await bookingPageApi.read(address)).token, at: Date.now() };
      const wait = EARLIEST_MS - (Date.now() - token.current.at);
      if (wait > 0) await pause(wait);
      setBooked(await bookingPageApi.book(address, { ...result.input, token: token.current.value }));
    } catch (error) {
      const details = error instanceof BookingFailure ? error.details : {};
      const next = Object.fromEntries(Object.entries(details).map(([path, message]) => [path.replace(/^answers\./, ""), message]));
      if (form?.questions.some(({ key }) => next[key])) return show(next);
      setFailure(bookingFailureText(error));
      if (error instanceof BookingFailure && error.code === "SLOT_TAKEN") {
        setStartsAt(null);
        setRound((count) => count + 1);
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const header = (title: string, detail?: string) => (
    <header className="grid gap-1 [overflow-wrap:anywhere]">
      <p className="m-0 text-sm text-ink-muted">{who}</p>
      <h1 ref={heading} tabIndex={-1} className="m-0 text-2xl font-semibold tracking-tight text-ink outline-none">
        {title}
      </h1>
      {detail && <p className="m-0 text-sm text-ink-muted">{detail}</p>}
    </header>
  );

  if (!page.open) {
    return (
      <div className="grid gap-3">
        {header("Not taking bookings")}
        <p className="m-0 text-ink-muted">This page is not taking bookings right now. Contact {page.workspaceName} to arrange a meeting.</p>
      </div>
    );
  }
  if (booked) {
    return (
      <div className="grid justify-items-start gap-4">
        <CircleCheck className="size-8 text-success" aria-hidden="true" />
        {header("You're booked")}
        <dl className="m-0 grid gap-3 text-sm">
          <Fact term="What" value={`${booked.title} with ${booked.hostName}`} />
          <Fact term="When" value={periodOf(booked.startsAt, booked.endsAt, booked.timeZone)} />
          {booked.location && <Fact term="Where" value={booked.location} />}
        </dl>
        <p className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">
          We are emailing the details and a calendar file to {booked.email}. Use the link in that email to change or cancel.
        </p>
      </div>
    );
  }
  if (!type || !form) {
    return (
      <div className="grid gap-6">
        {header("Book a meeting", "What would you like to book?")}
        <ul className="m-0 grid list-none gap-3 p-0">
          {page.meetingTypes.map((one) => (
            <li key={one.id} className="grid">
              <button
                type="button"
                onClick={() => setTypeId(one.id)}
                className="grid cursor-pointer gap-0.5 rounded-control border border-border bg-surface px-4 py-3 text-left font-sans hover:border-ink-muted"
              >
                <span className="text-base font-medium text-ink [overflow-wrap:anywhere]">{one.name}</span>
                <span className="text-sm text-ink-muted">{one.durationMinutes} minutes</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (!startsAt) {
    return (
      <div className="grid gap-6">
        {header(type.name, `${type.durationMinutes} minutes`)}
        {failure && <ErrorState tone="warning" message={failure} />}
        {zone ? (
          <SlotPicker
            load={load}
            horizonDays={type.horizonDays}
            zone={zone}
            onZoneChange={setZone}
            near={lastPick}
            onPick={(start) => {
              setFailure(null);
              setStartsAt(start);
              setLastPick(start);
            }}
          />
        ) : (
          <SlotPickerSkeleton />
        )}
        {page.meetingTypes.length > 1 && (
          <div>
            <Button
              variant="ghost"
              onClick={() => {
                setFailure(null);
                setTypeId(null);
              }}
            >
              Choose another meeting
            </Button>
          </div>
        )}
      </div>
    );
  }
  return (
    <form
      noValidate
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {header(type.name, `${type.durationMinutes} minutes`)}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control bg-info-tint px-4 py-3 text-sm text-ink">
        <CalendarClock className="size-4 shrink-0 text-info" aria-hidden="true" />
        <span className="min-w-0 flex-1 basis-56 font-medium">{periodOf(startsAt, new Date(Date.parse(startsAt) + type.durationMinutes * MINUTE).toISOString(), zone ?? "UTC")}</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={sending}
          aria-label="Change the time"
          onClick={() => {
            setFailure(null);
            setStartsAt(null);
          }}
        >
          Change
        </Button>
      </div>
      {type.questions.some(({ required }) => !required) && <p className="m-0 text-sm text-ink-muted">Fields marked * are required.</p>}
      <FormFields
        idPrefix={idPrefix}
        form={form}
        answers={answers}
        onAnswer={(key, value) => {
          setAnswers((previous) => ({ ...previous, [key]: value }));
          setErrors(({ [key]: _own, ...others }) => others);
        }}
        region={region}
        onRegionChange={(next) => {
          setRegion(next);
          setErrors(({ phone: _phone, ...others }) => others);
        }}
        consent={false}
        onConsentChange={() => undefined}
        errors={errors}
        disabled={sending}
      />
      {/* A trap for scripts that fill every field. People never see, reach or hear it. */}
      <div aria-hidden="true" className="absolute -left-[999rem] h-px w-px overflow-hidden">
        <label htmlFor="booking-website">Leave this empty</label>
        <input ref={trap} id="booking-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      {failure && <ErrorState message={failure} />}
      <div className="grid gap-3">
        <Button type="submit" variant="primary" className="h-(--control-height) w-full text-base" pending={sending} pendingLabel="Booking…">
          Book the meeting
        </Button>
        <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">{page.workspaceName} uses your details to arrange and follow up on this meeting.</p>
      </div>
    </form>
  );
}

export function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-ink-muted">{term}</dt>
      <dd className="m-0 font-medium text-ink [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}
