import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readInboundPayloadDays } from "@folio/config/env";
import { sql } from "drizzle-orm";
import type { Request } from "express";
import {
  Database,
  InboundLedger,
  InboundSources,
  Participants,
  PublicTargets,
  type InboundOutcome,
  type PublicTarget,
  type Transaction,
} from "../platform/public.js";
import { Credentials } from "./credentials.js";
import type { NormalizedNotice } from "./notices.js";
import { handOff, IntegrationConsumers } from "./handoff.js";
import { ConnectionHealth } from "./health.js";
import type { ReceivedHeaders } from "./ports.js";
import { routeKey } from "./oauth.js";
import { IntegrationProviders, customWebhook, type ConnectionCapability } from "./registry.js";

export type { NormalizedNotice } from "./notices.js";

/** Signed requests older or newer than this are refused (BR-INT-009). */
export const SIGNATURE_WINDOW_SECONDS = 300;
export const CUSTOM_WEBHOOK_ENDPOINT = "integrations.custom-webhook";
export const CUSTOM_WEBHOOK_SOURCE = "hook.custom-webhook";
export const PROVIDER_WEBHOOK_ENDPOINT = "integrations.provider-webhook";
export { IntegrationConsumers, deliveryReceived } from "./handoff.js";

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
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(ConnectionHealth) private readonly health: ConnectionHealth,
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
    this.participants.register(PublicTargets, {
      name: PROVIDER_WEBHOOK_ENDPOINT,
      impl: {
        name: PROVIDER_WEBHOOK_ENDPOINT,
        lookup: async () => null,
        // The provider's app is the target; only an enabled provider with per-provider intake answers.
        lookupProvider: async (provider) => {
          const found = await this.providers.usable(provider);
          return found?.descriptor.intake === "PER_APP" ? { id: provider, workspaceId: null, active: true } : null;
        },
        verify: async (target, req, raw) => {
          const found = await this.providers.usable(target.id);
          // An address check carries no body and stores nothing; anything else must prove itself.
          if (raw.length === 0 && !found?.adapter.verifier?.bodiless) return (await this.validation(target.id, req)) !== null;
          const secret = found?.descriptor.webhookSecretVar ? process.env[found.descriptor.webhookSecretVar] : undefined;
          return Boolean(secret && (await found?.adapter.verifier?.verify(raw, req.headers, [Buffer.from(secret)])));
        },
      },
    });
    this.participants.register(InboundSources, {
      name: CUSTOM_WEBHOOK_SOURCE,
      impl: { source: CUSTOM_WEBHOOK_SOURCE, retentionDays: this.payloadDays, process: (tx, delivery) => handOff(this.participants, tx, delivery) },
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

  /**
   * Per-provider intake (D125, D127): the verified batch is split into one ledger row per notice, each routed to the
   * workspace whose connection holds the notice's account (BR-INT-005). A notice no route claims is stored and
   * REJECTED with ROUTE_NOT_FOUND. Every row is committed before the provider hears back.
   */
  async receiveFromProvider(provider: string, raw: Buffer, headers: ReceivedHeaders) {
    const parser = (await this.providers.usable(provider))?.adapter.parser;
    if (!parser) return;
    const source = `hook.${provider}`;
    for (const notice of parser.notices(raw, headers)) {
      const body = Buffer.from(JSON.stringify(notice));
      const [route] = (
        await this.database.run({}, (tx) =>
          tx.execute<{ workspace_id: string; connection_id: string }>(
            sql`select workspace_id, connection_id from integrations_route_for(${routeKey(provider, notice.externalAccountId)})`,
          ),
        )
      ).rows;
      if (route) {
        await this.ledger.receive({ workspaceId: route.workspace_id, source, targetId: route.connection_id, externalId: notice.externalObjectId, body });
        continue;
      }
      const stored = await this.ledger.receive({ workspaceId: null, source, targetId: null, externalId: notice.externalObjectId, body });
      if (stored.deliveryId) await this.ledger.rejectUnresolved(stored.deliveryId, "ROUTE_NOT_FOUND");
    }
  }

  /** The answer to a provider that checks its address with an empty POST, or null when the request is not that. */
  async validation(provider: string, req: Request): Promise<string | null> {
    const query = Object.fromEntries(Object.entries(req.query).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return (await this.providers.usable(provider))?.adapter.verifier?.validate?.(query) ?? null;
  }

  /** The provider's subscription check, answered only for an enabled per-provider intake. */
  async handshake(provider: string, query: Record<string, string>): Promise<string | null> {
    const found = await this.providers.usable(provider);
    const token = found?.descriptor.verifyTokenVar ? process.env[found.descriptor.verifyTokenVar] : undefined;
    if (found?.descriptor.intake !== "PER_APP" || !token) return null;
    return found.adapter.verifier?.handshake?.(query, token) ?? null;
  }

  /** The delivery's notices, provider-neutral, read in the consumer's unit of work. */
  async notices(tx: Transaction, id: string): Promise<NormalizedNotice[]> {
    const delivery = await this.ledger.read(tx, id);
    if (!delivery?.targetId || !delivery.payload) return [];
    const parsed: unknown = JSON.parse(delivery.payload.toString("utf8"));
    // A per-provider row holds one notice already in its neutral form.
    if (delivery.source !== CUSTOM_WEBHOOK_SOURCE) return [parsed as NormalizedNotice];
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
  async completeDelivery(tx: Transaction, id: string, outcome: InboundOutcome) {
    const delivery = await this.ledger.read(tx, id);
    const changed = await this.ledger.complete(tx, id, outcome);
    // A processed delivery is a success and a failed one a failure for the connection's health; a rejection is the
    // payload's fault, not the connection's.
    if (changed && delivery?.targetId && outcome.status !== "REJECTED") {
      if (outcome.status === "PROCESSED") await this.health.succeeded(tx, delivery.workspaceId, delivery.targetId);
      else await this.health.failed(tx, delivery.workspaceId, delivery.targetId, "PROCESSING_FAILED");
    }
    return changed;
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
}
