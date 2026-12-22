import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, eq } from "drizzle-orm";
import { Participants, type Transaction } from "../platform/public.js";
import { ShareParticipants, type ShareableRecord } from "../tenancy/public.js";

/** Lets Tenancy share contacts and companies (BR-TEN-037): locks the row and reports its owner, never its fields. */
@Injectable()
export class CustomerShares implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    for (const [entity, table, name] of [
      ["CONTACT", contacts, "customers.contacts"],
      ["COMPANY", companies, "customers.companies"],
    ] as const) {
      this.participants.register(ShareParticipants, {
        name,
        impl: {
          entity,
          lock: async (tx: Transaction, workspaceId: string, recordId: string): Promise<ShareableRecord | null> => {
            const [row] = await tx
              .select({ owner: table.ownerMembershipId, archivedAt: table.archivedAt, mergedIntoId: table.mergedIntoId })
              .from(table)
              .where(and(eq(table.workspaceId, workspaceId), eq(table.id, recordId)))
              .for("share");
            return row ? { ownerMembershipId: row.owner, closed: row.archivedAt !== null || row.mergedIntoId !== null } : null;
          },
        },
      });
    }
  }
}