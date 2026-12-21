import { Inject, Injectable } from "@nestjs/common";
import { Participants, ParticipantRegistryError, defineKind } from "../platform/public.js";
import type { Permission } from "../tenancy/public.js";

export type ProviderCategory = "LEAD_SOURCE" | "MAILBOX" | "MESSAGING";
export type AuthKind = "OAUTH2" | "SHARED_SECRET";
export type ProviderCapability = "discovery" | "subscriptions" | "fetch" | "backfill";
/** What a connection is for; a consumer registers for one (`lead-source`, later `mailbox`). */
export type ConnectionCapability = "lead-source";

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
  /** Server environment variables holding Folio's app registration; the provider is offered only when all are set. */
  appConfig: readonly string[];
  /** The permissions a connection may use, per capability: the ceiling before intersecting with the creator's. */
  ceilingByCapability: Partial<Record<ConnectionCapability, readonly Permission[]>>;
  /** Where the provider's verified facts are written down, and when they were last checked. */
  verification: { notePath: string; verifiedOn: string };
}

export const IntegrationProviderKind = defineKind<ProviderDescriptor>("integration-provider", { owner: "integrations" });

const code = /^[a-z]+(-[a-z]+)*$/;
const day = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The provider registry. Adapters register their descriptor at start-up; a descriptor without a verification note, or
 * with a malformed code, stops the application from starting.
 */
@Injectable()
export class IntegrationProviders {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  register(descriptor: ProviderDescriptor) {
    if (!code.test(descriptor.code) || descriptor.code.length > 50) throw new ParticipantRegistryError(`Invalid provider code: ${descriptor.code}`);
    if (!descriptor.verification.notePath || !day.test(descriptor.verification.verifiedOn)) {
      throw new ParticipantRegistryError(`Provider ${descriptor.code} has no verification note.`);
    }
    this.participants.register(IntegrationProviderKind, { name: descriptor.code, impl: Object.freeze({ ...descriptor }) });
  }

  /** Providers this server offers: those whose app registration is fully configured, or that need none. */
  enabled(env: NodeJS.ProcessEnv = process.env): ProviderDescriptor[] {
    return this.participants
      .list(IntegrationProviderKind)
      .map((registration) => registration.impl)
      .filter((descriptor) => descriptor.appConfig.every((name) => (env[name] ?? "").trim() !== ""));
  }

  /** Any registered provider, enabled or not, for naming existing connections. */
  find(providerCode: string): ProviderDescriptor | undefined {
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
