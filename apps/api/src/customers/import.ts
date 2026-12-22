import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { contactMethodMessage } from "@folio/contracts/customers";
import { importableCustomFields } from "../customization/public.js";
import { ImportParticipants, Participants, type ImportField } from "../platform/public.js";

const owner: ImportField = { key: "owner", label: "Owner", required: false, aliases: ["owner email", "assigned to", "account owner"] };
const stage: ImportField = { key: "lifecycleStage", label: "Lifecycle stage", required: false, aliases: ["stage", "lifecycle"] };

/** Company fields a CSV column may fill (Data transfer BR-DAT-004). */
const companyFields: ImportField[] = [
  { key: "name", label: "Name", required: true, aliases: ["company", "company name", "organisation", "organization", "business"] },
  { key: "domain", label: "Domain", required: false, aliases: ["email domain"] },
  { key: "website", label: "Website", required: false, aliases: ["web", "url", "site"] },
  { key: "industry", label: "Industry", required: false, aliases: ["sector"] },
  { key: "phone", label: "Phone", required: false, aliases: ["telephone", "tel", "phone number"] },
  stage,
  owner,
];

/** Contact fields a CSV column may fill (Data transfer BR-DAT-004); the company links by its exact name (BR-DAT-006). */
const contactFields: ImportField[] = [
  { key: "firstName", label: "First name", required: false, aliases: ["first", "given name", "forename"] },
  { key: "lastName", label: "Last name", required: true, aliases: ["last", "surname", "family name", "name"] },
  { key: "email", label: "Email", required: false, aliases: ["e-mail", "email address", "mail"] },
  { key: "phone", label: "Phone", required: false, aliases: ["telephone", "tel", "mobile", "phone number"] },
  { key: "jobTitle", label: "Job title", required: false, aliases: ["title", "position", "role"] },
  { key: "company", label: "Company", required: false, aliases: ["company name", "organisation", "organization", "account"] },
  stage,
  owner,
];

/** Registers companies and contacts as importable records (Data transfer §H). */
@Injectable()
export class CustomerImport implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ImportParticipants, {
      name: "customers.companies",
      impl: {
        entity: "COMPANY",
        groups: [],
        fields: async (tx, workspaceId) => [...companyFields, ...(await importableCustomFields(tx, workspaceId, "COMPANY"))],
      },
    });
    this.participants.register(ImportParticipants, {
      name: "customers.contacts",
      impl: {
        entity: "CONTACT",
        groups: [{ fields: ["email", "phone"], message: contactMethodMessage }],
        fields: async (tx, workspaceId) => [...contactFields, ...(await importableCustomFields(tx, workspaceId, "CONTACT"))],
      },
    });
  }
}
