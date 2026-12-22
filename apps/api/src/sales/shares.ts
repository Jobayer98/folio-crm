import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { deals } from "@folio/database/schema/sales";
import { and, eq } from "drizzle-orm";
import { Participants, type Transaction } from "../platform/public.js";
import { ShareParticipants, type ShareableRecord } from "../tenancy/public.js";

/** Lets Tenancy share deals (BR-TEN-037): locks the row and reports its owner, never its fields. */
@Injectable()
export class DealShares implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ShareParticipants, {
      name: "sales.deals",
      impl: {
        entity: "DEAL",
        lock: async (tx: Transaction, workspaceId: string, recordId: string): Promise<ShareableRecord | null> => {
          const [row] = await tx
            .select({ owner: deals.ownerMembershipId, archivedAt: deals.archivedAt })
            .from(deals)
            .where(and(eq(deals.workspaceId, workspaceId), eq(deals.id, recordId)))
            .for("share");
          return row ? { ownerMembershipId: row.owner, closed: row.archivedAt !== null } : null;
        },
      },
    });
  }
}