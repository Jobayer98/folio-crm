// Customers' public interface for routes and other web features.
export { CompaniesList } from "./companies-list";
export { CompanyDetail, CompanySkeleton } from "./company-detail";
export { ContactDetail, ContactSkeleton } from "./contact-detail";
export { ContactsList } from "./contacts-list";
// Shared record pieces for Leads (BR-LEA-011 and BR-LEA-016 follow the Customers phone and owner rules).
export { useOwnerOptions, type OwnerOption } from "./owners";
export { PhoneFields, checkPhone } from "./phone-fields";
export { ContactMethodGroup } from "./contact-method";
export { ReassignDialog, type ReassignCommand } from "./reassign-dialog";
// Duplicate hints: Leads shows look-alike leads and contacts in one panel.
export { CompanyHints, DuplicateHintPanel, companyHintInput, matchReason, personHintInput, type DuplicateHint } from "./duplicate-hints";
export { hintsApi, personHintParams, type PersonHintInput } from "./api";
export { useContact, useCompanyNames, useContactTotal, useDuplicateHints } from "./queries";
// Pickers for records that link to companies and contacts (Sales: a deal's company and contacts).
export { CompanyPicker } from "./company-picker";
export { companyChoice } from "./company-choice";
export { ContactPicker } from "./contact-picker";
export { companyList } from "./company-columns";
export { contactList } from "./contact-columns";
