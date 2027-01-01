import { bookSlotInput, bookingSlotsQuery, checkBookingAnswers, publicSlotsQuery, rescheduleBookingInput, slotWindowDays, type BookSlotInput } from "@folio/contracts/booking";
import { defaultReminderMinutes } from "@folio/contracts/calendar";
import { bookingPages, meetingAttendees, meetings, type StoredBookingType } from "@folio/database/schema/calendar";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Response } from "express";
import { FormTokens, TOKEN_MAX_AGE_MS, TOKEN_MIN_AGE_MS } from "../acquisition/public.js";
import { append } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import { duplicateContactIds } from "../customers/public.js";
import { createFromIntegration, duplicateLeadIds } from "../leads/public.js";
import { Database, FeatureAccess, Participants, PublicTargets, RateLimiter, apiError, invalid, notFound, type PublicRequest, type PublicTarget, type Transaction } from "../platform/public.js";
import { MemberDirectory, auditActorOf, eventActorOf, isActiveMember, teamNames, workspaceSettings, type DelegatedPrincipal } from "../tenancy/public.js";
import { hostCalendars, hostsOf, lastBookings, lockHosts, typeOf, type BookingPageRow } from "./booking-hosts.js";
import { BOOKING_SOURCE, bookingSource } from "./booking-pages.js";
import { bookingNotes, nextInTurn, notAPerson } from "./booking-rules.js";
import { meetingBooked, requestCustomerMail, type CustomerMailKind } from "./events.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { movedReminder, remindAt, targetColumns, type LinkedRecord } from "./rules.js";
import { anyoneFree, isFreeAt, type SlotRules } from "./slots.js";
import { CalendarSync } from "./sync.js";
import type { BookedSlotResponse, BookingResponse, PublicBookingPageResponse, SlotListResponse } from "./types.js";

export const PAGE_ENDPOINT = "calendar.booking-page";
export const PAGE_SLOTS_ENDPOINT = "calendar.booking-slots";
export const BOOK_ENDPOINT = "calendar.book-slot";
export const LINK_ENDPOINT = "calendar.booking-link";
export const LINK_SLOTS_ENDPOINT = "calendar.booking-link-slots";
export const RESCHEDULE_ENDPOINT = "calendar.booking-reschedule";
export const CANCEL_ENDPOINT = "calendar.booking-cancel";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const HOUR_SECONDS = 60 * 60;
/** Every booking writes to an address nobody verified, so they are counted by address and by page. */
const BOOKINGS_PER_EMAIL = 5;
const BOOKINGS_PER_PAGE = 50;
const CHANGES_PER_BOOKING = 10;

type MeetingRow = typeof meetings.$inferSelect;

const slotTaken = () => apiError(409, "SLOT_TAKEN", "Someone just took this time. Choose another one.");
const closed = () => apiError(409, "BOOKING_CLOSED", "This page is not taking bookings.");
const refused = () => apiError(400, "BOOKING_REFUSED", "We couldn't accept this booking. Reload the page and try again.");

/** A page as the actor of what its visitors do: it makes leads and gives them an owner, and nothing else. */
const principalOf = (page: Pick<BookingPageRow, "id" | "workspaceId" | "slug">): DelegatedPrincipal => ({
  kind: "INTEGRATION",
  workspaceId: page.workspaceId,
  id: page.id,
  ceiling: new Set(["leads.create", "leads.assign"] as const),
  visibility: "NONE",
  label: `${BOOKING_SOURCE.label} ${page.slug}`,
});

/** Its own length and free time; only when it can be booked comes from the type of today. */
const rulesOf = (meeting: MeetingRow, type: StoredBookingType): SlotRules => ({
  durationMinutes: (meeting.endsAt.getTime() - meeting.startsAt.getTime()) / MINUTE,
  bufferBeforeMinutes: meeting.bufferBeforeMinutes,
  bufferAfterMinutes: meeting.bufferAfterMinutes,
  noticeHours: type.noticeHours,
  horizonDays: type.horizonDays,
});

/**
 * The visitor's side of booking pages (BR-CAL-006 to BR-CAL-008). The guard has found the page by its address, or the
 * booking by its link. A visitor learns free times and what they booked, never who is busy, when or with what.
 */
