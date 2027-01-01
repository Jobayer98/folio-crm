import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  channelAccounts,
  channelConsentEvents,
  channelConsents,
  channelSyncStates,
  conversationAssignments,
  conversationLinks,
  conversationParticipants,
  conversations,
  inboxChannels,
  inboxMembers,
  inboxes,
  messageAttachments,
  messageDeliveryEvents,
  messageTemplates,
  messages,
} from "@folio/database/schema/communication";
import { sql } from "drizzle-orm";
import { ErasurePurgers, Participants, type Transaction } from "../platform/public.js";

export const COMMUNICATION_ERASURE = "communication.workspace";

/** Children before parents. Mailbox access is revoked by Integrations, which runs after this. */
const tables = [messageAttachments, messageDeliveryEvents, messageTemplates, messages, conversationAssignments, conversationLinks, conversationParticipants, conversations, channelSyncStates, inboxChannels, inboxMembers, inboxes, channelAccounts, channelConsentEvents, channelConsents] as const;

/** Communication's part of a workspace's erasure: every inbox and mailbox account, in batches. */
@Injectable()
export class CommunicationErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: COMMUNICATION_ERASURE,
      after: ["support.workspace"],
      impl: { name: COMMUNICATION_ERASURE, prepare: async () => {}, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  private async purge(tx: Transaction, workspaceId: string, limit: number) {
    let removed = 0;
    for (const table of tables) {
      if (removed >= limit) break;
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
    }
    return removed;
  }
}
