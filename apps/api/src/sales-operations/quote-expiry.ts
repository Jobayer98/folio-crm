import { quotes } from "@folio/database/schema/sales-operations";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, Jobs, NotificationSubjects, Participants, failureCode, log, type Transaction } from "../platform/public.js";
import { dealOwners, summaries as dealSummaries } from "../sales/public.js";
import { workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { workspaceDay } from "./calendar.js";
import { quoteStatusChanged } from "./events.js";

const WORKSPACES = 100;
const BATCH = 200;

/** How a decided quote reads in a notification, after its number. */
const outcome: Record<string, string> = { ACCEPTED: "was accepted", DECLINED: "was declined", EXPIRED: "has expired" };

/** Ends sent quotes after their last day in the workspace's time zone (BR-SOP-004), and names quotes in notifications. */
@Injectable()
export class QuoteExpiry implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "sales-operations.quote-expiry", everySeconds: 300, run: () => this.round() });
    this.participants.register(NotificationSubjects, {
      name: "sales-operations.quote",
      impl: { type: "quote", describe: (tx: Transaction, reader: ActorContext, ids: readonly string[]) => this.describe(tx, reader, ids) },
    });
  }

  async round(): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: Array<{ workspaceId: string }> = await this.database.run({ systemJob: "quote-expiry" }, (tx) =>
        tx
          .selectDistinct({ workspaceId: quotes.workspaceId })
          .from(quotes)
          .where(and(eq(quotes.status, "SENT"), after === null ? undefined : gt(quotes.workspaceId, after)))
          .orderBy(asc(quotes.workspaceId))
          .limit(WORKSPACES),
      );
      for (const { workspaceId } of page) {
        try {
          while (await this.expire(workspaceId));
        } catch (error) {
          log.warn("Expired quotes of a workspace were not marked.", { workspaceId, errorCode: failureCode(error) });
        }
      }
      if (page.length < WORKSPACES) return;
      after = page.at(-1)?.workspaceId ?? null;
    }
  }

  /** Marks one batch; true when another may follow. A quote someone is answering right now is left for the next round. */
  private expire(workspaceId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      // Nobody can open a workspace that waits for erasure. If the request is withdrawn, a later round marks them.
      if ((await workspaceSettings(tx, workspaceId)).status !== "ACTIVE") return false;
      const { today } = await workspaceDay(tx, workspaceId);
      const due = await tx
        .select()
        .from(quotes)
        .where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.status, "SENT"), lt(quotes.validUntil, today)))
        .orderBy(asc(quotes.id))
        .limit(BATCH)
        .for("update", { skipLocked: true });
      if (due.length === 0) return false;
      await tx
        .update(quotes)
        .set({ status: "EXPIRED", decidedAt: sql`statement_timestamp()`, updatedAt: sql`statement_timestamp()`, rowVersion: sql`${quotes.rowVersion} + 1` })
        .where(and(eq(quotes.workspaceId, workspaceId), inArray(quotes.id, due.map((row) => row.id))));
      const owners = await dealOwners(tx, workspaceId, due.map((row) => row.dealId));
      for (const row of due) {
        await append(tx, { type: "SYSTEM", workspaceId }, { action: "quote.expired", entityType: "quote", entityId: row.id, changes: { number: row.number, version: row.version, validUntil: row.validUntil } });
        await quoteStatusChanged(tx, { quoteId: row.id, dealId: row.dealId, dealOwnerMembershipId: owners.get(row.dealId) ?? null, from: "SENT", to: "EXPIRED" }, null);
      }
      return due.length === BATCH;
    });
  }

  /** The quotes among `ids` whose deal the reader can see now. */
  private async describe(tx: Transaction, reader: ActorContext, ids: readonly string[]) {
    if (ids.length === 0) return [];
    const rows = await tx
      .select({ id: quotes.id, dealId: quotes.dealId, number: quotes.number, status: quotes.status })
      .from(quotes)
      .where(and(eq(quotes.workspaceId, reader.workspaceId), inArray(quotes.id, [...ids])));
    const deals = await dealSummaries(tx, reader, rows.map((row) => row.dealId));
    return rows
      .filter((row) => deals.get(row.dealId)?.restricted === false)
      .map((row) => ({ id: row.id, title: `${row.number} ${outcome[row.status] ?? ""}`.trim(), href: `/quotes/${row.id}` }));
  }
}
