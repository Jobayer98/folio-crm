import type { StoredMeeting } from "../calendar/public.js";
import type { CompanyView, ContactView } from "../customers/public.js";
import type { LeadView } from "../leads/public.js";
import type { DealView } from "../sales/public.js";
import type { StoredTicket } from "../support/public.js";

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

/** What a webhook sends of a deal. v1 has no deals yet; when it does, this is their shape. */
export const publicDeal = (view: DealView) => ({
  ...pick(view, ["id", "title", "amount", "closingAmount", "ownerMembershipId", "expectedCloseDate", "customFields", "tagIds", "closedAt", "lostReason", "archivedAt", "version", "createdAt", "updatedAt"]),
  pipeline: pick(view.pipeline, ["id", "name"]),
  stage: pick(view.stage, ["id", "name", "category"]),
  companyId: view.company?.id ?? null,
  contacts: view.contacts.map((contact) => pick(contact, ["contactId", "isPrimary"])),
});

/** What a webhook sends of a meeting, without the notes: they hold what a visitor wrote. v1 has no meetings yet; when it does, this is their shape. */
export const publicMeeting = (view: StoredMeeting) =>
  pick(view, ["id", "title", "startsAt", "endsAt", "timeZone", "location", "status", "organizerMembershipId", "leadId", "contactId", "dealId", "bookingPageId", "version", "createdAt", "updatedAt"]);

/** What a webhook sends of a ticket. v1 has no tickets yet; when it does, this is their shape. */
export const publicTicket = (view: StoredTicket) =>
  pick(view, ["id", "number", "subject", "status", "priority", "category", "requesterContactId", "companyId", "assigneeMembershipId", "teamId", "version", "createdAt", "updatedAt"]);
