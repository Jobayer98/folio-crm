import type { CompanyView, ContactView } from "../customers/public.js";
import type { LeadView } from "../leads/public.js";

// What v1 answers with. Written out field by field, so a field added to the internal views is never published by
// accident; v1 only ever gains fields.

const pick = <T extends object, K extends keyof T>(view: T, keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, view[key]])) as Pick<T, K>;

export const publicLead = (view: LeadView) =>
  pick(view, ["id", "firstName", "lastName", "companyName", "email", "phone", "source", "status", "customFields", "tagIds", "ownerMembershipId", "archivedAt", "version", "createdAt", "updatedAt"]);

/** `companyRestricted` says that the contact has a company the key may not read. */
export const publicContact = (view: ContactView) =>
  pick(view, ["id", "firstName", "lastName", "email", "phone", "jobTitle", "lifecycleStage", "companyId", "companyRestricted", "customFields", "tagIds", "ownerMembershipId", "archivedAt", "mergedIntoId", "version", "createdAt", "updatedAt"]);

export const publicCompany = (view: CompanyView) =>
  pick(view, ["id", "name", "domain", "website", "industry", "phone", "address", "lifecycleStage", "customFields", "tagIds", "ownerMembershipId", "archivedAt", "mergedIntoId", "version", "createdAt", "updatedAt"]);
