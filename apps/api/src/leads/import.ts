import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { contactMethodMessage } from "@folio/contracts/leads";
import { importableCustomFields } from "../customization/public.js";
import { ImportParticipants, Participants, type ImportField } from "../platform/public.js";

/** Lead fields a CSV column may fill (Data transfer BR-DAT-004); the company is the free-text company name. */
const builtIn: ImportField[] = [
  { key: "firstName", label: "First name", required: false, aliases: ["first", "given name", "forename"] },
  { key: "lastName", label: "Last name", required: true, aliases: ["last", "surname", "family name", "name"] },
  { key: "companyName", label: "Company name", required: false, aliases: ["company", "organisation", "organization", "business"] },
  { key: "email", label: "Email", required: false, aliases: ["e-mail", "email address", "mail"] },
  { key: "phone", label: "Phone", required: false, aliases: ["telephone", "tel", "mobile", "phone number"] },
  { key: "source", label: "Source", required: false, aliases: ["lead source", "channel"] },
  { key: "owner", label: "Owner", required: false, aliases: ["owner email", "assigned to", "rep"] },
];

/** Registers leads as importable records (Data transfer §H). */
@Injectable()
export class LeadImport implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ImportParticipants, {
      name: "leads.leads",
      impl: {
        entity: "LEAD",
        groups: [{ fields: ["email", "phone"], message: contactMethodMessage }],
        fields: async (tx, workspaceId) => [...builtIn, ...(await importableCustomFields(tx, workspaceId, "LEAD"))],
      },
    });
  }
}
