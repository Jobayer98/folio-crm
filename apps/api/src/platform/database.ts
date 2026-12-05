import { HttpException, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { sql } from "drizzle-orm";
import { unavailable } from "./errors.js";

type Connection = ReturnType<typeof createDatabase>;
export type Transaction = Parameters<Parameters<Connection["db"]["transaction"]>[0]>[0];

/**
 * Context applied to one transaction (Platform §2). Values come only from verified sources: the authenticated user
 * and a workspace ID the server chose or took from the path before checking membership.
 */
export interface TransactionContext {
  workspaceId?: string;
  userId?: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One pool for every context that uses Platform (D22). Identity and Health move onto it in M03-C02, which also adds
 * after-commit callbacks, nested participation and retries. Settings are transaction-local (`set_config(..., true)`),
 * so a pooled connection never carries one request's context into the next (TM-03).
 */
@Injectable()
export class Database implements OnApplicationShutdown {
  private connection?: Connection;

  async run<T>(context: TransactionContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    for (const value of [context.workspaceId, context.userId]) {
      if (value !== undefined && !uuid.test(value)) throw new Error("Transaction context must be a UUID.");
    }
    this.connection ??= createDatabase(process.env);
    try {
      return await this.connection.db.transaction(async (tx) => {
        if (context.workspaceId) await tx.execute(sql`select set_config('app.workspace_id', ${context.workspaceId}, true)`);
        if (context.userId) await tx.execute(sql`select set_config('app.user_id', ${context.userId}, true)`);
        return work(tx);
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
  }

  async onApplicationShutdown() {
    await this.connection?.close();
  }
}
