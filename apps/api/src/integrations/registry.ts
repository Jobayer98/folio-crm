import { Inject, Injectable } from "@nestjs/common";
import { readInboundPayloadDays } from "@folio/config/env";
import { InboundSources, Participants, ParticipantRegistryError, ProviderSettings, ProviderTestFailed, defineKind, type Transaction } from "../platform/public.js";
import type { Permission } from "../tenancy/public.js";
import { type ConnectionCapability, handOff } from "./handoff.js";
import { ProviderThrottled, ProviderUnavailable, type ProviderAdapter } from "./ports.js";

export type ProviderCategory = "LEAD_SOURCE" | "MAILBOX" | "CALENDAR" | "MESSAGING";
export type AuthKind = "OAUTH2" | "SHARED_SECRET";
export type ProviderCapability = "discovery" | "subscriptions" | "fetch" | "backfill";
export type { ConnectionCapability } from "./handoff.js";

/** A provider as Folio knows it. Written in code, never taken from a request (BR-INT-001). */
export interface ProviderDescriptor {
  code: string;
  name: string;
  category: ProviderCategory;
  authKind: AuthKind;
  intake: "PER_CONNECTION" | "PER_APP" | "NONE";
  capabilities: readonly ProviderCapability[];
  /** Hosts the adapter may call through the safe HTTP client. */
  allowedHosts: readonly string[];
  scopes: readonly string[];
  /**
   * Server environment variables holding Folio's app registration, the client ID and then its secret. The provider is
   * offered only when all are set, or when staff stored a registration in the console.
   */
  appConfig: readonly string[];
  /** The permissions a connection may use, per capability: the ceiling before intersecting with the creator's. */
  ceilingByCapability: Partial<Record<ConnectionCapability, readonly Permission[]>>;
  /** Where the provider's verified facts are written down, and when they were last checked. */
  verification: { notePath: string; verifiedOn: string };
  /** For per-provider intake: the environment variables holding the app's webhook secret and handshake token. */
  webhookSecretVar?: string;
  verifyTokenVar?: string;
  /** What its webhook reports, in the provider's own words. */
  webhookEvents?: readonly string[];
}

/** A registered provider: what it is, and the adapter that speaks to it. */
export interface RegisteredProvider {
  descriptor: ProviderDescriptor;
  adapter: ProviderAdapter;
}

export const IntegrationProviderKind = defineKind<RegisteredProvider>("integration-provider", { owner: "integrations" });

/** Whose deliveries a provider's notices are. */
export const capabilityOf = (category: ProviderCategory): ConnectionCapability => (category === "MAILBOX" ? "mailbox" : category === "CALENDAR" ? "calendar" : "lead-source");

const code = /^[a-z]+(-[a-z]+)*$/;
const day = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The provider registry. Adapters register their descriptor at start-up; a descriptor without a verification note, or
 * with a malformed code, stops the application from starting.
 */
