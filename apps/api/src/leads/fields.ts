import { leadSources, leadStatuses, type LeadSource, type LeadStatus } from "@folio/contracts/leads";
import { leads, scoringModels } from "@folio/database/schema/leads";
import { and, eq, sql } from "drizzle-orm";
import { customDescriptors, pickListChoices, tagDescriptor } from "../customization/public.js";
import type { QueryField, Transaction } from "../platform/public.js";

const statusLabels: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  CONVERTED: "Converted",
  DISQUALIFIED: "Disqualified",
};
const sourceLabels: Record<LeadSource, string> = {
  WEBSITE: "Website",
  REFERRAL: "Referral",
  PHONE: "Phone",
  EMAIL: "Email",
  WALK_IN: "Walk-in",
  EVENT: "Event",
  SOCIAL_MEDIA: "Social media",
  ADVERTISING: "Advertising",
  PARTNER: "Partner",
  OTHER: "Other",
};
const base = { source: "COLUMN", filterable: true } as const;
/** Phones are stored as E.164, so spaces and punctuation typed into a filter are dropped. */
const compactPhone = (value: string) => value.replace(/[\s().-]/g, "");

/** The lead fields members can filter and sort by, with their columns. */
export const leadFields: readonly QueryField[] = [
  { ...base, key: "status", label: "Status", type: "enum", operators: ["eq", "in"], sortable: true, options: leadStatuses.map((value) => ({ value, label: statusLabels[value] })), column: sql`${leads.status}` },
  { ...base, key: "source", label: "Source", type: "enum", operators: ["eq", "in"], sortable: true, options: leadSources.map((value) => ({ value, label: sourceLabels[value] })), column: sql`${leads.source}` },
  { ...base, key: "firstName", label: "First name", type: "text", operators: ["contains", "eq", "isNull"], sortable: true, column: sql`${leads.firstName}` },
  { ...base, key: "lastName", label: "Last name", type: "text", operators: ["contains", "eq", "isNull"], sortable: true, column: sql`${leads.lastName}` },
  { ...base, key: "companyName", label: "Company name", type: "text", operators: ["contains", "eq", "isNull"], sortable: true, column: sql`${leads.companyName}` },
  { ...base, key: "email", label: "Email", type: "text", operators: ["contains", "eq", "isNull"], sortable: false, column: sql`${leads.email}` },
  { ...base, key: "phone", label: "Phone", type: "text", operators: ["eq", "isNull"], sortable: false, column: sql`${leads.phone}`, normalize: compactPhone },
  { ...base, key: "owner", label: "Owner", type: "membership", operators: ["eq", "in", "isNull"], sortable: false, column: sql`${leads.ownerMembershipId}` },
  { ...base, key: "createdAt", label: "Created", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${leads.createdAt}` },
  { ...base, key: "updatedAt", label: "Last updated", type: "timestamp", operators: ["gte", "lte"], sortable: true, column: sql`${leads.updatedAt}` },
];

/**
 * The fields a member filters, sorts and shows leads by in this workspace: the built-in ones, with the source choices
 * from the workspace's pick list, then the workspace's own fields (`custom.<key>`). Read once per unit of work.
 */
export async function leadQueryFields(tx: Transaction, workspaceId: string): Promise<QueryField[]> {
  const sources = await pickListChoices(tx, workspaceId, "LEAD_SOURCE");
  const tags = await tagDescriptor(tx, workspaceId, sql`${leads.tagIds}`);
  const custom = await customDescriptors(tx, workspaceId, "LEAD", sql`${leads.customValues}`);
  const score = await scoreDescriptors(tx, workspaceId);
  return [...leadFields.map((field) => (field.key === "source" ? { ...field, options: sources } : field)), ...score, tags, ...custom];
}

/** The score and its band, once the workspace scores its leads; the choices are the active model's bands. */
async function scoreDescriptors(tx: Transaction, workspaceId: string): Promise<QueryField[]> {
  const [model] = await tx
    .select({ bands: scoringModels.bands })
    .from(scoringModels)
    .where(and(eq(scoringModels.workspaceId, workspaceId), eq(scoringModels.status, "ACTIVE")));
  if (!model) return [];
  return [
    { ...base, key: "score", label: "Score", type: "number", operators: ["gte", "lte", "eq", "isNull"], sortable: true, column: sql`${leads.score}` },
    { ...base, key: "scoreBand", label: "Score band", type: "enum", operators: ["eq", "in", "isNull"], sortable: false, options: model.bands.map(({ name }) => ({ value: name, label: name })), column: sql`${leads.scoreBand}` },
  ];
}
