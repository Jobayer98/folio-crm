import { Inject, Injectable } from "@nestjs/common";
import type { Transaction } from "./database.js";
import { apiError } from "./errors.js";
import { Participants, defineKind } from "./participants.js";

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
}

/** The participant kind of the one module that knows the plans. Without it nothing is limited or locked. */
export const EntitlementProviders = defineKind<EntitlementProvider>("entitlement-provider", { owner: "platform" });

/** A module's own reason why a workspace's background work waits. */
export interface WorkHold {
  isHeld(workspaceId: string, tx?: Transaction): Promise<boolean>;
}
export const WorkHolds = defineKind<WorkHold>("work-hold", { owner: "platform" });

export const workspaceLocked = () =>
  apiError(402, "WORKSPACE_LOCKED", "This workspace is read-only until its subscription is paid. An owner can do that in Billing.");

/**
 * What a workspace may use (BR-BIL-002, BR-BIL-004 to BR-BIL-006). Modules ask here and never the module that sells the
 * plans, so that they work the same without it.
 */
@Injectable()
export class Entitlements {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  private get provider(): EntitlementProvider | undefined {
    return this.participants.list(EntitlementProviders)[0]?.impl;
  }

  /** Whether plans apply on this server at all. */
  get applies(): boolean {
    return this.provider !== undefined;
  }

  /** The plan's number, 0 when the plan does not include it, or null when no plan applies. */
  async limit(tx: Transaction, workspaceId: string, key: EntitlementKey): Promise<number | null> {
    return (await this.provider?.limit(tx, workspaceId, key)) ?? null;
  }

  /**
   * Whether the plan has room for `adding` more, or 402. `count` says how many there are and runs after the
   * workspace's checks are serialized, so two units of work can't both take the last place. False when no plan applies.
   */
  async check(tx: Transaction, workspaceId: string, key: CountedEntitlement, count: () => Promise<number>, adding = 1): Promise<boolean> {
    const limit = (await this.provider?.limitForUpdate(tx, workspaceId, key)) ?? null;
    if (limit === null) return false;
    const used = await count();
    if (used + adding > limit) throw refusal(key, limit, used);
    return true;
  }

  /** Counts `quantity` against this month in the caller's unit of work, or 402. A rollback gives it back. */
  async consume(tx: Transaction, workspaceId: string, key: MeteredEntitlement, quantity: number): Promise<void> {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("A metered quantity is a whole number of at least 1.");
    const over = await this.provider?.reserve(tx, workspaceId, key, quantity);
    if (over) throw refusal(key, over.limit, over.used);
  }

  /** Read-only until it is paid. */
  async isLocked(workspaceId: string, tx?: Transaction): Promise<boolean> {
    return (await this.provider?.isLocked(workspaceId, tx)) ?? false;
  }

  /**
   * Locked, or held for another reason. Background work asks before each step and leaves the rest for later. Inside a
   * unit of work pass its `tx`: a second connection there can wait for one that never comes free.
   */
  async isHeld(workspaceId: string, tx?: Transaction): Promise<boolean> {
    if (await this.isLocked(workspaceId, tx)) return true;
    for (const { impl } of this.participants.list(WorkHolds)) if (await impl.isHeld(workspaceId, tx)) return true;
    return false;
  }

  /** 402 `WORKSPACE_LOCKED` for a write that does not come through the workspace pipeline. */
  async assertUnlocked(workspaceId: string): Promise<void> {
    if (await this.isLocked(workspaceId)) throw workspaceLocked();
  }

  /** The workspaces among these that are locked. */
  async lockedAmong(workspaceIds: Iterable<string>): Promise<Set<string>> {
    const locked = new Set<string>();
    for (const workspaceId of new Set(workspaceIds)) if (await this.isLocked(workspaceId)) locked.add(workspaceId);
    return locked;
  }

  /** The workspaces among these whose background work waits. */
  async heldAmong(workspaceIds: Iterable<string>): Promise<Set<string>> {
    const held = new Set<string>();
    for (const workspaceId of new Set(workspaceIds)) if (await this.isHeld(workspaceId)) held.add(workspaceId);
    return held;
  }
}

function refusal(key: EntitlementKey, limit: number, used: number) {
  const details = { key, limit: String(limit), used: String(used) };
  return key === "seats"
    ? apiError(402, "SEAT_LIMIT", "Every seat of your plan is taken. Add seats or remove a member first.", details)
    : apiError(402, "PLAN_LIMIT", "Your plan's limit is reached. Choose a larger plan or use less.", details);
}
