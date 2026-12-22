import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { captureFieldMappings, captureFormVersions, captureForms, captureSources, leadSubmissions } from "@folio/database/schema/acquisition";
import { sql } from "drizzle-orm";
import { ErasurePurgers, Participants, type Transaction } from "../platform/public.js";

export const ACQUISITION_ERASURE = "acquisition.workspace";

// Children first: submissions name sources (and leads), mappings and forms name sources, versions name forms.
const tables = [leadSubmissions, captureFieldMappings, captureFormVersions, captureForms, captureSources];

/** REQ-ACQ-009: a workspace's erasure removes its submissions, mappings, forms and sources, before Leads and Integrations. */
@Injectable()
export class AcquisitionErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: ACQUISITION_ERASURE,
      impl: { name: ACQUISITION_ERASURE, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  /** Deletes up to `limit` of the workspace's acquisition rows, children first, and returns how many. */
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
