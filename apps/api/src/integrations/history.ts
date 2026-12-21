import { Inject, Injectable } from "@nestjs/common";
import type { ListDeliveriesQuery } from "@folio/contracts/integrations";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, InboundLedger, type InboundListItem, apiError, notFound, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor } from "./cursor.js";
import { manager } from "./oauth.js";
import type { IntegrationDelivery, IntegrationDeliveryListResponse, IntegrationDeliveryResponse } from "./types.js";

const notReplayable = () =>
  apiError(409, "DELIVERY_NOT_REPLAYABLE", "Only a failed delivery whose content is still kept can be processed again.");

const item = (row: InboundListItem): IntegrationDelivery => ({
  id: row.id,
  receivedAt: row.receivedAt.toISOString(),
  status: row.status,
  errorCode: row.errorCode,
  attempts: row.attempts,
});

/** A connection's deliveries as the ledger holds them, and the retry of a failed one (Integrations §G). */
@Injectable()
export class DeliveryHistory {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
  ) {}

  /** `listConnectionDeliveries`: newest first, never a payload. */
  async list(actor: ActorContext, connectionId: string, query: ListDeliveriesQuery): Promise<IntegrationDeliveryListResponse> {
    const limit = query.limit ?? 25;
    const filter = `deliveries|${connectionId}|${query.status ?? ""}`;
    const before = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await this.connection(tx, actor.workspaceId, connectionId);
      return this.ledger.list(tx, { targetId: connectionId, ...(query.status ? { status: query.status } : {}), ...(before ? { before } : {}), limit });
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(item),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.id }) : null,
    };
  }

  /**
   * `replayDelivery`: a `FAILED` delivery of this connection is queued to be processed once more, and the retry is
   * audited. Anything else is 409; a delivery of another connection or workspace is 404.
   */
  async replay(actor: ActorContext, connectionId: string, deliveryId: string): Promise<IntegrationDeliveryResponse> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      await this.connection(tx, caller.workspaceId, connectionId);
      const delivery = await this.ledger.read(tx, deliveryId);
      if (delivery?.targetId !== connectionId) throw notFound();
      if (!(await this.ledger.replay(tx, deliveryId))) throw notReplayable();
      await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
        action: "integration.delivery-replayed",
        entityType: "integration",
        entityId: connectionId,
        changes: { deliveryId, status: { old: "FAILED", new: "RECEIVED" } },
      });
      return {
        data: { id: deliveryId, receivedAt: delivery.receivedAt.toISOString(), status: "RECEIVED", errorCode: null, attempts: delivery.attempts },
      };
    });
  }

  private async connection(tx: Transaction, workspaceId: string, connectionId: string) {
    const [row] = await tx
      .select({ id: connections.id })
      .from(connections)
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
    if (!row) throw notFound();
  }
}
