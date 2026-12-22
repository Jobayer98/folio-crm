import { companies, contacts } from "@folio/database/schema/customers";
import { sql } from "drizzle-orm";
import { customDescriptors, pickListChoices, tagDescriptor } from "../customization/public.js";
import type { QueryField, Transaction } from "../platform/public.js";

const base = { source: "COLUMN", filterable: true } as const;
const text = { ...base, type: "text", operators: ["contains", "eq", "isNull"] } satisfies Partial<QueryField>;
/** Phones are stored as E.164, so spaces and punctuation typed into a filter are dropped. */
const compactPhone = (value: string) => value.replace(/[\s().-]/g, "");

/** The contact fields members can filter and sort by, with their columns. */
export const contactFields: readonly QueryField[] = [
  { ...text, key: "firstName", label: "First name", sortable: true, column: sql`${contacts.firstName}` },
  { ...text, key: "lastName", label: "Last name", sortable: true, column: sql`${contacts.lastName}` },
  { ...text, key: "email", label: "Email", sortable: false, column: sql`${contacts.email}` },
  { ...text, key: "jobTitle", label: "Job title", sortable: false, column: sql`${contacts.jobTitle}` },
  { ...base, key: "phone", label: "Phone", type: "text", operators: ["eq", "isNull"], sortable: false, column: sql`${contacts.phone}`, normalize: compactPhone },
  { ...base, key: "company", label: "Company", type: "reference", reference: "company", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${contacts.companyId}` },
  { ...base, key: "owner", label: "Owner", type: "membership", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${contacts.ownerMembershipId}` },
  { ...base, key: "createdAt", label: "Created", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${contacts.createdAt}` },
  { ...base, key: "updatedAt", label: "Last updated", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${contacts.updatedAt}` },
];

/** The company fields members can filter and sort by, with their columns. */
export const companyFields: readonly QueryField[] = [
  { ...text, key: "name", label: "Name", sortable: true, column: sql`${companies.name}` },
  { ...text, key: "domain", label: "Domain", sortable: false, column: sql`${companies.domain}` },
  { ...text, key: "industry", label: "Industry", sortable: false, column: sql`${companies.industry}` },
  { ...base, key: "owner", label: "Owner", type: "membership", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${companies.ownerMembershipId}` },
  { ...base, key: "createdAt", label: "Created", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${companies.createdAt}` },
  { ...base, key: "updatedAt", label: "Last updated", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${companies.updatedAt}` },
];

/** A lifecycle stage descriptor; its choices come from the workspace's pick list. */
const lifecycle = (column: ReturnType<typeof sql>): QueryField => ({
  ...base,
  key: "lifecycleStage",
  label: "Lifecycle stage",
  type: "enum",
  operators: ["eq", "in", "isNull"],
  sortable: false,
  options: [],
  column,
});

/**
 * The fields a member filters, sorts and shows contacts by in this workspace: the built-in ones, the lifecycle stage
 * with the workspace's choices, then the workspace's own fields (`custom.<key>`). Read once per unit of work.
 */
export async function contactQueryFields(tx: Transaction, workspaceId: string): Promise<QueryField[]> {
  const stages = await pickListChoices(tx, workspaceId, "LIFECYCLE_STAGE");
  const tags = await tagDescriptor(tx, workspaceId, sql`${contacts.tagIds}`);
  const custom = await customDescriptors(tx, workspaceId, "CONTACT", sql`${contacts.customValues}`);
  return [...contactFields, { ...lifecycle(sql`${contacts.lifecycleStage}`), options: stages }, tags, ...custom];
}

/** As `contactQueryFields`, for companies. */
export async function companyQueryFields(tx: Transaction, workspaceId: string): Promise<QueryField[]> {
  const stages = await pickListChoices(tx, workspaceId, "LIFECYCLE_STAGE");
  const tags = await tagDescriptor(tx, workspaceId, sql`${companies.tagIds}`);
  const custom = await customDescriptors(tx, workspaceId, "COMPANY", sql`${companies.customValues}`);
  return [...companyFields, { ...lifecycle(sql`${companies.lifecycleStage}`), options: stages }, tags, ...custom];
}
