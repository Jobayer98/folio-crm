// Customers' public interface for routes and other web features.
export { CompaniesList } from "./companies-list";
export { CompanyDetail } from "./company-detail";
export { ContactDetail } from "./contact-detail";
export { ContactsList } from "./contacts-list";
// Shared record pieces for Leads (BR-LEA-011 and BR-LEA-016 follow the Customers phone and owner rules).
export { useOwnerOptions, type OwnerOption } from "./owners";
export { PhoneFields, checkPhone } from "./phone-fields";
export { ContactMethodGroup } from "./contact-method";
export { ReassignDialog, type ReassignCommand } from "./reassign-dialog";
