import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { importJobs, importRows } from "@folio/database/schema/data-transfer";
import { sql } from "drizzle-orm";
import { ErasurePurgers, Participants, type Transaction } from "../platform/public.js";

export const DATA_TRANSFER_ERASURE = "data-transfer.workspace";

// Rows before their jobs, so a batch never leaves a row without its job.
const tables = [importRows, importJobs];

/** A workspace's erasure removes its import jobs and their staged rows. */
@Injectable()
export class DataTransferErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: DATA_TRANSFER_ERASURE,
      impl: { name: DATA_TRANSFER_ERASURE, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  /** Deletes up to `limit` of the workspace's import rows and jobs, rows first, and returns how many. */
  async purge(tx: Transaction, workspaceId: string, limit: number) {
    let removed = 0;
    for (const table of tables) {
      if (removed >= limit) break;
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
    }
    return removed;
  }
}
