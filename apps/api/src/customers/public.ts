// Customers' public interface. Other contexts import only from here.
// Leads shares the duplicate-hint limit and reads typed phones by the same rule (BR-LEA-011, BR-CUS-013).
// Sales attaches companies and contacts to deals through `assertVisible` and shows them through `summaries`.
export { hintPhone, limitDuplicateHints } from "./records.js";
export { assertVisible, summaries, type CustomerIds, type CustomerSummary } from "./references.js";
// Conversations applies its scope through the contacts and companies a member can see (BR-COM-006).
export { mergeValues, visibleCustomerIds } from "./references.js";
// Calendar emails a contact the invitation to a meeting, and shows that address to who can see the contact.
export { contactAddress, visibleAddresses } from "./references.js";
// Engagement composes a company's timeline from its visible contacts through `contactIdsForCompany`.
export { contactIdsForCompany } from "./references.js";
// Leads converts leads through `assertReusable` and `createForConversion`.
export { assertReusable, createForConversion, type ConversionContactFields } from "./conversion.js";
// Analytics runs filters over visible companies and contacts through `CustomerQueries`.
export { CustomerQueries } from "./queries.js";
export { CompanyListResponse, ContactListResponse } from "./types.js";
// Acquisition records which contacts a captured lead matches (IDs only, regardless of visibility). Conversations links
// email to contacts and suggests companies by domain the same way. Sales operations names the customer on a quote.
// The platform's console counts what a business has, never what it is.
export { recordCounts } from "./integration.js";
// Support takes a ticket's company from its requester.
export { companyIdsByDomain, companyOfContact, customerNames, duplicateContactIds, findActiveContactIdsByEmail } from "./integration.js";
// Sales, Leads and Engagement re-point their references to a merged contact or company through `merge` participants.
export { MergeParticipants, columnMerge, type MergeMove, type MergeParticipant, type MergeTarget } from "./merge-kind.js";
// The public API runs the same commands as a key's principal.
export { Companies, type CompanyView } from "./companies.js";
export { Contacts, type ContactView } from "./contacts.js";
// Automation starts rules on new contacts and companies, evaluates conditions over them, and tags and updates them.
export { companyCreatedEvent, contactCreatedEvent, type CompanyCreatedPayloadV1, type ContactCreatedPayloadV1 } from "./events.js";
export { companyConditionTarget, contactConditionTarget } from "./conditions.js";
export { companyFacts, contactFacts } from "./references.js";
// Files lets a member attach a file to a contact or company as they may change it.
export { companyAccess, contactAccess } from "./references.js";
// Conversations records what a merged contact says later with the contact it was merged into.
export { lockSurvivor, survivorsOf } from "./references.js";
