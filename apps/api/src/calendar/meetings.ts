import type { CreateMeetingInput, ListMeetingsQuery, MeetingOutcome, MeetingOutcomeInput, MeetingStatus, UpdateMeetingInput } from "@folio/contracts/calendar";
import { defaultReminderMinutes, maxMeetingMinutes } from "@folio/contracts/calendar";
import { busyBlocks, meetingAttendees, meetings } from "@folio/database/schema/calendar";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, exists, gt, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { contactAddress, visibleAddresses } from "../customers/public.js";
import { Activities, assertTargetVisible, describeTargets, type TargetNames } from "../engagement/public.js";
import { leadAddress } from "../leads/public.js";
import { Database, RateLimiter, apiError, notFound, type Transaction } from "../platform/public.js";
import { primaryContactOf } from "../sales/public.js";
import { MemberDirectory, assertActiveMember, can, membersOfTeam, resolveActor, teamExists, type ActorContext } from "../tenancy/public.js";
import { lockHosts } from "./booking-hosts.js";
import { requestCustomerMail, type CustomerMailKind } from "./events.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { attendeeChanges, busyTimes, customerHears, movedReminder, outcomeStep, remindAt, seesMeeting, shownCustomer, targetColumns, targetOf, timeTakenOf, type LinkedRecord, type ToldFacts } from "./rules.js";
import { CalendarSync } from "./sync.js";
import type { BusyTime, Meeting } from "./types.js";

/** More than any calendar shows; a longer list says it was cut. */
const LISTED = 1000;
/** Emails to customers per member and per workspace in an hour, as for invitations to a workspace. */
const CUSTOMER_MAIL = { max: 50, windowSeconds: 60 * 60 };

type Row = typeof meetings.$inferSelect;
export type StoredMeeting = NonNullable<Awaited<ReturnType<Meetings["record"]>>>;
interface Customer {
  id: string;
  email: string;
  name: string | null;
  sequence: number;
}
interface Attended {
  members: string[];
  customer: Customer | null;
}
interface Known extends Attended {
  row: Row;
  names: TargetNames;
  /** Of the invited customers' addresses, those of contacts the actor can see. */
  addresses: ReadonlySet<string>;
}

const invalidField = (field: string, message: string) => apiError(400, "INVALID_INPUT", message, { [field]: message });
const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const versionConflict = (row: Row) =>
  apiError(409, "VERSION_CONFLICT", "This meeting changed since you loaded it. Reload and try again.", { currentVersion: String(row.version) });
const ended = () => apiError(409, "INVALID_TRANSITION", "This meeting was already completed, missed or canceled.");
const auditActor = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

const outcomeAction: Record<MeetingOutcome, string> = { COMPLETED: "meeting.completed", NO_SHOW: "meeting.no-show", CANCELED: "meeting.canceled" };

/**
 * Meetings (Calendar). A meeting is visible to its attendees, its organizer and whoever can see the record it is about
 * (BR-CAL-002); anyone else finds it missing (404). Whoever sees it and holds `meetings.write` may change it. Every
 * change locks the meeting and writes its audit entry, its reminder and the customer's email in the same transaction.
 */
