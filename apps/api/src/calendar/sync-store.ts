import { randomUUID } from "node:crypto";
import { availability, busyBlocks, calendarEvents as events, calendarLinks as links, meetingAttendees, meetings } from "@folio/database/schema/calendar";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, exists, gt, inArray, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { connectionStates } from "../integrations/public.js";
import { Database, type Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import type { BusySpan } from "./providers.js";
import { pushStep, storedBusy } from "./sync-rules.js";

const BATCH = 20;
const ROWS = 500;

export type Link = typeof links.$inferSelect;
type Pushed = typeof events.$inferSelect;
/** Why a sync stopped, as its owner sees it. */
export type SyncError = "GRANT_REFUSED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_DISABLED" | "NO_ADAPTER";

/** What a calendar sync reads and writes. Each call is a transaction of its own, unless it is given one. */
@Injectable()
export class SyncStore {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Every linked calendar of every workspace. */
  active() {
    return this.database.run({ systemJob: "calendar-sync" }, (tx) => tx.select({ id: links.id, workspaceId: links.workspaceId }).from(links).where(eq(links.status, "ACTIVE")));
  }

  linksOf(tx: Transaction, workspaceId: string, membershipIds: readonly string[]) {
    return tx
      .select({ id: links.id })
      .from(links)
      .where(and(eq(links.workspaceId, workspaceId), inArray(links.membershipId, [...new Set(membershipIds)]), eq(links.status, "ACTIVE")));
  }

  async linkOf(tx: Transaction, workspaceId: string, connectionId: string) {
    const [link] = await tx.select({ id: links.id, status: links.status }).from(links).where(and(eq(links.workspaceId, workspaceId), eq(links.connectionId, connectionId)));
    return link;
  }

  /** A linked calendar with its connection and the zone its member's days are in, or undefined once it is disconnected. */
  load(workspaceId: string, linkId: string) {
    return this.database.run({ workspaceId }, async (tx) => {
      const link = await activeLink(tx, workspaceId, linkId);
      if (!link) return undefined;
      const connection = (await connectionStates(tx, workspaceId, [link.connectionId])).get(link.connectionId);
      const [hours] = await tx
        .select({ timeZone: availability.timeZone })
        .from(availability)
        .where(and(eq(availability.workspaceId, workspaceId), eq(availability.membershipId, link.membershipId)))
        .limit(1);
      return { link, connection, timeZone: hours?.timeZone ?? (await workspaceSettings(tx, workspaceId)).timezone };
    });
  }

  /** The next meetings whose event is missing, out of date or no longer wanted, soonest first. */
  due(link: Link): Promise<string[]> {
    return this.database.run({ workspaceId: link.workspaceId }, async (tx) => {
      const attends = tx
        .select({ one: sql`1` })
        .from(meetingAttendees)
        .where(and(eq(meetingAttendees.workspaceId, link.workspaceId), eq(meetingAttendees.meetingId, meetings.id), eq(meetingAttendees.membershipId, link.membershipId)));
      const rows = await tx
        .select({ id: meetings.id })
        .from(meetings)
        .leftJoin(events, and(eq(events.workspaceId, meetings.workspaceId), eq(events.meetingId, meetings.id), eq(events.linkId, link.id)))
        .where(
          and(
            eq(meetings.workspaceId, link.workspaceId),
            or(
              and(isNull(events.id), gt(meetings.endsAt, sql`statement_timestamp()`), ne(meetings.status, "CANCELED"), exists(attends)),
              and(isNotNull(events.id), or(ne(events.meetingVersion, meetings.version), eq(meetings.status, "CANCELED"), notExists(attends))),
            ),
          ),
        )
        .orderBy(asc(meetings.startsAt), asc(meetings.id))
        .limit(BATCH);
      return rows.map(({ id }) => id);
    });
  }

  /** What the calendar needs for one meeting, as both are now. Undefined when it was disconnected meanwhile. */
  plan(link: Link, meetingId: string) {
    return this.database.run({ workspaceId: link.workspaceId }, async (tx) => {
      if (!(await activeLink(tx, link.workspaceId, link.id))) return undefined;
      const [meeting] = await tx.select().from(meetings).where(and(eq(meetings.workspaceId, link.workspaceId), eq(meetings.id, meetingId)));
      if (!meeting) return { step: "none" as const };
      const [attends] = await tx
        .select({ id: meetingAttendees.id })
        .from(meetingAttendees)
        .where(and(eq(meetingAttendees.workspaceId, link.workspaceId), eq(meetingAttendees.meetingId, meetingId), eq(meetingAttendees.membershipId, link.membershipId)));
      const [known] = await tx.select().from(events).where(and(eq(events.workspaceId, link.workspaceId), eq(events.linkId, link.id), eq(events.meetingId, meetingId)));
      const step = pushStep(meeting, Boolean(attends), known ?? null, new Date());
      // The row comes before the event, so an attempt whose answer is lost is known and repeated under the same name.
      const row = known ?? (step === "create" ? (await tx.insert(events).values({ workspaceId: link.workspaceId, linkId: link.id, meetingId }).returning())[0] : undefined);
      return { step, meeting, row };
    });
  }

  /** The calendar Folio made is gone, and its events with it. */
  calendarGone(link: Link) {
    return this.database.run({ workspaceId: link.workspaceId }, async (tx) => {
      await tx.update(links).set({ externalCalendarId: null }).where(ofLink(link));
      await tx.delete(events).where(and(eq(events.workspaceId, link.workspaceId), eq(events.linkId, link.id)));
    });
  }

  async forget(row: Pushed): Promise<true> {
    await this.database.run({ workspaceId: row.workspaceId }, (tx) => tx.delete(events).where(and(eq(events.workspaceId, row.workspaceId), eq(events.id, row.id))));
    return true;
  }

  async mark(row: Pushed, values: { externalId: string; meetingVersion: number }): Promise<true> {
    await this.database.run({ workspaceId: row.workspaceId }, (tx) => tx.update(events).set(values).where(and(eq(events.workspaceId, row.workspaceId), eq(events.id, row.id))));
    return true;
  }

  /** The calendar holds no event for this version of the meeting. The next attempt gets a new name: the old one may be spent. */
  async refused(row: Pushed, meetingVersion: number): Promise<true> {
    await this.database.run({ workspaceId: row.workspaceId }, (tx) =>
      tx.update(events).set({ id: randomUUID(), externalId: null, meetingVersion }).where(and(eq(events.workspaceId, row.workspaceId), eq(events.id, row.id))),
    );
    return true;
  }

  change(link: Link, values: Partial<Pick<Link, "watchExpiresAt" | "externalCalendarId">>) {
    return this.database.run({ workspaceId: link.workspaceId }, (tx) => tx.update(links).set(values).where(ofLink(link)));
  }

  /** Replaces the calendar's busy times, unless it was disconnected while they were read. */
  saveBusy(link: Link, window: { from: Date; to: Date }, spans: readonly BusySpan[]) {
    const { workspaceId, membershipId } = link;
    return this.database.run({ workspaceId }, async (tx) => {
      if (!(await activeLink(tx, workspaceId, link.id, true))) return;
      const own = await tx
        .select({ externalId: events.externalId })
        .from(events)
        .innerJoin(meetings, and(eq(meetings.workspaceId, events.workspaceId), eq(meetings.id, events.meetingId)))
        .where(and(eq(events.workspaceId, workspaceId), eq(events.linkId, link.id), gt(meetings.endsAt, window.from)));
      const blocks = storedBusy(spans, new Set(own.flatMap(({ externalId }) => externalId ?? [])), window);
      await tx.delete(busyBlocks).where(and(eq(busyBlocks.workspaceId, workspaceId), eq(busyBlocks.linkId, link.id)));
      for (let at = 0; at < blocks.length; at += ROWS) await tx.insert(busyBlocks).values(blocks.slice(at, at + ROWS).map((block) => ({ workspaceId, linkId: link.id, membershipId, ...block })));
      const [refused] = await tx
        .select({ id: events.id })
        .from(events)
        .innerJoin(meetings, and(eq(meetings.workspaceId, events.workspaceId), eq(meetings.id, events.meetingId)))
        // Once the meeting is over, its missing event is no longer worth a warning.
        .where(and(eq(events.workspaceId, workspaceId), eq(events.linkId, link.id), isNull(events.externalId), gt(events.meetingVersion, 0), gt(meetings.endsAt, window.from)))
        .limit(1);
      await tx
        .update(links)
        .set({ lastSuccessAt: sql`statement_timestamp()`, failures: 0, lastErrorCode: refused ? "EVENT_REFUSED" : null, updatedAt: sql`statement_timestamp()` })
        .where(ofLink(link));
    });
  }

  /** Records why the sync stopped, and returns how many have failed in a row. */
  async failed(link: Link, code: SyncError): Promise<number> {
    const [row] = await this.database.run({ workspaceId: link.workspaceId }, (tx) =>
      tx
        .update(links)
        .set({ lastErrorCode: code, lastErrorAt: sql`statement_timestamp()`, failures: sql`least(${links.failures} + 1, 1000)`, updatedAt: sql`statement_timestamp()` })
        .where(ofLink(link))
        .returning({ failures: links.failures }),
    );
    return row?.failures ?? 1;
  }

  /** Passed busy times of calendars that no longer sync. The purge's own setting limits what it sees to passed ones. */
  purge(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const key = sql`(${busyBlocks.workspaceId}, ${busyBlocks.linkId}, ${busyBlocks.startsAt})`;
      const passed = tx.select({ workspaceId: busyBlocks.workspaceId, linkId: busyBlocks.linkId, startsAt: busyBlocks.startsAt }).from(busyBlocks).limit(limit);
      return (await tx.delete(busyBlocks).where(sql`${key} in ${passed}`)).rowCount ?? 0;
    });
  }
}

const ofLink = (link: { workspaceId: string; id: string }) => and(eq(links.workspaceId, link.workspaceId), eq(links.id, link.id));

async function activeLink(tx: Transaction, workspaceId: string, id: string, lock = false): Promise<Link | undefined> {
  const query = tx.select().from(links).where(and(ofLink({ workspaceId, id }), eq(links.status, "ACTIVE")));
  const [row] = await (lock ? query.for("update") : query);
  return row;
}
