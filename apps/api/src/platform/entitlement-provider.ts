import type { ModuleKey } from "@folio/database/schema/platform";
import type { Transaction } from "./database.js";
import { defineKind } from "./participants.js";

/** What a plan limits by how much there is of it now: the owner of the things counts them. */
export type CountedEntitlement = "seats" | "storage_bytes" | "sites" | "automation_rules" | "api_keys";
/** What a plan limits by how much is used in a calendar month: counted for the owner. */
export type MeteredEntitlement = "campaign_emails_month" | "whatsapp_conversations_month" | "ai_credits_month";
/** A number the owner applies itself. */
export type RateEntitlement = "automation_runs_hour" | "automation_history_days";
export type EntitlementKey = CountedEntitlement | MeteredEntitlement | RateEntitlement;

/** What the module that knows the plans answers. Every method works in the workspace's context. */
export interface EntitlementProvider {
  limit(tx: Transaction, workspaceId: string, key: EntitlementKey): Promise<number | null>;
  /** The limit, held against concurrent checks of the same workspace until the unit of work ends. */
  limitForUpdate(tx: Transaction, workspaceId: string, key: CountedEntitlement): Promise<number | null>;
  /** Adds to the month's use, unless that would pass the limit; then what is used and the limit. */
  reserve(tx: Transaction, workspaceId: string, key: MeteredEntitlement, quantity: number): Promise<{ limit: number; used: number } | null>;
  isLocked(workspaceId: string, tx?: Transaction): Promise<boolean>;
  /** The modules in the workspace's plan. */
  modules(tx: Transaction, workspaceId: string): Promise<readonly ModuleKey[]>;
}

/** The participant kind of the one module that knows the plans. Without it nothing is limited or locked. */
export const EntitlementProviders = defineKind<EntitlementProvider>("entitlement-provider", { owner: "platform" });
