import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { integrationConnections as connections, webhookSubscriptions } from "@folio/database/schema/integrations";
import { and, eq, inArray } from "drizzle-orm";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import { webhookHost } from "./webhook-rules.js";

/** Names connections and webhooks in notifications (BR-NTF-003), for members who may see them. */
@Injectable()
export class ConnectionSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "integrations.connection",
      impl: {
        type: "integration",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0 || !can(reader, "integrations.read")) return [];
          const rows = await tx
            .select({ id: connections.id, name: connections.displayName })
            .from(connections)
            .where(and(eq(connections.workspaceId, reader.workspaceId), inArray(connections.id, [...ids])));
          return rows.map((row) => ({ id: row.id, title: row.name, href: `/settings/integrations/${row.id}` }));
        },
      },
    });
    this.participants.register(NotificationSubjects, {
      name: "integrations.webhook",
      impl: {
        type: "webhook",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0 || !can(reader, "integrations.manage")) return [];
          const rows = await tx
            .select({ id: webhookSubscriptions.id, url: webhookSubscriptions.url })
            .from(webhookSubscriptions)
            .where(and(eq(webhookSubscriptions.workspaceId, reader.workspaceId), inArray(webhookSubscriptions.id, [...ids])));
          return rows.map((row) => ({ id: row.id, title: webhookHost(row.url), href: "/settings/webhooks" }));
        },
      },
    });
  }
}
