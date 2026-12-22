import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { customFieldDefinitions, memberViewDefaults, optionSetOptions, optionSets, savedViews, tags } from "@folio/database/schema/customization";
import { sql } from "drizzle-orm";
import { ErasurePurgers, Participants, type Transaction } from "../platform/public.js";

export const CUSTOMIZATION_ERASURE = "customization.workspace";

// Children first: defaults name their views, fields name their option sets, and options name their sets.
const tables = [memberViewDefaults, savedViews, tags, customFieldDefinitions, optionSetOptions, optionSets];

/** REQ-CFG-011: a workspace's erasure removes its views and defaults, tags, custom fields, pick lists and options. */
@Injectable()
export class CustomizationErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: CUSTOMIZATION_ERASURE,
      impl: { name: CUSTOMIZATION_ERASURE, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  /** Deletes up to `limit` of the workspace's customization rows, children first, and returns how many. */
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
