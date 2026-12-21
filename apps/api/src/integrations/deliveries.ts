import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readInboundPayloadDays } from "@folio/config/env";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq, sql } from "drizzle-orm";
import type { Request } from "express";
import {
  Database,
  HANDED_OFF,
  InboundLedger,
  InboundRejected,
  InboundSources,
  Participants,
  PublicTargets,
  defineKind,
  outbox,
  type InboundDelivery,
  type InboundOutcome,
  type PublicTarget,
  type Transaction,
} from "../platform/public.js";
import { Credentials } from "./credentials.js";
import { customWebhook, type ConnectionCapability } from "./registry.js";

/** Signed requests older or newer than this are refused (BR-INT-009). */
export const SIGNATURE_WINDOW_SECONDS = 300;
export const CUSTOM_WEBHOOK_ENDPOINT = "integrations.custom-webhook";
export const CUSTOM_WEBHOOK_SOURCE = "hook.custom-webhook";
/** One per verified delivery, for the capability's consumer (Integrations §H). */
export const deliveryReceived = { type: "integrations.delivery-received", version: 1 } as const;

/** A module that turns deliveries of one capability into its own records (Acquisition for lead sources). */
export interface DeliveryConsumer {
  capability: ConnectionCapability;
}
export const IntegrationConsumers = defineKind<DeliveryConsumer>("integration-consumer", { owner: "integrations" });

/** What a delivery says, without any provider's shapes (BR-INT-012). */
export interface NormalizedNotice {
  kind: "submission";
  /** The connection for a custom webhook; the provider's account otherwise. */
  externalAccountId: string;
  externalChildId?: string;
  /** Unique per connection: the sender's delivery ID, or the body's SHA-256. */
  externalObjectId: string;
  occurredAt: string;
  /** The submitted JSON object, as sent. */
  payload?: Record<string, unknown>;
}

interface IntakeTarget extends PublicTarget {
  workspaceId: string;
}

const deliveryId = /^[\x21-\x7e]{1,200}$/;
const receiving = (status: string) => status === "ACTIVE" || status === "ERROR";
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `Folio-Signature: v1=<hex>` over `<timestamp>.<raw body>` with any of the secrets, in constant time per secret. */
export function signatureMatches(secrets: readonly Buffer[], timestamp: string, header: string, raw: Buffer): boolean {
  const match = /^v1=([0-9a-f]{64})$/.exec(header);
  if (!match?.[1]) return false;
  const given = Buffer.from(match[1], "hex");
  let found = false;
  for (const secret of secrets) {
    const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(raw).digest();
    // Every secret is compared, so the time taken does not tell which one matched.
    if (timingSafeEqual(expected, given)) found = true;
  }
  return found;
}

/**
 * Custom-webhook intake and the hand-off of every verified delivery to its consumer. The public guard finds the
 * connection through a view that returns one row for the hashed public ID; verification opens the signing secrets in
 * the connection's workspace; the ledger stores the delivery before the sender hears back.
 */
@Injectable()
export class Deliveries implements OnModuleInit {
  private readonly payloadDays = readInboundPayloadDays(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
    @Inject(Credentials) private readonly credentials: Credentials,
  ) {}

  onModuleInit() {
    this.participants.register(PublicTargets, {
      name: CUSTOM_WEBHOOK_ENDPOINT,
      impl: {
        name: CUSTOM_WEBHOOK_ENDPOINT,
        // The view matches the hashed public ID through the transaction's setting, so the hash is not passed again.
        lookup: (tx) => this.lookup(tx),
        verify: (target, req, raw) => this.verify(target as IntakeTarget, req, raw),
      },
    });
    this.participants.register(InboundSources, {
      name: CUSTOM_WEBHOOK_SOURCE,
      impl: { source: CUSTOM_WEBHOOK_SOURCE, retentionDays: this.payloadDays, process: (tx, delivery) => this.handOff(tx, delivery) },
    });
  }