@Injectable()
export class Meetings {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly directory: MemberDirectory,
    @Inject(Activities) private readonly activities: Activities,
    @Inject(ReminderDelivery) private readonly reminders: ReminderDelivery,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(CalendarSync) private readonly calendars: CalendarSync,
  ) {}

  /**
   * The meetings that touch `[from, to)` of the members asked about; those the caller may not see are only busy time, as
   * is what the caller's own linked calendars hold.
   */
  async list(actor: ActorContext, query: ListMeetingsQuery): Promise<{ data: Meeting[]; busy: BusyTime[]; truncated: boolean }> {
    const from = new Date(query.from);
    const { known, busy, truncated } = await this.run(actor, async (tx) => {
      const asked = await this.asked(tx, actor, query);
      if (asked.length === 0) return { known: [], busy: [], truncated: false };
      const rows = await tx
        .select()
        .from(meetings)
        .where(
          and(
            eq(meetings.workspaceId, actor.workspaceId),
            lt(meetings.startsAt, new Date(query.to)),
            // No meeting is longer, so the index on the start bounds the read.
            gt(meetings.startsAt, new Date(from.getTime() - (maxMeetingMinutes + 1) * 60_000)),
            gt(meetings.endsAt, from),
            exists(
              tx
                .select({ one: sql`1` })
                .from(meetingAttendees)
                .where(and(eq(meetingAttendees.workspaceId, actor.workspaceId), eq(meetingAttendees.meetingId, meetings.id), inArray(meetingAttendees.membershipId, asked))),
            ),
          ),
        )
        .orderBy(asc(meetings.startsAt), asc(meetings.id))
        .limit(LISTED + 1);
      const page = await this.known(tx, actor, rows.slice(0, LISTED));
      const askedIds = new Set(asked);
      const hidden = page.filter((one) => !this.sees(actor, one));
      return {
        known: page.filter((one) => this.sees(actor, one)),
        busy: [
          ...hidden.flatMap((one) => busyTimes({ ...one.row, attendees: one.members }, askedIds)),
          ...(askedIds.has(actor.membershipId) ? await this.outsideBusy(tx, actor, from, new Date(query.to)) : []),
        ],
        truncated: rows.length > LISTED,
      };
    });
    return { data: await this.views(actor, known), busy, truncated };
  }

  async get(actor: ActorContext, meetingId: string) {
    const known = await this.run(actor, async (tx) => {
      const [row] = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, actor.workspaceId), eq(meetings.id, meetingId)));
      return this.visible(tx, actor, row);
    });
    return this.single(actor, known);
  }

  /** One meeting as stored, for what the workspace itself sends out; null when it is gone. No visibility applies. */
  record(workspaceId: string, meetingId: string) {
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meetingId)));
      if (!row) return null;
      const { id, title, timeZone, location, status, organizerMembershipId, leadId, contactId, dealId, bookingPageId, version } = row;
      const dates = { startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
      return { id, title, timeZone, location, status, organizerMembershipId, leadId, contactId, dealId, bookingPageId, version, ...dates };
    });
  }

  /**
   * BR-CAL-001: the caller organizes it; without other attendees it is their own. Members may plan over what they have;
   * the lock is for visitors, whose booking at the same moment then finds the time taken.
   */
  async create(actor: ActorContext, input: CreateMeetingInput, res: Response) {
    if (input.inviteCustomer) await this.limitCustomerMail(actor, res);
    const known = await this.run(actor, async (tx) => {
      const caller = await this.caller(tx, actor);
      const now = new Date();
      if (input.target) await assertTargetVisible(tx, caller, input.target);
      const members = input.attendeeMembershipIds ?? [caller.membershipId];
      await this.assertMembers(tx, caller, members);
      await lockHosts(tx, members);
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      const address = input.inviteCustomer ? await this.customerAddress(tx, caller, input.target ?? null, endsAt, now) : null;
      const minutes = input.reminderMinutes ?? defaultReminderMinutes;
      const [row] = await tx
        .insert(meetings)
        .values({
          workspaceId: caller.workspaceId,
          title: input.title,
          startsAt,
          endsAt,
          timeZone: input.timeZone,
          location: input.location ?? null,
          notes: input.notes ?? null,
          organizerMembershipId: caller.membershipId,
          ...targetColumns(input.target),
          reminderMinutes: minutes,
          remindAt: remindAt(startsAt, minutes, now),
        })
        .returning();
      if (!row) throw new Error("Insert returned no row.");
      await tx.insert(meetingAttendees).values(members.map((membershipId) => ({ workspaceId: caller.workspaceId, meetingId: row.id, membershipId })));
      if (address) await this.invite(tx, caller, row.id, address);
      await append(tx, auditActor(caller), {
        action: "meeting.scheduled",
        entityType: "meeting",
        entityId: row.id,
        changes: {
          title: row.title,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
          attendeeMembershipIds: members,
          ...(input.target ? { target: input.target } : {}),
          ...(address ? { customerInvited: true } : {}),
        },
      });
      this.reminders.plan(row);
      await this.calendars.requestFor(tx, row.workspaceId, members);
      return this.one(tx, caller, row);
    });
    return this.single(actor, known);
  }

  /** Field changes, a new time and who attends. A stale version loses (409 with the current one). */
  async update(actor: ActorContext, meetingId: string, input: UpdateMeetingInput, res: Response) {
    if (input.inviteCustomer || (this.touchesInvitation(input) && (await this.hasCustomer(actor, meetingId)))) await this.limitCustomerMail(actor, res);
    const known = await this.run(actor, async (tx) => {
      const caller = await this.caller(tx, actor);
      await this.holdTime(tx, caller, meetingId, input);
      const current = await this.lock(tx, caller, meetingId);
      const { row } = current;
      this.assertChangeable(row, input);
      const now = new Date();
      const next = {
        title: input.title ?? row.title,
        startsAt: input.startsAt ? new Date(input.startsAt) : row.startsAt,
        endsAt: input.endsAt ? new Date(input.endsAt) : row.endsAt,
        timeZone: input.timeZone ?? row.timeZone,
        location: input.location === undefined ? row.location : input.location,
        notes: input.notes === undefined ? row.notes : input.notes,
        reminderMinutes: input.reminderMinutes ?? row.reminderMinutes,
      };
      const { added, removed } = attendeeChanges(current.members, input.attendeeMembershipIds ?? current.members);
      await this.assertMembers(tx, caller, added);
      const address = input.inviteCustomer && !current.customer ? await this.customerAddress(tx, caller, targetOf(row), next.endsAt, now) : null;
      const moved = next.startsAt.getTime() !== row.startsAt.getTime() || next.endsAt.getTime() !== row.endsAt.getTime();
      const changes = this.changes(row, next, { added, removed }, Boolean(address));
      if (!moved && Object.keys(changes).length === 0) return current;

      const reminder = movedReminder(row, next, now);
      const [saved] = await tx
        .update(meetings)
        .set({ ...next, ...(reminder ?? {}), version: row.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(meetings.workspaceId, row.workspaceId), eq(meetings.id, row.id)))
        .returning();
      if (!saved) throw new Error("A locked meeting can be updated.");
      if (removed.length > 0) {
        await tx.delete(meetingAttendees).where(and(eq(meetingAttendees.workspaceId, row.workspaceId), eq(meetingAttendees.meetingId, row.id), inArray(meetingAttendees.membershipId, removed)));
      }
      if (added.length > 0) await tx.insert(meetingAttendees).values(added.map((membershipId) => ({ workspaceId: row.workspaceId, meetingId: row.id, membershipId })));
      if (address) await this.invite(tx, caller, row.id, address);
      else if (current.customer && customerHears(row, saved)) await this.tell(tx, caller, saved, current.customer, "CHANGED", now);

      const entry = { entityType: "meeting", entityId: row.id };
      if (moved) {
        const time = (from: ToldFacts, to: ToldFacts) => ({
          startsAt: { old: from.startsAt.toISOString(), new: to.startsAt.toISOString() },
          endsAt: { old: from.endsAt.toISOString(), new: to.endsAt.toISOString() },
        });
        await append(tx, auditActor(caller), { action: "meeting.rescheduled", ...entry, changes: time(row, saved) });
      }
      if (Object.keys(changes).length > 0) await append(tx, auditActor(caller), { action: "meeting.updated", ...entry, changes });
      if (reminder) this.reminders.plan(saved);
      await this.calendars.requestFor(tx, row.workspaceId, [...current.members, ...added]);
      return this.one(tx, caller, saved);
    });
    return this.single(actor, known);
  }

  /**
   * BR-CAL-003. The outcome it already has is no change, whatever the version, so a repeated request neither fails nor
   * logs a second activity. A completed meeting becomes an activity on its record in the same transaction.
   */
  async setOutcome(actor: ActorContext, meetingId: string, input: MeetingOutcomeInput) {
    const known = await this.run(actor, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lock(tx, caller, meetingId);
      const { row } = current;
      const now = new Date();
      const step = outcomeStep(row, input.outcome, now);
      if (step === "same") return current;
      if (step === "closed") throw ended();
      if (row.version !== input.expectedVersion) throw versionConflict(row);
      if (step === "not-over") throw apiError(409, "MEETING_NOT_OVER", "You can say how a meeting went once it is over.");
      const [saved] = await tx
        .update(meetings)
        .set({ status: input.outcome satisfies MeetingStatus, version: row.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(meetings.workspaceId, row.workspaceId), eq(meetings.id, row.id)))
        .returning();
      if (!saved) throw new Error("A locked meeting can be updated.");
      await append(tx, auditActor(caller), {
        action: outcomeAction[input.outcome],
        entityType: "meeting",
        entityId: row.id,
        changes: { status: { old: row.status, new: saved.status } },
      });
      const target = targetOf(row);
      if (input.outcome === "COMPLETED" && target) {
        await this.activities.meetingFor(tx, caller, { target, subject: row.title, description: row.notes, occurredAt: row.startsAt });
      }
      if (input.outcome === "CANCELED" && current.customer) await this.tell(tx, caller, saved, current.customer, "CANCELED", now);
      if (input.outcome === "CANCELED") await this.calendars.requestFor(tx, row.workspaceId, current.members);
      return this.one(tx, caller, saved);
    });
    return this.single(actor, known);
  }

  /** BR-CAL-005: when the caller's own linked calendars are busy. A colleague's are not shown. */
  private async outsideBusy(tx: Transaction, actor: ActorContext, from: Date, to: Date): Promise<BusyTime[]> {
    const { membershipId } = actor;
    const rows = await tx
      .select({ startsAt: busyBlocks.startsAt, endsAt: busyBlocks.endsAt })
      .from(busyBlocks)
      .where(and(eq(busyBlocks.workspaceId, actor.workspaceId), eq(busyBlocks.membershipId, membershipId), lt(busyBlocks.startsAt, to), gt(busyBlocks.endsAt, from)))
      .orderBy(asc(busyBlocks.startsAt))
      .limit(LISTED);
    return rows.map(({ startsAt, endsAt }) => ({ membershipId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() }));
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  /** Re-reads the caller in this transaction, so a member who lost the right since the request began is refused. */
  private async caller(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "meetings.write")) throw forbidden();
    return caller;
  }

  /** Whose meetings to list. Looking into others' calendars also takes the right to see those members or teams. */
  private async asked(tx: Transaction, actor: ActorContext, query: ListMeetingsQuery): Promise<string[]> {
    if (query.teamId) {
      if (!can(actor, "teams.read")) throw forbidden();
      if (!(await teamExists(tx, actor.workspaceId, query.teamId))) throw notFound();
      return membersOfTeam(tx, actor.workspaceId, query.teamId);
    }
    const asked = query.memberIds ?? [actor.membershipId];
    if (asked.some((id) => id !== actor.membershipId) && !can(actor, "members.read")) throw forbidden();
    return asked;
  }

  /** The meetings with who attends them and what the actor may know of their records. */
  private async known(tx: Transaction, actor: ActorContext, rows: readonly Row[]): Promise<Known[]> {
    const attended = new Map<string, Attended>(rows.map((row) => [row.id, { members: [], customer: null }]));
    if (rows.length > 0) {
      const people = await tx
        .select()
        .from(meetingAttendees)
        .where(and(eq(meetingAttendees.workspaceId, actor.workspaceId), inArray(meetingAttendees.meetingId, [...attended.keys()])))
        .orderBy(asc(meetingAttendees.id));
      for (const person of people) {
        const meeting = attended.get(person.meetingId);
        if (person.membershipId) meeting?.members.push(person.membershipId);
        else if (meeting && person.email) meeting.customer = { id: person.id, email: person.email, name: person.name, sequence: person.inviteSequence ?? 0 };
      }
    }
    const names = await describeTargets(tx, actor, rows.flatMap((row) => targetOf(row) ?? []));
    const invited = rows.flatMap((row) => (row.dealId ? (attended.get(row.id)?.customer?.email ?? []) : []));
    const addresses = await visibleAddresses(tx, actor, invited);
    return rows.map((row) => ({ row, names, addresses, ...(attended.get(row.id) ?? { members: [], customer: null }) }));
  }

  private async one(tx: Transaction, actor: ActorContext, row: Row): Promise<Known> {
    const [known] = await this.known(tx, actor, [row]);
    if (!known) throw new Error("A row that was read can be described.");
    return known;
  }

  private sees(actor: ActorContext, { row, members, names }: Known): boolean {
    const target = targetOf(row);
    return seesMeeting(actor.membershipId, { organizerMembershipId: row.organizerMembershipId, attendees: members }, target !== null && names.visible(target));
  }

  private async visible(tx: Transaction, actor: ActorContext, row: Row | undefined): Promise<Known> {
    if (!row) throw notFound();
    const known = await this.one(tx, actor, row);
    if (!this.sees(actor, known)) throw notFound();
    return known;
  }

  private async lock(tx: Transaction, caller: ActorContext, meetingId: string): Promise<Known> {
    const [row] = await tx
      .select()
      .from(meetings)
      .where(and(eq(meetings.workspaceId, caller.workspaceId), eq(meetings.id, meetingId)))
      .for("update");
    return this.visible(tx, caller, row);
  }

  private assertChangeable(row: Row, input: UpdateMeetingInput) {
    if (row.status !== "SCHEDULED") throw ended();
    if (row.version !== input.expectedVersion) throw versionConflict(row);
  }

  /**
   * Locks the members whose time the change takes, which comes before the lock on the meeting. Who attends is read
   * without a lock: if that changes meanwhile, so does the version, and the change is refused.
   */
  private async holdTime(tx: Transaction, caller: ActorContext, meetingId: string, input: UpdateMeetingInput) {
    if (!input.startsAt && !input.attendeeMembershipIds) return;
    const [row] = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, caller.workspaceId), eq(meetings.id, meetingId)));
    const { members, row: seen } = await this.visible(tx, caller, row);
    this.assertChangeable(seen, input);
    const taken = timeTakenOf(members, input);
    await this.assertMembers(tx, caller, attendeeChanges(members, taken).added);
    await lockHosts(tx, taken);
  }

  /** In one order, so two requests that share attendees never wait for each other. */
  private async assertMembers(tx: Transaction, caller: ActorContext, ids: readonly string[]) {
    for (const id of [...ids].sort()) await assertActiveMember(tx, caller, id);
  }

  /** What `meeting.updated` records. Notes are recorded as changed, without their text. */
  private changes(row: Row, next: Pick<Row, "title" | "timeZone" | "location" | "notes" | "reminderMinutes">, people: { added: string[]; removed: string[] }, invited: boolean) {
    const changes: Record<string, unknown> = {};
    for (const field of ["title", "timeZone", "location", "reminderMinutes"] as const) {
      if (next[field] !== row[field]) changes[field] = { old: row[field], new: next[field] };
    }
    if (next.notes !== row.notes) changes.notes = { changed: true };
    if (people.added.length > 0) changes.addedMembershipIds = people.added;
    if (people.removed.length > 0) changes.removedMembershipIds = people.removed;
    if (invited) changes.customerInvited = true;
    return changes;
  }

  /**
   * Where to write to the customer: the linked lead or contact, or the deal's primary contact, as the caller sees them.
   * Never an address the caller types, so Folio's mail cannot be used to write to just anyone.
   */
  private async customerAddress(tx: Transaction, caller: ActorContext, target: LinkedRecord | null, endsAt: Date, now: Date) {
    if (!target) throw invalidField("inviteCustomer", "This meeting is not about a lead, contact or deal.");
    if (endsAt <= now) throw invalidField("inviteCustomer", "This meeting is already over.");
    if (!(await describeTargets(tx, caller, [target])).visible(target)) throw invalidField("inviteCustomer", "You can't see the customer of this meeting.");
    const contactId = target.type === "contact" ? target.id : target.type === "deal" ? await primaryContactOf(tx, caller, target.id) : null;
    const person = target.type === "lead" ? await leadAddress(tx, caller, target.id) : contactId ? await contactAddress(tx, caller, contactId) : null;
    if (!person?.email) {
      throw invalidField("inviteCustomer", target.type === "deal" ? "This deal has no primary contact with an email address you can see." : "This customer has no email address.");
    }
    return { email: person.email, name: person.name };
  }

  private async invite(tx: Transaction, caller: ActorContext, meetingId: string, { email, name }: { email: string; name: string | null }) {
    await tx.insert(meetingAttendees).values({ workspaceId: caller.workspaceId, meetingId, email, name, inviteSequence: 0 });
    await requestCustomerMail(tx, { meetingId, kind: "INVITED", sequence: 0 }, caller.membershipId);
  }

  /** A later email to the invited customer. A meeting that is over is history, and nobody is told of a change to it. */
  private async tell(tx: Transaction, caller: ActorContext, row: Row, customer: Customer, kind: CustomerMailKind, now: Date) {
    if (row.endsAt <= now) return;
    const sequence = customer.sequence + 1;
    await tx.update(meetingAttendees).set({ inviteSequence: sequence }).where(and(eq(meetingAttendees.workspaceId, row.workspaceId), eq(meetingAttendees.id, customer.id)));
    await requestCustomerMail(tx, { meetingId: row.id, kind, sequence }, caller.membershipId);
  }

  private touchesInvitation(input: UpdateMeetingInput): boolean {
    return [input.title, input.startsAt, input.timeZone, input.location].some((value) => value !== undefined);
  }

  /** Read before the change, because the limit is asked of Redis and no transaction waits for that. */
  private hasCustomer(actor: ActorContext, meetingId: string): Promise<boolean> {
    return this.run(actor, async (tx) => {
      const [customer] = await tx
        .select({ id: meetingAttendees.id })
        .from(meetingAttendees)
        .where(and(eq(meetingAttendees.workspaceId, actor.workspaceId), eq(meetingAttendees.meetingId, meetingId), isNotNull(meetingAttendees.email)));
      return Boolean(customer);
    });
  }

  private async limitCustomerMail(actor: ActorContext, res: Response) {
    await this.limiter.limit(res, { name: "meeting-mail-workspace", key: `calendar:customer-mail:workspace:${actor.workspaceId}`, ...CUSTOMER_MAIL, failClosed: true });
    await this.limiter.limit(res, { name: "meeting-mail-member", key: `calendar:customer-mail:member:${actor.membershipId}`, ...CUSTOMER_MAIL, failClosed: true });
  }

  private async views(actor: ActorContext, known: readonly Known[]): Promise<Meeting[]> {
    const people = await this.directory.describeMembers(actor, [...new Set(known.flatMap(({ row, members }) => [row.organizerMembershipId, ...members]))]);
    const nameOf = (id: string) => people.get(id)?.name ?? "Unknown";
    return known.map(({ row, members, customer, names, addresses }): Meeting => {
      const target = targetOf(row);
      const targetName = target && names.nameOf(target);
      return {
        id: row.id,
        title: row.title,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        timeZone: row.timeZone,
        location: row.location,
        notes: row.notes,
        status: row.status,
        target,
        targetName,
        organizerMembershipId: row.organizerMembershipId,
        organizerName: nameOf(row.organizerMembershipId),
        attendees: members
          .map((membershipId) => ({ membershipId, name: nameOf(membershipId) }))
          .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.membershipId.localeCompare(b.membershipId)),
        customer: shownCustomer(customer, target, { seesRecord: targetName !== null, addresses }),
        reminderMinutes: row.reminderMinutes,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  private async single(actor: ActorContext, known: Known): Promise<{ data: Meeting }> {
    const [data] = await this.views(actor, [known]);
    if (!data) throw new Error("A meeting that was read can be shown.");
    return { data };
  }
}
