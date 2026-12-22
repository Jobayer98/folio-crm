import { deals, pipelineStages } from "@folio/database/schema/sales";
import { sql } from "drizzle-orm";
import { customDescriptors, tagDescriptor } from "../customization/public.js";
import type { QueryField, Transaction } from "../platform/public.js";

const base = { source: "COLUMN", filterable: true } as const;
/** Open until it closes; then what its stage says. */
const state = sql`case when ${deals.closedAt} is null then 'open' else (select lower(${pipelineStages.category}) from ${pipelineStages} where ${pipelineStages.id} = ${deals.stageId}) end`;

/** The deal fields members can filter and sort by, with their columns. */
export const dealFields: readonly QueryField[] = [
  { ...base, key: "title", label: "Title", type: "text", operators: ["contains"], sortable: true, column: sql`${deals.title}` },
  { ...base, key: "amount", label: "Amount", type: "money", operators: ["gte", "lte"], sortable: true, column: sql`${deals.amount}` },
  { ...base, key: "pipeline", label: "Pipeline", type: "reference", reference: "pipeline", operators: ["eq", "in"], sortable: false, column: sql`${deals.pipelineId}` },
  { ...base, key: "stage", label: "Stage", type: "reference", reference: "stage", operators: ["eq", "in"], sortable: false, column: sql`${deals.stageId}` },
  {
    ...base,
    key: "state",
    label: "State",
    type: "enum",
    operators: ["eq", "in"],
    sortable: false,
    options: [{ value: "open", label: "Open" }, { value: "won", label: "Won" }, { value: "lost", label: "Lost" }],
    column: sql`(${state})`,
  },
  { ...base, key: "owner", label: "Owner", type: "membership", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${deals.ownerMembershipId}` },
  { ...base, key: "company", label: "Company", type: "reference", reference: "company", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${deals.companyId}` },
  { ...base, key: "expectedCloseDate", label: "Expected close date", type: "date", operators: ["gte", "lte", "isNull"], sortable: true, column: sql`${deals.expectedCloseDate}` },
  { ...base, key: "closedAt", label: "Closed", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${deals.closedAt}` },
  { ...base, key: "createdAt", label: "Created", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${deals.createdAt}` },
];

/** The fields a member filters, sorts and shows deals by: the built-in ones, then the workspace's own (`custom.<key>`). */
export async function dealQueryFields(tx: Transaction, workspaceId: string): Promise<QueryField[]> {
  const tags = await tagDescriptor(tx, workspaceId, sql`${deals.tagIds}`);
  return [...dealFields, tags, ...(await customDescriptors(tx, workspaceId, "DEAL", sql`${deals.customValues}`))];
}
