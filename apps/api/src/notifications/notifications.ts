import { Inject, Injectable } from "@nestjs/common";
import type { ListNotificationsQuery, MarkNotificationsReadInput, UpdateNotificationPreferencesInput } from "@folio/contracts/notifications";
import { mandatoryNotificationKinds, notificationKinds, notificationPreferences, notifications, type NotificationKind } from "@folio/database/schema/notifications";
import { and, desc, eq, getTableColumns, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { Database, NotificationSubjects, Participants, apiError, type DescribedSubject, type Transaction } from "../platform/public.js";
import { MemberDirectory, resolveActor, type ActorContext } from "../tenancy/public.js";
import type { NotificationItem, NotificationPreference } from "./types.js";

/** Unread rows looked at for the count; the bell shows "99+" well before this. */
const COUNT_WINDOW = 500;
const DEFAULT_LIMIT = 20;

type Row = typeof notifications.$inferSelect;
type PageRow = Row & { at: string };
const invalidCursor = () => apiError(400, "INVALID_INPUT", "Check the details and try again.", { cursor: "This page link is no longer valid. Start again." });

/**
 * A member's own notifications. Every statement runs with the member's user in the context, so the
 * recipient policy shows only their rows. Text is not stored: each row is composed at read time from its
 * subject as the reader may see it now, and a row whose subject they cannot see is left out and not counted (BR-NTF-003).
 */
@Injectable()
export class Notifications {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext, query: ListNotificationsQuery) {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const after = query.cursor ? decodeCursor(query.cursor, actor) : null;
    const { rows, described, unreadCount } = await this.run(actor, async (tx, reader) => {
      const conditions: SQL[] = [eq(notifications.workspaceId, reader.workspaceId), eq(notifications.recipientMembershipId, reader.membershipId)];
      if (query.unreadOnly === "true") conditions.push(isNull(notifications.readAt));
      if (query.since) conditions.push(gt(notifications.createdAt, new Date(query.since)));
      // The position keeps PostgreSQL's full precision: rows inside one millisecond are neither skipped nor repeated.
      if (after) conditions.push(sql`(${notifications.createdAt}, ${notifications.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`);
      const page = await tx
        .select({ ...getTableColumns(notifications), at: sql<string>`${notifications.createdAt}::text` })
        .from(notifications)
        .where(and(...conditions))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit + 1);
      return { rows: page, described: await this.describe(tx, reader, page.slice(0, limit)), unreadCount: await this.unread(tx, reader) };
    });
    const shown = rows.slice(0, limit).filter((row) => described.has(subjectKey(row)));
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    return {
      data: await this.compose(actor, shown, described),
      unreadCount,
      nextCursor: last ? encodeCursor(last, actor) : null,
    };
  }

  async markRead(actor: ActorContext, input: MarkNotificationsReadInput) {
    const unreadCount = await this.run(actor, async (tx, reader) => {
      const conditions: SQL[] = [eq(notifications.workspaceId, reader.workspaceId), eq(notifications.recipientMembershipId, reader.membershipId), isNull(notifications.readAt)];
      // Another member's or workspace's ID matches nothing and changes nothing.
      if ("ids" in input) conditions.push(inArray(notifications.id, input.ids.map((id) => id.toLowerCase())));
      await tx.update(notifications).set({ readAt: sql`statement_timestamp()` }).where(and(...conditions));
      return this.unread(tx, reader);
    });
    return { data: { unreadCount } };
  }

  async preferences(actor: ActorContext) {
    return { data: await this.run(actor, (tx, reader) => this.currentPreferences(tx, reader)) };
  }

  async updatePreferences(actor: ActorContext, input: UpdateNotificationPreferencesInput) {
    const locked = input.preferences.find((item) => !item.enabled && mandatoryNotificationKinds.includes(item.kind));
    if (locked) throw apiError(400, "KIND_MANDATORY", "This notification can't be turned off.", { preferences: `${locked.kind} is always on.` });
    return {
      data: await this.run(actor, async (tx, reader) => {
        for (const item of input.preferences) {
          await tx
            .insert(notificationPreferences)
            .values({ workspaceId: reader.workspaceId, membershipId: reader.membershipId, kind: item.kind, enabled: item.enabled })
            .onConflictDoUpdate({
              target: [notificationPreferences.workspaceId, notificationPreferences.membershipId, notificationPreferences.kind],
              set: { enabled: item.enabled },
            });
        }
        return this.currentPreferences(tx, reader);
      }),
    };
  }

  /** The member's unit of work: the user in the context for the recipient policy, and the actor as they are now. */
  private run<T>(actor: ActorContext, work: (tx: Transaction, reader: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId, userId: actor.userId }, async (tx) => {
      const reader = await resolveActor(tx, actor.userId, actor.workspaceId);
      return work(tx, reader);
    });
  }

  private async currentPreferences(tx: Transaction, reader: ActorContext): Promise<NotificationPreference[]> {
    const rows = await tx
      .select({ kind: notificationPreferences.kind, enabled: notificationPreferences.enabled })
      .from(notificationPreferences)
      .where(and(eq(notificationPreferences.workspaceId, reader.workspaceId), eq(notificationPreferences.membershipId, reader.membershipId)));
    const chosen = new Map(rows.map((row) => [row.kind, row.enabled]));
    return notificationKinds.map((kind) => {
      const mandatory = mandatoryNotificationKinds.includes(kind);
      return { kind, enabled: mandatory || (chosen.get(kind) ?? true), mandatory };
    });
  }

  /** The visible unread rows among the newest `COUNT_WINDOW`. */
  private async unread(tx: Transaction, reader: ActorContext) {
    const rows = await tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.workspaceId, reader.workspaceId), eq(notifications.recipientMembershipId, reader.membershipId), isNull(notifications.readAt)))
      .orderBy(desc(notifications.createdAt))
      .limit(COUNT_WINDOW);
    const described = await this.describe(tx, reader, rows);
    return rows.filter((row) => described.has(subjectKey(row))).length;
  }

  /** Each subject as the reader sees it now, keyed `type:id`; a subject without an owner or out of sight is absent. */
  private async describe(tx: Transaction, reader: ActorContext, rows: readonly Row[]) {
    const byType = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.subjectType || !row.subjectId) continue;
      const ids = byType.get(row.subjectType) ?? new Set<string>();
      ids.add(row.subjectId);
      byType.set(row.subjectType, ids);
    }
    const found = new Map<string, DescribedSubject>();
    const owners = this.participants.list(NotificationSubjects);
    for (const [type, ids] of byType) {
      const owner = owners.find((entry) => entry.impl.type === type)?.impl;
      if (!owner) continue;
      for (const subject of await owner.describe(tx, reader, [...ids])) found.set(`${type}:${subject.id}`, subject);
    }
    return found;
  }

  private async compose(actor: ActorContext, rows: readonly Row[], described: ReadonlyMap<string, DescribedSubject>): Promise<NotificationItem[]> {
    const memberIds = [...new Set(rows.flatMap((row) => (row.actorKind === "MEMBER" && row.actorId ? [row.actorId] : [])))];
    const names = await this.members.describeMembers(actor, memberIds);
    return rows.map((row) => {
      const subject = described.get(subjectKey(row)) as DescribedSubject;
      return {
        id: row.id,
        kind: row.kind as NotificationKind,
        subject: { type: row.subjectType as string, id: subject.id, title: subject.title, href: `/w/${row.workspaceId}${subject.href}` },
        actor: { kind: row.actorKind ?? "SYSTEM", name: row.actorKind === "MEMBER" && row.actorId ? (names.get(row.actorId)?.name ?? null) : null },
        itemCount: row.itemCount,
        createdAt: row.createdAt.toISOString(),
        readAt: row.readAt ? row.readAt.toISOString() : null,
      };
    });
  }
}

const subjectKey = (row: Pick<Row, "subjectType" | "subjectId">) => `${row.subjectType}:${row.subjectId}`;

/** An opaque position: the last row's time and ID, bound to the workspace and member it was issued to. */
function encodeCursor(row: PageRow, actor: ActorContext) {
  return Buffer.from(JSON.stringify({ w: actor.workspaceId, m: actor.membershipId, t: row.at, i: row.id })).toString("base64url");
}

function decodeCursor(raw: string, actor: ActorContext) {
  let value: { w?: unknown; m?: unknown; t?: unknown; i?: unknown };
  try {
    value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor();
  }
  const at = typeof value.t === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/.test(value.t) ? value.t : null;
  if (value.w !== actor.workspaceId || value.m !== actor.membershipId || !at || typeof value.i !== "string" || !/^[0-9a-f-]{36}$/.test(value.i)) {
    throw invalidCursor();
  }
  return { at, id: value.i };
}
