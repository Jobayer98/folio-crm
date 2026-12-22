import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { leads } from "@folio/database/schema/leads";
import { and, eq } from "drizzle-orm";
import { Participants, type Transaction } from "../platform/public.js";
import { ShareParticipants, type ShareableRecord } from "../tenancy/public.js";

/** Lets Tenancy share leads (BR-TEN-037): locks the row and reports its owner, never its fields. */
@Injectable()
export class LeadShares implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ShareParticipants, {
      name: "leads.leads",
      impl: {
        entity: "LEAD",
        lock: async (tx: Transaction, workspaceId: string, recordId: string): Promise<ShareableRecord | null> => {
          const [row] = await tx
            .select({ owner: leads.ownerMembershipId, archivedAt: leads.archivedAt, status: leads.status })
            .from(leads)
            .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, recordId)))
            .for("share");
          // A converted lead has ended its shares, like an archived one.
          return row ? { ownerMembershipId: row.owner, closed: row.archivedAt !== null || row.status === "CONVERTED" } : null;
        },
      },
    });
  }
}