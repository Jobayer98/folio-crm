import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { HttpException, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { sql } from "drizzle-orm";
import { unavailable } from "./errors.js";
import { failureCode } from "./failure.js";
import { log } from "./log.js";
import { observers } from "./queries.js";
import { inSpan } from "./tracing.js";

type Connection = ReturnType<typeof createDatabase>;
export type Transaction = Parameters<Parameters<Connection["db"]["transaction"]>[0]>[0];

/**
 * Context applied to one unit of work. Values come only from verified sources: the authenticated user and a workspace
 * ID the server chose or took from the path before checking membership.
 */
export interface TransactionContext {
  workspaceId?: string;
  userId?: string;
  /**
   * SHA-256 hex of an invitation secret, for the invitation lookup only. Never combined with a workspace or user
   * context.
   */
  invitationTokenHash?: string;
  /** A global event (one without a workspace) whose own outbox row and records this work may reach. Never combined. */
  eventId?: string;
  /** Background work across workspaces: shows only the rows the named job's own policy allows. Never combined. */
  systemJob?: "due-reminders" | "purge-expired" | "inbound-intake" | "secrets-rewrap" | "import-recovery" | "reassignment-recovery" | "merge-recovery" | "mailbox-sync" | "mail-send" | "lead-scoring" | "automation-runs" | "billing" | "quote-expiry" | "quote-pdf" | "file-sweep" | "mail-attachments" | "meeting-reminders" | "calendar-sync" | "webhook-delivery" | "ticket-close" | "ticket-sla";
  /** SHA-256 hex of a public endpoint's target ID, for the target lookup only (Platform §17). Never combined. */
  publicTargetHash?: string;
  /** One unresolved inbound delivery that this work may read and resolve (Platform §18). Never combined. */
  inboundDeliveryId?: string;
  /** The public part of an API key, for finding that key only. Never combined. */
  apiKeyPrefix?: string;
}

/** An error the unit of work rolls back and passes on as it is, instead of reporting the service unavailable. */
export class WorkRefused extends Error {}

export interface RunOptions {
  /**
   * The work may be repeated from the start: no side effects outside the database before it commits. Retried at most 3
   * attempts on serialization failures and deadlocks, with jittered backoff.
   */
  retrySafe?: boolean;
}

interface Unit {
  tx: Transaction;
  context: TransactionContext;
  afterCommit: Array<() => void | Promise<void>>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = /^[0-9a-f]{64}$/;
const keyPrefix = /^[A-Za-z0-9]{8}$/;
const retryable = new Set(["40001", "40P01"]);
const MAX_ATTEMPTS = 3;

function sqlState(error: unknown): string | undefined {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/**
 * The process's single PostgreSQL pool and unit of work. `run` opens one READ COMMITTED transaction, applies the
 * context with transaction-local `set_config`, so a pooled connection never carries context into the next transaction,
 * and commits or rolls back. A `run` inside a running unit joins it and receives the same transaction; its context must
 * match. No network calls belong inside the work: register them with `afterCommit` (BR-PLT-002).
 */
@Injectable()
export class Database implements OnApplicationShutdown {
  private connection?: Connection;
  private readonly units = new AsyncLocalStorage<Unit>();

  private get pool() {
    this.connection ??= createDatabase(process.env, "runtime", observers);
    return this.connection;
  }

  /** The pool's connections, or undefined before its first use. */
  connections() {
    return this.connection?.connections();
  }

  /** Statements outside any unit of work, for data without tenant context (Identity's global tables). */
  get db() {
    return this.pool.db;
  }

  /** Read-only readiness probe on the shared pool. */
  ping() {
    return this.pool.ping();
  }

  run<T>(context: TransactionContext, work: (tx: Transaction) => Promise<T>, options: RunOptions = {}): Promise<T> {
    // Joining a running transaction is not a new one.
    if (this.units.getStore()) return this.execute(context, work, options);
    return inSpan("db.transaction", { "db.system.name": "postgresql" }, () => this.execute(context, work, options));
  }

  private async execute<T>(context: TransactionContext, work: (tx: Transaction) => Promise<T>, options: RunOptions): Promise<T> {
    for (const value of [context.workspaceId, context.userId, context.eventId, context.inboundDeliveryId]) {
      if (value !== undefined && !uuid.test(value)) throw new Error("Transaction context must be a UUID.");
    }
    if (context.invitationTokenHash !== undefined) {
      if (!sha256.test(context.invitationTokenHash)) throw new Error("Invitation lookup context must be a SHA-256 hex digest.");
      if (context.workspaceId || context.userId) throw new Error("The invitation lookup runs without other context.");
    }
    if (context.eventId && (context.workspaceId || context.userId || context.invitationTokenHash)) {
      throw new Error("A global event runs without other context.");
    }
    if (context.systemJob && Object.keys(context).length > 1) throw new Error("A system job runs without other context.");
    if (context.publicTargetHash !== undefined) {
      if (!sha256.test(context.publicTargetHash)) throw new Error("Public target context must be a SHA-256 hex digest.");
      if (Object.keys(context).length > 1) throw new Error("A public target lookup runs without other context.");
    }
    if (context.inboundDeliveryId && Object.keys(context).length > 1) throw new Error("An inbound delivery runs without other context.");
    if (context.apiKeyPrefix !== undefined) {
      if (!keyPrefix.test(context.apiKeyPrefix)) throw new Error("API key context must be a key prefix.");
      if (Object.keys(context).length > 1) throw new Error("An API key lookup runs without other context.");
    }
    const outer = this.units.getStore();
    if (outer) {
      if (
        (context.systemJob && context.systemJob !== outer.context.systemJob) ||
        (context.workspaceId && context.workspaceId !== outer.context.workspaceId) ||
        (context.userId && context.userId !== outer.context.userId) ||
        (context.invitationTokenHash && context.invitationTokenHash !== outer.context.invitationTokenHash) ||
        (context.eventId && context.eventId !== outer.context.eventId) ||
        (context.publicTargetHash && context.publicTargetHash !== outer.context.publicTargetHash) ||
        (context.inboundDeliveryId && context.inboundDeliveryId !== outer.context.inboundDeliveryId) ||
        (context.apiKeyPrefix && context.apiKeyPrefix !== outer.context.apiKeyPrefix)
      ) {
        throw new Error("A nested unit of work cannot change the transaction context.");
      }
      return work(outer.tx);
    }
    // All values in one statement: every request pays for each trip to PostgreSQL.
    const settings = (
      [
        ["app.workspace_id", context.workspaceId],
        ["app.user_id", context.userId],
        ["app.invitation_token_hash", context.invitationTokenHash],
        ["app.event_id", context.eventId],
        ["app.system_job", context.systemJob],
        ["app.public_target_hash", context.publicTargetHash],
        ["app.inbound_delivery_id", context.inboundDeliveryId],
        ["app.api_key_prefix", context.apiKeyPrefix],
      ] as const
    ).flatMap(([name, value]) => (value ? [sql`set_config(${name}, ${value}, true)`] : []));
    for (let attempt = 1; ; attempt += 1) {
      const callbacks: Unit["afterCommit"] = [];
      try {
        const result = await this.pool.db.transaction(async (tx) => {
          if (settings.length > 0) await tx.execute(sql`select ${sql.join(settings, sql`, `)}`);
          return this.units.run({ tx, context, afterCommit: callbacks }, () => work(tx));
        });
        for (const callback of callbacks) {
          // Post-commit work never undoes the commit; its own failure is reported, not rethrown.
          await Promise.resolve()
            .then(callback)
            .catch((error: unknown) => log.error("A post-commit callback failed.", { errorCode: failureCode(error) }));
        }
        return result;
      } catch (error) {
        if (error instanceof HttpException || error instanceof WorkRefused) throw error;
        if (options.retrySafe && attempt < MAX_ATTEMPTS && retryable.has(sqlState(error) ?? "")) {
          await sleep(10 * 2 ** attempt + Math.random() * 20);
          continue;
        }
        throw unavailable(error);
      }
    }
  }

  /** Runs `callback` only if the current unit of work commits. Throws outside a unit of work. */
  afterCommit(callback: () => void | Promise<void>) {
    const unit = this.units.getStore();
    if (!unit) throw new Error("afterCommit needs a running unit of work.");
    unit.afterCommit.push(callback);
  }

  async onApplicationShutdown() {
    await this.connection?.close();
  }
}
