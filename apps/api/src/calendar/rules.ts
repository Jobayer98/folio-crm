import type { MeetingOutcome, MeetingStatus, MeetingTargetType } from "@folio/contracts/calendar";

// Calendar's decisions, without the database, the clock or the queue: each takes what it needs and says what follows.

const MINUTE = 60_000;

export interface LinkedRecord {
  type: MeetingTargetType;
  id: string;
}
export interface TargetColumns {
  leadId: string | null;
  contactId: string | null;
  dealId: string | null;
}

/** The one record a meeting is about, or null. */
export function targetOf(row: TargetColumns): LinkedRecord | null {
  if (row.leadId) return { type: "lead", id: row.leadId };
  if (row.contactId) return { type: "contact", id: row.contactId };
  return row.dealId ? { type: "deal", id: row.dealId } : null;
}

export function targetColumns(target: LinkedRecord | undefined): TargetColumns {
  return {
    leadId: target?.type === "lead" ? target.id : null,
    contactId: target?.type === "contact" ? target.id : null,
    dealId: target?.type === "deal" ? target.id : null,
  };
}

/** BR-CAL-002: a meeting is seen by who attends or planned it and by who can see the record it is about. */
export function seesMeeting(membershipId: string, meeting: { organizerMembershipId: string; attendees: readonly string[] }, seesRecord: boolean): boolean {
  return seesRecord || meeting.organizerMembershipId === membershipId || meeting.attendees.includes(membershipId);
}

/**
 * BR-CAL-002: the invited customer as one reader may know them. Nothing without the record. Seeing a deal is not seeing
 * its contacts, so there the reader learns that someone is invited, and who only when they can see a contact with that
 * address.
 */
export function shownCustomer(
  customer: { name: string | null; email: string } | null,
  target: LinkedRecord | null,
  reader: { seesRecord: boolean; addresses: ReadonlySet<string> },
): { name: string | null; email: string | null } | null {
  if (!customer || !target || !reader.seesRecord) return null;
  if (target.type === "deal" && !reader.addresses.has(customer.email)) return { name: null, email: null };
  return { name: customer.name, email: customer.email };
}

/**
 * BR-CAL-002: a hidden meeting as busy time of the members asked about, and nothing else. A canceled one takes no time.
 * Naming the other attendees would tell who meets whom, so only the members asked about appear.
 */
export function busyTimes(meeting: { status: MeetingStatus; startsAt: Date; endsAt: Date; attendees: readonly string[] }, asked: ReadonlySet<string>) {
  if (meeting.status === "CANCELED") return [];
  return meeting.attendees
    .filter((membershipId) => asked.has(membershipId))
    .map((membershipId) => ({ membershipId, startsAt: meeting.startsAt.toISOString(), endsAt: meeting.endsAt.toISOString() }));
}

/**
 * BR-CAL-003. `same`: it already ended that way, so nothing happens and nothing is logged twice. `closed`: it ended
 * another way. `not-over`: whether someone came is only known once the meeting is over.
 */
export function outcomeStep(meeting: { status: MeetingStatus; endsAt: Date }, outcome: MeetingOutcome, now: Date): "set" | "same" | "closed" | "not-over" {
  if (meeting.status === outcome) return "same";
  if (meeting.status !== "SCHEDULED") return "closed";
  return outcome !== "CANCELED" && meeting.endsAt > now ? "not-over" : "set";
}

export interface ReminderState {
  startsAt: Date;
  reminderMinutes: number;
  remindAt: Date | null;
  reminderGeneration: number;
  reminderDoneAt: Date | null;
}

/** BR-CAL-004: when attendees are reminded, or null for a meeting that has begun. */
export const remindAt = (startsAt: Date, minutes: number, now: Date): Date | null => (startsAt > now ? new Date(startsAt.getTime() - minutes * MINUTE) : null);

/**
 * BR-CAL-004: the reminder after a change of the start or of the minutes before it. Null when nothing is planned anew:
 * neither changed, or attendees were already reminded of this start.
 */
export function movedReminder(current: ReminderState, next: { startsAt: Date; reminderMinutes: number }, now: Date): Pick<ReminderState, "remindAt" | "reminderGeneration" | "reminderDoneAt"> | null {
  const sameStart = next.startsAt.getTime() === current.startsAt.getTime();
  if (sameStart && (next.reminderMinutes === current.reminderMinutes || current.reminderDoneAt)) return null;
  return { remindAt: remindAt(next.startsAt, next.reminderMinutes, now), reminderGeneration: current.reminderGeneration + 1, reminderDoneAt: null };
}

/**
 * What a reminder's job does when it runs. `drop`: the meeting moved, ended otherwise or was already told. `settle`: it
 * is over, so a reminder is of no use. `early`: the queue's clock is ahead. `wait`: nobody can open the calendar now.
 */
export function reminderStep(
  meeting: ReminderState & { status: MeetingStatus; endsAt: Date },
  job: { generation: number; now: Date; open: boolean },
): "send" | "settle" | "early" | "wait" | "drop" {
  if (meeting.status !== "SCHEDULED" || meeting.reminderDoneAt || !meeting.remindAt || meeting.reminderGeneration !== job.generation) return "drop";
  if (meeting.remindAt > job.now) return "early";
  if (meeting.endsAt <= job.now) return "settle";
  return job.open ? "send" : "wait";
}

export interface ToldFacts {
  title: string;
  startsAt: Date;
  endsAt: Date;
  timeZone: string;
  location: string | null;
}

/** Whether an invited customer hears of a change: only of what their invitation says, never of notes or attendees. */
export const customerHears = (before: ToldFacts, after: ToldFacts): boolean =>
  before.title !== after.title ||
  before.startsAt.getTime() !== after.startsAt.getTime() ||
  before.endsAt.getTime() !== after.endsAt.getTime() ||
  before.timeZone !== after.timeZone ||
  before.location !== after.location;

/** BR-CAL-007: whose time a change takes: everyone who attends at a new time, otherwise only who joins. */
export const timeTakenOf = (current: readonly string[], input: { startsAt?: string | undefined; attendeeMembershipIds?: readonly string[] | undefined }): string[] => {
  const next = input.attendeeMembershipIds ?? current;
  return input.startsAt ? [...next] : attendeeChanges(current, next).added;
};

/** Who joins and who leaves when the attendees become `next`. */
export function attendeeChanges(current: readonly string[], next: readonly string[]) {
  return { added: next.filter((id) => !current.includes(id)), removed: current.filter((id) => !next.includes(id)) };
}
