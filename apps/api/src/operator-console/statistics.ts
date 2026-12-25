import { operatorBusinesses as businesses, workspaceStatistics as statistics } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, inArray, lt, ne, notExists, sql } from "drizzle-orm";
import { lastMemberEntryAt } from "../audit/public.js";
import { activeRuleCount } from "../automation/public.js";
import { recordCounts } from "../customers/public.js";
import { storedBytes } from "../files/public.js";
import { activeKeyCount } from "../integrations/public.js";
import { leadCount } from "../leads/public.js";
import { Database, ErasurePurgers, Jobs, OperatorDatabase, Participants, Purges, deleteWorkspaceRows, failureCode, log } from "../platform/public.js";
import { dealCount } from "../sales/public.js";
import { activeMemberCount } from "../tenancy/public.js";

const EVERY_SECONDS = 600;
/** How long one round counts; the next one goes on where it stopped. */
const ROUND_MS = 60_000;
const BATCH = 200;
/** The days that a comparison over a year needs, and a month more. */
const KEPT_DAYS = 400;
const today = sql`(statement_timestamp() at time zone 'UTC')::date`;

/**
 * Counts each business once a day, in UTC and in its own context (BR-OPS-012). A round takes the businesses that have
 * no count for today, so a missed one is made up for and none is counted twice.
 */
@Injectable()
export class BusinessStatistics implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Purges) private readonly purges: Purges,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "operator-console.business-statistics", everySeconds: EVERY_SECONDS, run: () => this.round() });
    this.purges.register({ name: "operator-console.business-statistics", purgeExpired: (limit) => this.purge(limit) });
    const name = "operator-console.statistics";
    this.participants.register(ErasurePurgers, { name, impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [statistics], workspaceId, limit) } });
  }

  async round(until = Date.now() + ROUND_MS): Promise<void> {
    if (!this.console.configured) return;
    let after: string | undefined;
    while (Date.now() < until) {
      const page = await this.console.run((tx) => {
        const counted = tx.select({ one: sql`1` }).from(statistics).where(and(eq(statistics.workspaceId, businesses.id), eq(statistics.day, today)));
        return tx
          .select({ id: businesses.id })
          .from(businesses)
          // One that is being erased keeps no new rows.
          .where(and(after ? gt(businesses.id, after) : undefined, ne(businesses.status, "ERASING"), notExists(counted)))
          .orderBy(asc(businesses.id))
          .limit(BATCH);
      });
      for (const { id } of page) {
        if (Date.now() >= until) return;
        try {
          await this.count(id);
        } catch (error) {
          log.warn("A business was not counted.", { workspaceId: id, errorCode: failureCode(error) });
        }
      }
      after = page.at(-1)?.id;
      if (page.length < BATCH) return;
    }
  }

  private async count(workspaceId: string): Promise<void> {
    await this.database.run({ workspaceId }, async (tx) => {
      const { contacts, companies } = await recordCounts(tx, workspaceId);
      await tx
        .insert(statistics)
        .values({
          workspaceId,
          day: today,
          members: await activeMemberCount(tx, workspaceId),
          contacts,
          companies,
          leads: await leadCount(tx, workspaceId),
          deals: await dealCount(tx, workspaceId),
          storageBytes: await storedBytes(tx, workspaceId),
          automationRules: await activeRuleCount(tx, workspaceId),
          apiKeys: await activeKeyCount(tx, workspaceId),
          lastActivityAt: await lastMemberEntryAt(tx, workspaceId),
        })
        .onConflictDoNothing();
    });
  }

  private async purge(limit: number): Promise<number> {
    if (!this.console.configured) return 0;
    return this.console.run(async (tx) => {
      const old = tx.select({ row: sql`ctid` }).from(statistics).where(lt(statistics.day, sql`${today} - ${KEPT_DAYS}::int`)).limit(limit);
      return (await tx.delete(statistics).where(inArray(sql`ctid`, old))).rowCount ?? 0;
    });
  }
}