@Injectable()
export class Bookings implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(FormTokens) private readonly tokens: FormTokens,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(MemberDirectory) private readonly directory: MemberDirectory,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(ReminderDelivery) private readonly reminders: ReminderDelivery,
    @Inject(CalendarSync) private readonly calendars: CalendarSync,
  ) {}

  onModuleInit() {
    const page = async (tx: Transaction): Promise<PublicTarget | null> => {
      const { rows } = await tx.execute<{ page_id: string; workspace_id: string; active: boolean }>(sql`select page_id, workspace_id, active from booking_page_targets`);
      return rows[0] ? { id: rows[0].page_id, workspaceId: rows[0].workspace_id, active: rows[0].active } : null;
    };
    const link = async (tx: Transaction): Promise<PublicTarget | null> => {
      const { rows } = await tx.execute<{ meeting_id: string; workspace_id: string }>(sql`select meeting_id, workspace_id from booking_link_targets`);
      return rows[0] ? { id: rows[0].meeting_id, workspaceId: rows[0].workspace_id, active: true } : null;
    };
    const anyone = () => true;
    // Only Folio's own page sends; a script on another site is not told that the address exists.
    const ownPage = (_target: PublicTarget, req: { get(name: string): string | undefined }) => [undefined, webOrigin()].includes(req.get("origin"));
    for (const [name, lookup, verify] of [
      [PAGE_ENDPOINT, page, anyone],
      [PAGE_SLOTS_ENDPOINT, page, anyone],
      [BOOK_ENDPOINT, page, ownPage],
      [LINK_ENDPOINT, link, anyone],
      [LINK_SLOTS_ENDPOINT, link, anyone],
      [RESCHEDULE_ENDPOINT, link, ownPage],
      [CANCEL_ENDPOINT, link, ownPage],
    ] as const) {
      this.participants.register(PublicTargets, { name, impl: { name, lookup, verify } });
    }
  }

  /** BR-CAL-010: a page that takes no bookings says so, and nothing about why. */
  async show(target: PublicTarget): Promise<PublicBookingPageResponse> {
    const found = await this.run(target, async (tx, workspaceId) => {
      const page = await this.page(tx, workspaceId, target.id);
      const settings = await workspaceSettings(tx, workspaceId);
      const open = target.active && (await hostsOf(tx, page)).length > 0;
      const team = page.ownerTeamId ? (await teamNames(tx, workspaceId, [page.ownerTeamId])).get(page.ownerTeamId) : undefined;
      return { page, settings, open, team };
    });
    const { page, settings, open } = found;
    if (!open) return { data: { workspaceName: settings.name, hostName: null, open, meetingTypes: [], phoneRegion: null, token: "" } };
    const member = page.ownerMembershipId;
    return {
      data: {
        workspaceName: settings.name,
        hostName: found.team ?? (member && (await this.directory.namesOf(page.workspaceId, [member])).get(member)) ?? null,
        open,
        meetingTypes: page.meetingTypes.map(({ id, name, durationMinutes, horizonDays, questions }) => ({ id, name, durationMinutes, horizonDays, questions })),
        phoneRegion: settings.defaultPhoneRegion,
        token: this.tokens.issue(page.id, page.version),
      },
    };
  }

  async slots(target: PublicTarget, query: unknown): Promise<SlotListResponse> {
    const asked = publicSlotsQuery.safeParse(query);
    if (!asked.success) throw invalid(asked.error);
    const range = windowFrom(asked.data.from);
    return this.run(target, async (tx, workspaceId) => {
      if (!target.active) return shown(range, []);
      const page = await this.page(tx, workspaceId, target.id);
      const type = typeOf(page, asked.data.type);
      if (!type) throw notFound();
      const calendars = await hostCalendars(tx, workspaceId, await hostsOf(tx, page), range);
      return shown(range, anyoneFree([...calendars.values()], type, range));
    });
  }

  /**
   * BR-CAL-007. What only a program would send is refused outright: a visitor who is told of a meeting that does not
   * exist would wait for it. The same page sent twice is one booking, answered alike.
   */
  async book(target: PublicTarget, req: PublicRequest, res: Response): Promise<BookedSlotResponse> {
    const parsed = bookSlotInput.safeParse(json(req.rawBody));
    if (!parsed.success) throw invalid(parsed.error);
    const input = parsed.data;
    if (!target.active) throw closed();
    const token = this.tokens.read(target.id, input.token);
    if (!token || notAPerson({ website: input.website, tokenAge: token.age }, { min: TOKEN_MIN_AGE_MS, max: TOKEN_MAX_AGE_MS })) throw refused();

    const before = await this.run(target, async (tx, workspaceId) => {
      const earlier = await this.booked(tx, workspaceId, token.id);
      if (earlier) return { earlier };
      const page = await this.page(tx, workspaceId, target.id);
      const type = typeOf(page, input.typeId);
      if (!type) throw apiError(400, "INVALID_INPUT", "This kind of meeting is no longer offered.", { typeId: "Choose a meeting type." });
      const start = Date.parse(input.startsAt);
      const hosts = await hostsOf(tx, page);
      // BR-CAL-010: with nobody to take it no other time would do either, so the visitor is not sent to look for one.
      if (hosts.length === 0) throw closed();
      const calendars = await hostCalendars(tx, workspaceId, hosts, { from: start, to: start + 1 });
      return {
        answers: checkBookingAnswers(type.questions, input.answers, (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion),
        free: [...calendars.values()].some((calendar) => isFreeAt(calendar, type, start, Date.now())),
      };
    });
    if (before.earlier) return this.repeated(before.earlier);
    const { errors, values } = before.answers;
    if (Object.keys(errors).length > 0) {
      throw apiError(400, "INVALID_INPUT", "Check the form and try again.", Object.fromEntries(Object.entries(errors).map(([key, message]) => [`answers.${key}`, message])));
    }
    // Asked before counting: else anyone could use up a page's hour with times that were never free, and book nothing.
    if (!before.free) throw slotTaken();
    const hour = { windowSeconds: HOUR_SECONDS, failClosed: true };
    await this.limiter.limit(res, { name: "booking-email", key: `calendar:booking:email:${target.workspaceId}`, hashed: input.email.toLowerCase(), max: BOOKINGS_PER_EMAIL, ...hour });
    await this.limiter.limit(res, { name: "booking-page", key: `calendar:booking:page:${target.id}`, max: BOOKINGS_PER_PAGE, ...hour });
    return this.repeated(await this.run(target, (tx, workspaceId) => this.reserve(tx, workspaceId, target.id, token.id, input, values)));
  }

  async showBooking(target: PublicTarget): Promise<BookingResponse> {
    return this.view(target, await this.run(target, (tx, workspaceId) => this.current(tx, workspaceId, target.id)));
  }

  /** None when the booking cannot be moved now. */
  async bookingSlots(target: PublicTarget, query: unknown): Promise<SlotListResponse> {
    const asked = bookingSlotsQuery.safeParse(query);
    if (!asked.success) throw invalid(asked.error);
    const range = windowFrom(asked.data.from);
    return this.run(target, async (tx, workspaceId) => {
      const meeting = await this.current(tx, workspaceId, target.id);
      const offer = target.active ? await this.offer(tx, meeting) : null;
      if (!offer) return shown(range, []);
      const calendars = await hostCalendars(tx, workspaceId, [meeting.organizerMembershipId], range, meeting.id);
      return shown(range, anyoneFree([...calendars.values()], rulesOf(meeting, offer.type), range));
    });
  }

  /** BR-CAL-008: the same member keeps the meeting. The time it has already changes nothing. */
  async reschedule(target: PublicTarget, req: PublicRequest, res: Response): Promise<BookingResponse> {
    const parsed = rescheduleBookingInput.safeParse(json(req.rawBody));
    if (!parsed.success) throw invalid(parsed.error);
    if (!target.active) throw closed();
    await this.limiter.limit(res, { name: "booking-change", key: `calendar:booking:change:${target.id}`, max: CHANGES_PER_BOOKING, windowSeconds: HOUR_SECONDS, failClosed: true });
    const startsAt = new Date(parsed.data.startsAt);
    const saved = await this.run(target, async (tx, workspaceId) => {
      const seen = await this.current(tx, workspaceId, target.id);
      await lockHosts(tx, [seen.organizerMembershipId]);
      const meeting = await this.current(tx, workspaceId, target.id, true);
      const offer = await this.offer(tx, meeting);
      if (!offer) throw closed();
      if (meeting.startsAt.getTime() === startsAt.getTime()) return meeting;
      const now = new Date();
      const rules = rulesOf(meeting, offer.type);
      const host = await this.freeHost(tx, workspaceId, [meeting.organizerMembershipId], rules, startsAt, now, new Map(), meeting.id);
      if (!host) throw slotTaken();
      const [moved] = await tx
        .update(meetings)
        .set({
          startsAt,
          endsAt: new Date(startsAt.getTime() + rules.durationMinutes * MINUTE),
          timeZone: parsed.data.timeZone,
          ...movedReminder(meeting, { startsAt, reminderMinutes: meeting.reminderMinutes }, now),
          version: meeting.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meeting.id)))
        .returning();
      if (!moved) throw new Error("A locked meeting can be updated.");
      await append(tx, auditActorOf(principalOf(offer.page)), {
        action: "meeting.rescheduled",
        entityType: "meeting",
        entityId: meeting.id,
        changes: {
          startsAt: { old: meeting.startsAt.toISOString(), new: moved.startsAt.toISOString() },
          endsAt: { old: meeting.endsAt.toISOString(), new: moved.endsAt.toISOString() },
        },
      });
      await this.tell(tx, moved, "BOOKED");
      this.reminders.plan(moved);
      await this.calendars.requestFor(tx, workspaceId, await this.members(tx, moved));
      return moved;
    });
    return this.view(target, saved);
  }

  /** Works while the page is not published too: nobody has to come to a meeting because a page was closed. */
  async cancel(target: PublicTarget): Promise<void> {
    if (!target.active) throw closed();
    await this.run(target, async (tx, workspaceId) => {
      const meeting = await this.current(tx, workspaceId, target.id, true);
      const [page] = meeting.bookingPageId ? await tx.select().from(bookingPages).where(and(eq(bookingPages.workspaceId, workspaceId), eq(bookingPages.id, meeting.bookingPageId))) : [];
      const [canceled] = await tx
        .update(meetings)
        .set({ status: "CANCELED", version: meeting.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meeting.id)))
        .returning();
      if (!canceled) throw new Error("A locked meeting can be updated.");
      await append(tx, page ? auditActorOf(principalOf(page)) : { type: "SYSTEM", workspaceId }, {
        action: "meeting.canceled",
        entityType: "meeting",
        entityId: meeting.id,
        changes: { status: { old: meeting.status, new: canceled.status }, byVisitor: true },
      });
      await this.tell(tx, canceled, "WITHDRAWN");
      await this.calendars.requestFor(tx, workspaceId, await this.members(tx, canceled));
    });
  }

  /**
   * Takes the time under the members' locks: of two visitors who want it, the second finds it taken once the first
   * commits. The meeting, the lead, the audit entry, the event and the email commit together.
   */
  private async reserve(tx: Transaction, workspaceId: string, pageId: string, requestId: string, input: BookSlotInput, answers: ReturnType<typeof checkBookingAnswers>["values"]): Promise<MeetingRow> {
    const page = await this.page(tx, workspaceId, pageId);
    const type = typeOf(page, input.typeId);
    if (!type || !page.active) throw closed();
    const hosts = await hostsOf(tx, page);
    if (hosts.length === 0) throw closed();
    // First the visitor, so that one who books twice at once does not become two leads.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`calendar:booking-visitor:${workspaceId}:${input.email.toLowerCase()}`}, 0))`);
    await lockHosts(tx, hosts);
    const earlier = await this.booked(tx, workspaceId, requestId);
    if (earlier) return earlier;
    const now = new Date();
    const startsAt = new Date(input.startsAt);
    const host = await this.freeHost(tx, workspaceId, hosts, type, startsAt, now, await lastBookings(tx, page));
    if (!host) throw slotTaken();

    const principal = principalOf(page);
    const target = await this.customer(tx, principal, host, input, answers);
    const [row] = await tx
      .insert(meetings)
      .values({
        workspaceId,
        title: type.name,
        startsAt,
        endsAt: new Date(startsAt.getTime() + type.durationMinutes * MINUTE),
        timeZone: input.timeZone,
        location: type.location,
        notes: bookingNotes(input, answers),
        organizerMembershipId: host,
        ...targetColumns(target),
        bookingPageId: page.id,
        bookingTypeId: type.id,
        bookingRequestId: requestId,
        bufferBeforeMinutes: type.bufferBeforeMinutes,
        bufferAfterMinutes: type.bufferAfterMinutes,
        reminderMinutes: defaultReminderMinutes,
        remindAt: remindAt(startsAt, defaultReminderMinutes, now),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row.");
    await tx.insert(meetingAttendees).values([
      { workspaceId, meetingId: row.id, membershipId: host },
      { workspaceId, meetingId: row.id, email: input.email, name: `${input.firstName} ${input.lastName}`, inviteSequence: 0 },
    ]);
    await append(tx, auditActorOf(principal), {
      action: "meeting.scheduled",
      entityType: "meeting",
      entityId: row.id,
      changes: { title: row.title, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), attendeeMembershipIds: [host], ...(target ? { target } : {}), customerInvited: true },
    });
    await requestCustomerMail(tx, { meetingId: row.id, kind: "BOOKED", sequence: 0 }, null);
    await meetingBooked(tx, { meetingId: row.id, bookingPageId: page.id, targetType: target?.type ?? null, targetId: target?.id ?? null }, eventActorOf(principal));
    this.reminders.plan(row);
    await this.calendars.requestFor(tx, workspaceId, [host]);
    return row;
  }

  /** Whose the time is, or undefined when it is free for nobody. Members who left while this waited are passed over. */
  private async freeHost(tx: Transaction, workspaceId: string, hosts: readonly string[], rules: SlotRules, startsAt: Date, now: Date, lastBooked: ReadonlyMap<string, Date>, except?: string): Promise<string | undefined> {
    const start = startsAt.getTime();
    const calendars = await hostCalendars(tx, workspaceId, hosts, { from: start, to: start + 1 }, except);
    const free = [...calendars].filter(([, calendar]) => isFreeAt(calendar, rules, start, now.getTime())).map(([id]) => id);
    for (let host = nextInTurn(free, lastBooked); host; host = nextInTurn(free, lastBooked)) {
      if (await isActiveMember(tx, { workspaceId }, host)) return host;
      free.splice(free.indexOf(host), 1);
    }
    return undefined;
  }

  /**
   * The contact with this address, else the lead, else a new lead of the member who has the meeting. None without the
   * parts of Folio that hold them: the visitor's details are in the notes.
   */
  private async customer(tx: Transaction, principal: DelegatedPrincipal, host: string, input: BookSlotInput, answers: { companyName?: string; phone?: string }): Promise<LinkedRecord | undefined> {
    const { workspaceId } = principal;
    const match = { normalizedEmail: input.email.toLowerCase() };
    if (await this.access.isOpen(workspaceId, "contacts", tx)) {
      const [contactId] = await duplicateContactIds(tx, workspaceId, match, 1);
      if (contactId) return { type: "contact", id: contactId };
    }
    if (!(await this.access.isOpen(workspaceId, "leads", tx))) return undefined;
    const [leadId] = await duplicateLeadIds(tx, workspaceId, match, 1);
    if (leadId) return { type: "lead", id: leadId };
    const source = await bookingSource(tx, workspaceId, auditActorOf(principal));
    const lead = { firstName: input.firstName, lastName: input.lastName, email: input.email, companyName: answers.companyName, phone: answers.phone, source: source ?? undefined };
    return { type: "lead", id: (await createFromIntegration(tx, principal, lead, host)).leadId };
  }

  private async tell(tx: Transaction, meeting: MeetingRow, kind: CustomerMailKind) {
    const customer = and(eq(meetingAttendees.workspaceId, meeting.workspaceId), eq(meetingAttendees.meetingId, meeting.id), isNotNull(meetingAttendees.email));
    const [told] = await tx.update(meetingAttendees).set({ inviteSequence: sql`${meetingAttendees.inviteSequence} + 1` }).where(customer).returning({ sequence: meetingAttendees.inviteSequence });
    if (told) await requestCustomerMail(tx, { meetingId: meeting.id, kind, sequence: told.sequence ?? 0 }, null);
  }

  private run<T>(target: PublicTarget, work: (tx: Transaction, workspaceId: string) => Promise<T>): Promise<T> {
    const { workspaceId } = target;
    if (!workspaceId) throw notFound();
    return this.database.run({ workspaceId }, (tx) => work(tx, workspaceId));
  }

  private async page(tx: Transaction, workspaceId: string, pageId: string): Promise<BookingPageRow> {
    const [row] = await tx.select().from(bookingPages).where(and(eq(bookingPages.workspaceId, workspaceId), eq(bookingPages.id, pageId)));
    if (!row) throw notFound();
    return row;
  }

  private async booked(tx: Transaction, workspaceId: string, requestId: string): Promise<MeetingRow | undefined> {
    const [row] = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.bookingRequestId, requestId)));
    return row;
  }

  /** The booking while its link works: planned and not begun (BR-CAL-008). Anything else is not there. */
  private async current(tx: Transaction, workspaceId: string, meetingId: string, lock = false): Promise<MeetingRow> {
    const query = tx.select().from(meetings).where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meetingId)));
    const [row] = await (lock ? query.for("update") : query);
    if (row?.status !== "SCHEDULED" || row.startsAt <= new Date()) throw notFound();
    return row;
  }

  /** The page and type a booking can still move on, or null: both are offered and its member can have meetings. */
  private async offer(tx: Transaction, meeting: MeetingRow): Promise<{ page: BookingPageRow; type: StoredBookingType } | null> {
    if (!meeting.bookingPageId) return null;
    const page = await this.page(tx, meeting.workspaceId, meeting.bookingPageId);
    const type = typeOf(page, meeting.bookingTypeId);
    if (!page.active || !type) return null;
    const hosts = await hostsOf(tx, { workspaceId: meeting.workspaceId, ownerMembershipId: meeting.organizerMembershipId, ownerTeamId: null });
    return hosts.length > 0 ? { page, type } : null;
  }

  private async members(tx: Transaction, meeting: MeetingRow): Promise<string[]> {
    const rows = await tx.select({ id: meetingAttendees.membershipId }).from(meetingAttendees).where(and(eq(meetingAttendees.workspaceId, meeting.workspaceId), eq(meetingAttendees.meetingId, meeting.id)));
    return rows.flatMap(({ id }) => id ?? []);
  }

  private async host(meeting: MeetingRow): Promise<string> {
    return (await this.directory.namesOf(meeting.workspaceId, [meeting.organizerMembershipId])).get(meeting.organizerMembershipId) ?? "Our team";
  }

  /** The booking this form made, now or when it was sent before. Nobody is told that they are booked once the meeting was canceled. */
  private repeated(meeting: MeetingRow): Promise<BookedSlotResponse> {
    if (meeting.status === "CANCELED") throw refused();
    return this.answer(meeting);
  }

  private async answer(meeting: MeetingRow): Promise<BookedSlotResponse> {
    const email = await this.database.run({ workspaceId: meeting.workspaceId }, async (tx) => {
      const [row] = await tx.select({ email: meetingAttendees.email }).from(meetingAttendees).where(and(eq(meetingAttendees.workspaceId, meeting.workspaceId), eq(meetingAttendees.meetingId, meeting.id), isNotNull(meetingAttendees.email)));
      return row?.email ?? "";
    });
    return { data: { ...facts(meeting), hostName: await this.host(meeting), email } };
  }

  private async view(target: PublicTarget, meeting: MeetingRow): Promise<BookingResponse> {
    const { workspaceName, offered } = await this.run(target, async (tx, workspaceId) => ({
      workspaceName: (await workspaceSettings(tx, workspaceId)).name,
      offered: (await this.offer(tx, meeting)) !== null,
    }));
    return { data: { workspaceName, ...facts(meeting), hostName: await this.host(meeting), canReschedule: target.active && offered, canCancel: target.active } };
  }
}

const facts = ({ title, startsAt, endsAt, timeZone, location }: MeetingRow) => ({ title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timeZone, location });

/** What one request covers. The past has no free times, so an earlier start is now. */
export function windowFrom(from: string | undefined, now = Date.now()) {
  const start = Math.max(from ? Date.parse(from) : now, now);
  return { from: start, to: start + slotWindowDays * DAY, now };
}

const shown = ({ from, to }: { from: number; to: number }, starts: readonly number[]): SlotListResponse => ({
  data: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), slots: starts.map((start) => new Date(start).toISOString()) },
});

function json(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw apiError(400, "INVALID_INPUT", "Invalid request body.");
  }
}
