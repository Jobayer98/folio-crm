import { Injectable } from "@nestjs/common";
import type { MailMessage } from "./mail.js";
import type { Transaction } from "./database.js";

/** An event as its handler receives it, read back from the outbox under the event's own tenant context. */
export interface StoredEvent {
  id: string;
  type: string;
  version: number;
  /** Null only for Identity's global events. */
  workspaceId: string | null;
  occurredAt: Date;
  payload: unknown;
  /** Who caused it (envelope, additive): a member, the system, an integration or an automation rule. */
  actorKind: "MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION";
  actorMembershipId: string | null;
  actorId: string | null;
  causationDepth: number;
  originRunId: string | null;
}

interface Subscription {
  /** `<context>.<what it does>`. It is stored with every processed event, so it never changes once released. */
  name: string;
  type: string;
  version: number;
}

/** A handler whose whole effect is in the database. It commits together with the mark that the event was processed. */
export interface EffectHandler extends Subscription {
  handle(tx: Transaction, event: StoredEvent): Promise<void>;
  /** Runs in the transaction that records the failure, once the attempts are used up. */
  onGiveUp?(tx: Transaction, event: StoredEvent): Promise<void>;
}

/**
 * A handler that sends one email. `prepare` runs in a short transaction of its own (where it may mint a secret) and
 * returns the message, or null when there is nothing to send any more. The send happens outside any transaction, and
 * the mark follows it: a crash in between sends a second email, never none.
 */
export interface DeliveryHandler extends Subscription {
  prepare(tx: Transaction, event: StoredEvent): Promise<MailMessage | null>;
}

/**
 * A handler that talks to another service and acts on the answer. It runs outside any transaction and opens its own; the
 * mark follows it, so after a crash it runs again and must take that.
 */
export interface TaskHandler extends Subscription {
  run(event: StoredEvent): Promise<void>;
  /** Its work is to send an email. */
  sendsMail?: boolean;
}

export type EventHandler = EffectHandler | DeliveryHandler | TaskHandler;
/** Whether the handler's work is to send an email. */
export const sendsMail = (handler: EventHandler): boolean => "prepare" in handler || ("run" in handler && handler.sendsMail === true);

/**
 * Which handlers run for which event. Contexts register theirs when their module starts; Platform knows the names only.
 * Handlers must be correct in any order and when repeated.
 */
@Injectable()
export class EventHandlers {
  private readonly handlers = new Map<string, EventHandler>();

  register(handler: EventHandler) {
    if (!/^[a-z]+[.][a-z][a-z-]{0,62}$/.test(handler.name)) throw new Error(`Invalid handler name: ${handler.name}`);
    if (this.handlers.has(handler.name)) throw new Error(`Handler registered twice: ${handler.name}`);
    this.handlers.set(handler.name, handler);
  }

  named(name: string): EventHandler | undefined {
    return this.handlers.get(name);
  }

  for(type: string, version: number): EventHandler[] {
    return this.all().filter((handler) => handler.type === type && handler.version === version);
  }

  all(): EventHandler[] {
    return [...this.handlers.values()];
  }
}
