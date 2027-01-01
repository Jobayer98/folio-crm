import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq } from "drizzle-orm";
import { HANDED_OFF, InboundRejected, type InboundDelivery, type Participants, type Transaction, defineKind, outbox } from "../platform/public.js";

/** What a connection is for; a consumer registers for one (`lead-source`, `mailbox`, `calendar`). */
export type ConnectionCapability = "lead-source" | "mailbox" | "calendar";

/** One per verified delivery, for the capability's consumer (Integrations §H). */
export const deliveryReceived = { type: "integrations.delivery-received", version: 1 } as const;

/** A module that turns deliveries of one capability into its own records (Acquisition for lead sources). */
export interface DeliveryConsumer {
  capability: ConnectionCapability;
}
export const IntegrationConsumers = defineKind<DeliveryConsumer>("integration-consumer", { owner: "integrations" });

/**
 * The ledger's processor for every Integrations source: a delivery reaches its consumer only while the connection
 * receives (BR-INT-004). The row stays RECEIVED until the consumer records its outcome.
 */
export async function handOff(
  participants: Participants,
  tx: Transaction,
  delivery: InboundDelivery,
  capability: ConnectionCapability = "lead-source",
): Promise<typeof HANDED_OFF> {
  const [connection] = delivery.targetId
    ? await tx
        .select({ status: connections.status })
        .from(connections)
        .where(and(eq(connections.workspaceId, delivery.workspaceId), eq(connections.id, delivery.targetId)))
    : [];
  if (!connection || (connection.status !== "ACTIVE" && connection.status !== "ERROR")) throw new InboundRejected("CONNECTION_INACTIVE");
  if (!participants.list(IntegrationConsumers).some((consumer) => consumer.impl.capability === capability)) {
    throw new InboundRejected("NO_CONSUMER");
  }
  await outbox.add(tx, {
    ...deliveryReceived,
    payload: { deliveryId: delivery.id, connectionId: delivery.targetId, capability },
    actorMembershipId: null,
  });
  return HANDED_OFF;
}
