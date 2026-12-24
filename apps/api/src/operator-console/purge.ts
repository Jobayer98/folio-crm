import { operatorSessions, operatorTokens } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { inArray, lt, sql } from "drizzle-orm";
import { OperatorDatabase, Purges } from "../platform/public.js";

const limitDate = sql`now() - interval '30 days'`;

/** Removes operators' sessions and links 30 days after they stopped working. The operator log is never purged here. */
@Injectable()
export class OperatorPurge implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.purges.register({ name: "operator-console.sessions", purgeExpired: (limit) => this.remove(operatorSessions, sql`least(${operatorSessions.expiresAt}, ${operatorSessions.revokedAt})`, limit) });
    this.purges.register({ name: "operator-console.links", purgeExpired: (limit) => this.remove(operatorTokens, sql`least(${operatorTokens.expiresAt}, ${operatorTokens.consumedAt})`, limit) });
  }

  private async remove(table: typeof operatorSessions | typeof operatorTokens, endedAt: ReturnType<typeof sql>, limit: number): Promise<number> {
    if (!this.database.configured) return 0;
    return this.database.run(async (tx) => {
      const ended = tx.select({ id: table.id }).from(table).where(lt(endedAt, limitDate)).limit(limit);
      return (await tx.delete(table).where(inArray(table.id, ended))).rowCount ?? 0;
    });
  }
}
