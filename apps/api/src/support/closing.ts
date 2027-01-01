import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { Database, Jobs, failureCode, log } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import { AUTO_CLOSE_DAYS } from "./rules.js";
import { changeTicket } from "./store.js";

const WORKSPACES = 100;
const BATCH = 100;

/** Closes resolved tickets whose customer has not written for the waiting time (BR-SUP-002). */
@Injectable()
export class TicketClosing implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "support.ticket-close", everySeconds: 300, run: () => this.round() });
  }

  async round(): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: Array<{ workspaceId: string }> = await this.database.run({ systemJob: "ticket-close" }, (tx) =>
        tx
          .selectDistinct({ workspaceId: tickets.workspaceId })
          .from(tickets)
          .where(and(eq(tickets.status, "RESOLVED"), this.due(), after === null ? undefined : gt(tickets.workspaceId, after)))
          .orderBy(asc(tickets.workspaceId))
          .limit(WORKSPACES),
      );
      for (const { workspaceId } of page) {
        try {
          while (await this.close(workspaceId));
        } catch (error) {
          log.warn("Resolved tickets of a workspace were not closed.", { workspaceId, errorCode: failureCode(error) });
        }
      }
      if (page.length < WORKSPACES) return;
      after = page.at(-1)?.workspaceId ?? null;
    }
  }

  private due = () => lte(tickets.resolvedAt, sql`now() - make_interval(days => ${AUTO_CLOSE_DAYS})`);

  /** Closes one batch; true when another may follow. A ticket someone is changing right now waits for the next round. */
  private close(workspaceId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      // Nobody can open a workspace that waits for erasure. If the request is withdrawn, a later round closes them.
      if ((await workspaceSettings(tx, workspaceId)).status !== "ACTIVE") return false;
      const due = await tx
        .select()
        .from(tickets)
        .where(and(eq(tickets.workspaceId, workspaceId), eq(tickets.status, "RESOLVED"), this.due()))
        .orderBy(asc(tickets.resolvedAt), asc(tickets.id))
        .limit(BATCH)
        .for("update", { skipLocked: true });
      for (const ticket of due) await changeTicket(tx, ticket, { ...ticket, status: "CLOSED" }, { kind: "SYSTEM" });
      return due.length === BATCH;
    });
  }
}