@Injectable()
export class IntegrationProviders {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(ProviderSettings) private readonly settings: ProviderSettings,
  ) {}

  register(descriptor: ProviderDescriptor, adapter: ProviderAdapter = {}) {
    if (!code.test(descriptor.code) || descriptor.code.length > 50) throw new ParticipantRegistryError(`Invalid provider code: ${descriptor.code}`);
    if (!descriptor.verification.notePath || !day.test(descriptor.verification.verifiedOn)) {
      throw new ParticipantRegistryError(`Provider ${descriptor.code} has no verification note.`);
    }
    if (descriptor.authKind === "OAUTH2" && !adapter.authorizer) throw new ParticipantRegistryError(`Provider ${descriptor.code} has no authorizer.`);
    if (descriptor.intake === "PER_APP" && (!adapter.verifier || !adapter.parser || !descriptor.webhookSecretVar)) {
      throw new ParticipantRegistryError(`Provider ${descriptor.code} has no webhook verifier, parser or secret.`);
    }
    this.participants.register(IntegrationProviderKind, { name: descriptor.code, impl: Object.freeze({ descriptor: Object.freeze({ ...descriptor }), adapter }) });
    const [clientIdVar, secretVar] = descriptor.appConfig;
    const { check } = adapter;
    if (clientIdVar && secretVar && check) {
      this.settings.register({
        code: descriptor.code,
        name: descriptor.name,
        category: descriptor.category,
        clientIdVar,
        secretVar,
        editable: "APP",
        switchable: true,
        connections: true,
        scopes: descriptor.scopes,
        callbackPath: descriptor.authKind === "OAUTH2" ? `/api/v1/oauth/${descriptor.code}/callback` : null,
        webhook:
          descriptor.intake === "PER_APP"
            ? { path: `/hooks/p/${descriptor.code}`, source: `hook.${descriptor.code}`, events: descriptor.webhookEvents ?? [], secretVar: descriptor.webhookSecretVar ?? null }
            : null,
        test: async (app) => {
          try {
            await check(app);
          } catch (error) {
            throw error instanceof ProviderUnavailable || error instanceof ProviderThrottled ? new ProviderTestFailed("UNREACHABLE") : error;
          }
        },
      });
    }
    // A per-provider intake's deliveries arrive under the provider's own ledger source, for the consumer of its kind.
    if (descriptor.intake === "PER_APP") {
      const source = `hook.${descriptor.code}`;
      const capability = capabilityOf(descriptor.category);
      this.participants.register(InboundSources, {
        name: source,
        impl: { source, retentionDays: readInboundPayloadDays(process.env), process: (tx, delivery) => handOff(this.participants, tx, delivery, capability) },
      });
    }
  }

  /** Providers this server offers: those that are switched on and whose app registration is complete, or that need none. */
  async enabled(): Promise<ProviderDescriptor[]> {
    const found = await Promise.all(this.participants.list(IntegrationProviderKind).map(({ impl }) => this.usable(impl.descriptor.code)));
    return found.flatMap((provider) => (provider ? [provider.descriptor] : []));
  }

  /** Any registered provider, enabled or not, for naming existing connections. */
  find(providerCode: string): ProviderDescriptor | undefined {
    return this.participants.find(IntegrationProviderKind, providerCode)?.descriptor;
  }

  /** A provider this server offers, with its adapter, or undefined. Call outside any transaction. */
  async usable(providerCode: string): Promise<RegisteredProvider | undefined> {
    const found = this.participants.find(IntegrationProviderKind, providerCode);
    if (!found || !(await this.isOn(providerCode))) return undefined;
    const onServer = found.descriptor.appConfig.every((name) => (process.env[name] ?? "").trim() !== "");
    return onServer || (await this.settings.app(providerCode)) ? found : undefined;
  }

  /** Whether staff left the provider on. While it is off its connections stay as they are and are not used (BR-OPS-032). */
  isOn(providerCode: string, tx?: Transaction): Promise<boolean> {
    return this.settings.isOn(providerCode, tx);
  }

  /** Folio's own registration at the provider, as it is now. */
  async app(providerCode: string): Promise<{ clientId: string; clientSecret: string }> {
    const app = await this.settings.app(providerCode);
    if (!app?.clientId) throw new ProviderUnavailable(`Folio has no registration at ${providerCode}.`);
    return { clientId: app.clientId, clientSecret: app.secret };
  }

  /** Any registered provider with its adapter, enabled or not: revocation still needs it. */
  registered(providerCode: string): RegisteredProvider | undefined {
    return this.participants.find(IntegrationProviderKind, providerCode);
  }
}

/** Folio's own signed webhook for a customer's systems. Needs no server credentials, so it is always offered. */
export const customWebhook: ProviderDescriptor = {
  code: "custom-webhook",
  name: "Custom webhook",
  category: "LEAD_SOURCE",
  authKind: "SHARED_SECRET",
  intake: "PER_CONNECTION",
  capabilities: [],
  allowedHosts: [],
  scopes: [],
  appConfig: [],
  ceilingByCapability: { "lead-source": ["leads.create", "leads.assign"] },
  // Folio defines this contract itself (Integrations §G, custom-webhook contract).
  verification: { notePath: "docs/modules/integrations/specification.md#g-api", verifiedOn: "2026-12-20" },
};
