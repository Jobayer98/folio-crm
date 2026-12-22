import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { dealContacts, deals } from "@folio/database/schema/sales";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { MergeParticipants, columnMerge, type MergeMove, type MergeParticipant } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/**
 * Deals on a merged company and deal contacts on a merged contact move to the survivor (Customers BR-CUS-024). A deal
 * that already lists the survivor keeps one row: the loser's is removed and recorded, and its primary flag passes to the
 * survivor when the survivor's row was not primary.
 */
@Injectable()
export class SalesMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const company = columnMerge({
      name: "sales.deals",
      entity: "COMPANY",
      records: "DEALS",
      table: deals,
      id: deals.id,
      workspaceId: deals.workspaceId,
      column: deals.companyId,
      version: deals.version,
      updatedAt: deals.updatedAt,
    });
    for (const impl of [company, dealContactMerge]) this.participants.register(MergeParticipants, { name: impl.name, impl });
  }
}

interface Collapsed {
  collapsed: boolean;
  isPrimary?: boolean;
  relationshipLabel?: string | null;
  promoted?: boolean;
}

const pair = (workspaceId: string, dealId: string, contactId: string) =>
  and(eq(dealContacts.workspaceId, workspaceId), eq(dealContacts.dealId, dealId), eq(dealContacts.contactId, contactId));

const dealContactMerge: MergeParticipant = {
  name: "sales.deal-contacts",
  entity: "CONTACT",
  records: "DEAL_CONTACTS",
  async count(tx, target) {
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(dealContacts)
      .where(and(eq(dealContacts.workspaceId, target.workspaceId), eq(dealContacts.contactId, target.loserId)));
    return row?.count ?? 0;
  },
  async repoint(tx, target, cursor, limit) {
    const rows = await tx
      .select({ dealId: dealContacts.dealId, isPrimary: dealContacts.isPrimary, relationshipLabel: dealContacts.relationshipLabel })
      .from(dealContacts)
      .where(and(eq(dealContacts.workspaceId, target.workspaceId), eq(dealContacts.contactId, target.loserId), cursor ? gt(dealContacts.dealId, cursor) : undefined))
      .orderBy(asc(dealContacts.dealId))
      .limit(limit)
      .for("update");
    const moved: MergeMove[] = [];
    for (const row of rows) {
      const [kept] = await tx
        .select({ isPrimary: dealContacts.isPrimary })
        .from(dealContacts)
        .where(pair(target.workspaceId, row.dealId, target.survivorId))
        .for("update");
      if (kept) {
        // The deal lists both: one row stays. The loser's goes first, so the primary flag can pass on.
        await tx.delete(dealContacts).where(pair(target.workspaceId, row.dealId, target.loserId));
        const promoted = row.isPrimary && !kept.isPrimary;
        if (promoted) await tx.update(dealContacts).set({ isPrimary: true }).where(pair(target.workspaceId, row.dealId, target.survivorId));
        const detail: Collapsed = { collapsed: true, isPrimary: row.isPrimary, relationshipLabel: row.relationshipLabel, promoted };
        moved.push({ rowId: row.dealId, version: null, detail: { ...detail } });
      } else {
        await tx.update(dealContacts).set({ contactId: target.survivorId }).where(pair(target.workspaceId, row.dealId, target.loserId));
        moved.push({ rowId: row.dealId, version: null, detail: { collapsed: false } });
      }
    }
    return { moved, next: rows.length < limit ? null : (rows.at(-1)?.dealId ?? null) };
  },
  async unchanged(tx, target, moves) {
    for (const move of moves) {
      const detail = (move.detail ?? { collapsed: false }) as unknown as Collapsed;
      const [kept] = await tx.select({ isPrimary: dealContacts.isPrimary }).from(dealContacts).where(pair(target.workspaceId, move.rowId, target.survivorId));
      const [back] = await tx.select({ isPrimary: dealContacts.isPrimary }).from(dealContacts).where(pair(target.workspaceId, move.rowId, target.loserId));
      if (!kept || back) return false;
      if (detail.promoted && !kept.isPrimary) return false;
    }
    return true;
  },
  async restore(tx, target, moves) {
    for (const move of moves) {
      const detail = (move.detail ?? { collapsed: false }) as unknown as Collapsed;
      if (!detail.collapsed) {
        await tx.update(dealContacts).set({ contactId: target.loserId }).where(pair(target.workspaceId, move.rowId, target.survivorId));
        continue;
      }
      if (detail.promoted) await tx.update(dealContacts).set({ isPrimary: false }).where(pair(target.workspaceId, move.rowId, target.survivorId));
      await tx.insert(dealContacts).values({
        workspaceId: target.workspaceId,
        dealId: move.rowId,
        contactId: target.loserId,
        isPrimary: detail.isPrimary ?? false,
        relationshipLabel: detail.relationshipLabel ?? null,
      });
    }
  },
};
