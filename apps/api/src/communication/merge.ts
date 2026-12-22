import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { conversationLinks as links } from "@folio/database/schema/communication";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { MergeParticipants, type MergeMove, type MergeParticipant } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/**
 * A merged contact's or company's conversations follow it to the survivor (Customers BR-CUS-024), so whoever sees the
 * survivor sees them. A conversation linked to both keeps the survivor's link; the other is removed and remembered.
 */
@Injectable()
export class CommunicationMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    for (const impl of [linkMerge("CONTACT"), linkMerge("COMPANY")]) this.participants.register(MergeParticipants, { name: impl.name, impl });
  }
}

/** The removed link of a conversation that was linked to both records, for undo. */
interface Removed {
  conversationId: string;
  origin: "AUTO" | "MANUAL";
  createdByMembershipId: string | null;
  createdAt: string;
}

function linkMerge(entity: "CONTACT" | "COMPANY"): MergeParticipant {
  const column = entity === "CONTACT" ? links.contactId : links.companyId;
  const to = (id: string) => (entity === "CONTACT" ? { contactId: id } : { companyId: id });
  const removedOf = (move: MergeMove) => (move.detail?.removed ?? null) as Removed | null;
  return {
    name: entity === "CONTACT" ? "communication.contact-conversations" : "communication.company-conversations",
    entity,
    records: "CONVERSATIONS",
    async count(tx, target) {
      const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(links)
        .where(and(eq(links.workspaceId, target.workspaceId), eq(column, target.loserId)));
      return row?.count ?? 0;
    },
    async repoint(tx, target, cursor, limit) {
      const rows = await tx
        .select()
        .from(links)
        .where(and(eq(links.workspaceId, target.workspaceId), eq(column, target.loserId), cursor ? gt(links.id, cursor) : undefined))
        .orderBy(asc(links.id))
        .limit(limit)
        .for("update");
      if (rows.length === 0) return { moved: [], next: null };
      const both = new Set(
        (
          await tx
            .select({ conversationId: links.conversationId })
            .from(links)
            .where(and(eq(links.workspaceId, target.workspaceId), eq(column, target.survivorId), inArray(links.conversationId, rows.map((row) => row.conversationId))))
        ).map((row) => row.conversationId),
      );
      const [gone, kept] = [rows.filter((row) => both.has(row.conversationId)), rows.filter((row) => !both.has(row.conversationId))];
      const among = (ids: string[]) => and(eq(links.workspaceId, target.workspaceId), inArray(links.id, ids));
      if (gone.length) await tx.delete(links).where(among(gone.map((row) => row.id)));
      if (kept.length) await tx.update(links).set(to(target.survivorId)).where(among(kept.map((row) => row.id)));
      const moved = rows.map((row): MergeMove => {
        const removed: Removed = { conversationId: row.conversationId, origin: row.origin, createdByMembershipId: row.createdByMembershipId, createdAt: row.createdAt.toISOString() };
        return { rowId: row.id, version: null, detail: both.has(row.conversationId) ? { removed } : null };
      });
      return { moved, next: rows.length < limit ? null : (rows.at(-1)?.id ?? null) };
    },
    async unchanged(tx, target, moves) {
      for (const move of moves) {
        const removed = removedOf(move);
        const [row] = await tx
          .select({ id: links.id })
          .from(links)
          .where(and(eq(links.workspaceId, target.workspaceId), eq(column, target.survivorId), removed ? eq(links.conversationId, removed.conversationId) : eq(links.id, move.rowId)));
        if (!row) return false;
      }
      return true;
    },
    async restore(tx, target, moves) {
      for (const move of moves) {
        const removed = removedOf(move);
        if (removed) {
          await tx.insert(links).values({ ...removed, id: move.rowId, workspaceId: target.workspaceId, createdAt: new Date(removed.createdAt), ...to(target.loserId) });
        } else {
          await tx.update(links).set(to(target.loserId)).where(and(eq(links.workspaceId, target.workspaceId), eq(links.id, move.rowId)));
        }
      }
    },
  };
}
