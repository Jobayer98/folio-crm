import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { exportJobs, importJobs, importRows } from "@folio/database/schema/data-transfer";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { BlobStore, Database, ErasurePurgers, Participants, failureCode, log, type BlobKey, type Transaction } from "../platform/public.js";

export const DATA_TRANSFER_ERASURE = "data-transfer.workspace";

// Rows before their jobs, so a batch never leaves a row without its job.
const tables = [importRows, importJobs, exportJobs];

/** A workspace's erasure removes its import jobs and staged rows, its export jobs and their stored files. */
@Injectable()
export class DataTransferErasure implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Database) private readonly database: Database,
    @Inject(BlobStore) private readonly blobs: BlobStore,
  ) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: DATA_TRANSFER_ERASURE,
      impl: {
        name: DATA_TRANSFER_ERASURE,
        prepare: (workspaceId) => this.prepare(workspaceId),
        purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit),
      },
    });
  }

  /** Deletes the workspace's stored export files, outside any unit of work; one that fails is logged and left. */
  async prepare(workspaceId: string) {
    const keys = await this.database.run({ workspaceId }, (tx) =>
      tx
        .select({ key: exportJobs.blobKey })
        .from(exportJobs)
        .where(and(eq(exportJobs.workspaceId, workspaceId), isNotNull(exportJobs.blobKey))),
    );
    for (const { key } of keys) {
      if (!key) continue;
      await this.blobs.delete(key as BlobKey).catch((error: unknown) => log.error("An export file was not deleted during erasure.", { errorCode: failureCode(error) }));
    }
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
