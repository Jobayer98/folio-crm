import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { companies, contacts, mergeJobs, mergeMoves } from "@folio/database/schema/customers";
import { sql } from "drizzle-orm";
import { ErasurePurgers, Participants, deleteWorkspaceRows, type Transaction } from "../platform/public.js";

/** A workspace's erasure removes its merges, contacts and companies, after everything that names them. */
@Injectable()
export class CustomersErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "customers.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      after: ["calendar.workspace", "communication.workspace", "engagement.workspace", "leads.workspace", "sales.workspace", "support.workspace"],
      impl: { name, purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  private async purge(tx: Transaction, workspaceId: string, limit: number) {
    let removed = await deleteWorkspaceRows(tx, [mergeMoves, mergeJobs], workspaceId, limit);
    for (const table of [contacts, companies]) {
      if (removed >= limit) return removed;
      // A merged record names its survivor, which therefore goes in a later batch.
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select r.ctid from ${table} r where r.workspace_id = ${workspaceId}
          and not exists (select from ${table} m where m.workspace_id = r.workspace_id and m.merged_into_id = r.id) limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
      // Companies wait until no contact is left to name them.
      if ((deleted.rowCount ?? 0) > 0) return removed;
    }
    return removed;
  }
}
