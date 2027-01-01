import { availability, bookingAddresses, bookingLinks, bookingPages, busyBlocks, calendarEvents, calendarLinks, meetingAttendees, meetings } from "@folio/database/schema/calendar";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { OptionDefaultReferences } from "../customization/public.js";
import { describeTargets } from "../engagement/public.js";
import { ErasurePurgers, NotificationSubjects, Participants, deleteWorkspaceRows, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { BOOKING_SOURCE } from "./booking-pages.js";
import { seesMeeting, targetOf } from "./rules.js";

/** What Calendar adds to work that others lead: erasing a workspace, merging contacts and naming meetings in notifications. */
@Injectable()
export class CalendarParticipants implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "calendar.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [busyBlocks, calendarEvents, calendarLinks, bookingLinks, meetingAttendees, meetings, bookingPages, bookingAddresses, availability], workspaceId, limit) },
    });
    // While a page is published, who books there gets this lead source.
    this.participants.register(OptionDefaultReferences, {
      name: "calendar.booking-pages",
      impl: {
        purpose: "LEAD_SOURCE",
        count: async (tx, workspaceId, key) => (key === BOOKING_SOURCE.key ? tx.$count(bookingPages, and(eq(bookingPages.workspaceId, workspaceId), eq(bookingPages.active, true))) : 0),
      },
    });
    // The meetings about a merged contact move to the survivor. An invited customer keeps the address they were invited at.
    const merge = columnMerge({
      name: "calendar.contact-meetings",
      entity: "CONTACT",
      records: "MEETINGS",
      table: meetings,
      id: meetings.id,
      workspaceId: meetings.workspaceId,
      column: meetings.contactId,
      version: meetings.version,
      updatedAt: meetings.updatedAt,
    });
    this.participants.register(MergeParticipants, { name: merge.name, impl: merge });
    this.participants.register(NotificationSubjects, {
      name: "calendar.meeting",
      impl: { type: "meeting", describe: (tx: Transaction, reader: ActorContext, ids: readonly string[]) => this.describe(tx, reader, ids) },
    });
  }

  /** Only the meetings the reader sees now (BR-CAL-002). */
  private async describe(tx: Transaction, reader: ActorContext, ids: readonly string[]) {
    if (ids.length === 0) return [];
    const rows = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, reader.workspaceId), inArray(meetings.id, [...ids])));
    const attended = await tx
      .select({ meetingId: meetingAttendees.meetingId })
      .from(meetingAttendees)
      .where(and(eq(meetingAttendees.workspaceId, reader.workspaceId), eq(meetingAttendees.membershipId, reader.membershipId), inArray(meetingAttendees.meetingId, [...ids])));
    const mine = new Set(attended.map(({ meetingId }) => meetingId));
    const names = await describeTargets(tx, reader, rows.flatMap((row) => targetOf(row) ?? []));
    return rows
      .filter((row) => {
        const target = targetOf(row);
        const attendees = mine.has(row.id) ? [reader.membershipId] : [];
        return seesMeeting(reader.membershipId, { organizerMembershipId: row.organizerMembershipId, attendees }, target !== null && names.visible(target));
      })
      .map((row) => ({ id: row.id, title: row.title, href: `/calendar?meeting=${row.id}` }));
  }
}