  /** A consumer takes every delivery of its capability. One per capability; registered at start-up. */
  registerConsumer(capability: ConnectionCapability, consumerName: string) {
    this.participants.register(IntegrationConsumers, { name: consumerName, impl: { capability } });
  }

  /** Stores a verified delivery; a repeat of the same delivery ID is stored once and acknowledged the same way. */
  async receive(target: PublicTarget, req: Request, raw: Buffer) {
    const header = req.get("folio-delivery-id");
    await this.ledger.receive({
      workspaceId: target.workspaceId,
      source: CUSTOM_WEBHOOK_SOURCE,
      targetId: target.id,
      ...(header ? { externalId: header } : {}),
      body: raw,
    });
  }

  /** The delivery's notices, provider-neutral, read in the consumer's unit of work. */
  async notices(tx: Transaction, id: string): Promise<NormalizedNotice[]> {
    const delivery = await this.ledger.read(tx, id);
    if (!delivery?.targetId || !delivery.payload) return [];
    const parsed: unknown = JSON.parse(delivery.payload.toString("utf8"));
    return [
      {
        kind: "submission",
        externalAccountId: delivery.targetId,
        externalObjectId: delivery.externalId,
        occurredAt: delivery.receivedAt.toISOString(),
        ...(isObject(parsed) ? { payload: parsed } : {}),
      },
    ];
  }

  /** Records the consumer's outcome on the ledger row, in the consumer's unit of work. False if it was recorded already. */
  completeDelivery(tx: Transaction, id: string, outcome: InboundOutcome) {
    return this.ledger.complete(tx, id, outcome);
  }

  private async lookup(tx: Transaction): Promise<IntakeTarget | null> {
    const { rows } = await tx.execute<{ id: string; workspace_id: string; provider: string; status: string }>(
      sql`select id, workspace_id, provider, status from integration_intake_targets where provider = ${customWebhook.code}`,
    );
    const row = rows[0];
    // BR-INT-004: only a receiving connection answers; anything else is the uniform 404.
    return row ? { id: row.id, workspaceId: row.workspace_id, active: receiving(row.status) } : null;
  }

  private async verify(target: IntakeTarget, req: Request, raw: Buffer): Promise<boolean> {
    const timestamp = req.get("folio-timestamp") ?? "";
    const signature = req.get("folio-signature") ?? "";
    const delivery = req.get("folio-delivery-id");
    if (!/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > SIGNATURE_WINDOW_SECONDS) return false;
    if (delivery !== undefined && !deliveryId.test(delivery)) return false;
    const secrets = await this.database.run({ workspaceId: target.workspaceId }, (tx) =>
      this.credentials.open(tx, target.workspaceId, target.id, ["webhook.signing-secret", "webhook.signing-secret.previous"]),
    );
    if (!signatureMatches([...secrets.values()], timestamp, signature, raw)) return false;
    // Only a JSON object is a submission. Checked after the signature, so an unsigned body learns nothing.
    try {
      return isObject(JSON.parse(raw.toString("utf8")));
    } catch {
      return false;
    }
  }

  /**
   * The ledger's processor: a delivery reaches its consumer only while the connection receives (BR-INT-004). The row
   * stays RECEIVED until the consumer records its outcome.
   */
  private async handOff(tx: Transaction, delivery: InboundDelivery): Promise<typeof HANDED_OFF> {
    const [connection] = delivery.targetId
      ? await tx
          .select({ status: connections.status })
          .from(connections)
          .where(and(eq(connections.workspaceId, delivery.workspaceId), eq(connections.id, delivery.targetId)))
      : [];
    if (!connection || !receiving(connection.status)) throw new InboundRejected("CONNECTION_INACTIVE");
    const capability: ConnectionCapability = "lead-source";
    if (!this.participants.list(IntegrationConsumers).some((consumer) => consumer.impl.capability === capability)) {
      throw new InboundRejected("NO_CONSUMER");
    }
    await outbox.add(tx, {
      ...deliveryReceived,
      payload: { deliveryId: delivery.id, connectionId: delivery.targetId, capability },
      actorMembershipId: null,
    });
    return HANDED_OFF;
  }
}
