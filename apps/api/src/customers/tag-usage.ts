import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { companies, contacts } from "@folio/database/schema/customers";
import { sql } from "drizzle-orm";
import { TagUsages } from "../customization/public.js";
import { Participants, type Transaction } from "../platform/public.js";

/** How many of this context's records carry each tag, archived records included, for the Tags settings. */
@Injectable()
export class CustomerTagUsage implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(TagUsages, { name: "customers.companies", impl: { count: (tx, workspaceId, tagIds) => countTags(tx, companies, workspaceId, tagIds) } });
    this.participants.register(TagUsages, { name: "customers.contacts", impl: { count: (tx, workspaceId, tagIds) => countTags(tx, contacts, workspaceId, tagIds) } });
  }
}

/** One count per tag over the table's records that carry any of them; the GIN index on `tag_ids` finds them. */
async function countTags(tx: Transaction, table: typeof companies | typeof contacts, workspaceId: string, tagIds: readonly string[]) {
  const rows = await tx.execute<{ id: string; total: number }>(sql`
    select tag.id, count(*)::int as total
    from ${table}, unnest(${table.tagIds}) as tag(id)
    where ${table.workspaceId} = ${workspaceId} and ${table.tagIds} && ${`{${tagIds.join(",")}}`}::uuid[] and tag.id = any(${`{${tagIds.join(",")}}`}::uuid[])
    group by tag.id`);
  return new Map(rows.rows.map((row) => [row.id, row.total]));
}
