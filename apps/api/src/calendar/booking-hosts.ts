import { bookingLimits } from "@folio/contracts/booking";
import { maxMeetingMinutes, type WorkingHours } from "@folio/contracts/calendar";
import { availability, busyBlocks, meetingAttendees, meetings, type StoredBookingType, type bookingPages } from "@folio/database/schema/calendar";
import { and, eq, gt, inArray, isNotNull, lt, max, ne, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { membersOfTeam, membersWithPermission } from "../tenancy/public.js";
import type { HostCalendar, Taken } from "./slots.js";

export type BookingPageRow = typeof bookingPages.$inferSelect;
export type Owner = Pick<BookingPageRow, "workspaceId" | "ownerMembershipId" | "ownerTeamId">;

const MINUTE = 60_000;

/** Who takes a page's bookings now: its member, or the members of its team. Only active ones who may have meetings. */
export async function hostsOf(tx: Transaction, page: Owner): Promise<string[]> {
  const owners = page.ownerTeamId ? await membersOfTeam(tx, page.workspaceId, page.ownerTeamId) : page.ownerMembershipId ? [page.ownerMembershipId] : [];
  if (owners.length === 0) return [];
  const able = new Set(await membersWithPermission(tx, page.workspaceId, "meetings.write"));
  return owners.filter((id) => able.has(id)).sort();
}

/** Which of the members have set working hours. */
export async function withHours(tx: Transaction, workspaceId: string, members: readonly string[]): Promise<Set<string>> {
  if (members.length === 0) return new Set();
  const rows = await tx
    .selectDistinct({ id: availability.membershipId })
    .from(availability)
    .where(and(eq(availability.workspaceId, workspaceId), inArray(availability.membershipId, [...members])));
  return new Set(rows.map(({ id }) => id));
}

/**
 * The members' working hours and what they are busy with between two times: their meetings and what their own linked
 * calendars hold. Members without working hours are left out. `except`: a meeting that is about to move.
 */
export async function hostCalendars(tx: Transaction, workspaceId: string, members: readonly string[], range: { from: number; to: number }, except?: string): Promise<Map<string, HostCalendar>> {
  const found = new Map<string, { timeZone: string; hours: WorkingHours[]; taken: Taken[] }>();
  if (members.length === 0) return found;
  const hours = await tx.select().from(availability).where(and(eq(availability.workspaceId, workspaceId), inArray(availability.membershipId, [...members])));
  for (const { membershipId, timeZone, weekday, startMinute, endMinute } of hours) {
    const host = found.get(membershipId) ?? { timeZone, hours: [], taken: [] };
    host.hours.push({ weekday, startMinute, endMinute });
    found.set(membershipId, host);
  }
  const hosts = [...found.keys()];
  if (hosts.length === 0) return found;
  // The longest meeting and its free time after the last start still count, as do buffers before the first.
  const from = new Date(range.from - bookingLimits.buffer * MINUTE);
  const to = new Date(range.to + (maxMeetingMinutes + bookingLimits.buffer) * MINUTE);
  const planned = await tx
    .select({ member: meetingAttendees.membershipId, startsAt: meetings.startsAt, endsAt: meetings.endsAt, bufferBefore: meetings.bufferBeforeMinutes, bufferAfter: meetings.bufferAfterMinutes })
    .from(meetings)
    .innerJoin(meetingAttendees, and(eq(meetingAttendees.workspaceId, meetings.workspaceId), eq(meetingAttendees.meetingId, meetings.id)))
    .where(
      and(
        eq(meetings.workspaceId, workspaceId),
        ne(meetings.status, "CANCELED"),
        inArray(meetingAttendees.membershipId, hosts),
        lt(meetings.startsAt, to),
        // No meeting is longer, so the index on the start bounds the read.
        gt(meetings.startsAt, new Date(from.getTime() - (maxMeetingMinutes + 1) * MINUTE)),
        gt(meetings.endsAt, from),
        except ? ne(meetings.id, except) : undefined,
      ),
    );
  for (const { member, startsAt, endsAt, bufferBefore, bufferAfter } of planned) {
    if (member) found.get(member)?.taken.push({ startsAt: startsAt.getTime(), endsAt: endsAt.getTime(), bufferBefore, bufferAfter });
  }
  const outside = await tx
    .select({ member: busyBlocks.membershipId, startsAt: busyBlocks.startsAt, endsAt: busyBlocks.endsAt })
    .from(busyBlocks)
    .where(and(eq(busyBlocks.workspaceId, workspaceId), inArray(busyBlocks.membershipId, hosts), lt(busyBlocks.startsAt, to), gt(busyBlocks.endsAt, from)));
  for (const { member, startsAt, endsAt } of outside) found.get(member)?.taken.push({ startsAt: startsAt.getTime(), endsAt: endsAt.getTime(), bufferBefore: 0, bufferAfter: 0 });
  return found;
}

/**
 * BR-CAL-007: held until the unit of work ends, so that whatever takes the same member's time runs one after another and
 * a visitor's booking sees the meeting before it. In one order, so two that share members never wait for each other.
 * Take it before the lock on a meeting.
 */
export async function lockHosts(tx: Transaction, hosts: readonly string[]) {
  for (const id of [...hosts].sort()) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`calendar:booking:${id}`}, 0))`);
}

/** When each member last got a booking through the page. */
export async function lastBookings(tx: Transaction, page: Pick<BookingPageRow, "workspaceId" | "id">): Promise<Map<string, Date>> {
  const rows = await tx
    .select({ member: meetings.organizerMembershipId, at: max(meetings.createdAt) })
    .from(meetings)
    .where(and(eq(meetings.workspaceId, page.workspaceId), eq(meetings.bookingPageId, page.id), isNotNull(meetings.bookingPageId)))
    .groupBy(meetings.organizerMembershipId);
  return new Map(rows.flatMap(({ member, at }) => (at ? [[member, at] as const] : [])));
}

export const typeOf = (page: Pick<BookingPageRow, "meetingTypes">, typeId: string | null): StoredBookingType | undefined => page.meetingTypes.find(({ id }) => id === typeId);
