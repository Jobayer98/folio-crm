import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { contactMethodMessage, createCompanyInput, createContactInput } from "@folio/contracts/customers";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { importTextReader, importableCustomFields, type ImportTextReader } from "../customization/public.js";
import {
  ImportParticipants,
  Participants,
  cell,
  createUnlessDuplicate,
  customCells,
  invalid,
  oncePerBatch,
  type ImportActor,
  type ImportField,
  type ImportPlacement,
  type ImportRow,
  type Transaction,
} from "../platform/public.js";
import { recordScope, type RecordScope } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";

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

const sees = (scope: RecordScope, ownerId: string | null) => scope.allows(ownerId);

/**
 * Registers companies and contacts as importable records (Data transfer §H). Rows are created through the owners' own
 * create rules. A company is a duplicate when an active company has the same normalized domain; a contact when an
 * active contact has the same normalized email (BR-DAT-007).
 */
@Injectable()
export class CustomerImport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Companies) private readonly companies: Companies,
    @Inject(Contacts) private readonly contacts: Contacts,
  ) {}

  onModuleInit() {
    this.participants.register(ImportParticipants, {
      name: "customers.companies",
      impl: {
        entity: "COMPANY",
        groups: [],
        fields: async (tx, workspaceId) => [...companyFields, ...(await importableCustomFields(tx, workspaceId, "COMPANY"))],
        place: (tx, actor, row) => this.placeCompany(tx, actor, row),
      },
    });
    this.participants.register(ImportParticipants, {
      name: "customers.contacts",
      impl: {
        entity: "CONTACT",
        groups: [{ fields: ["email", "phone"], message: contactMethodMessage }],
        fields: async (tx, workspaceId) => [...contactFields, ...(await importableCustomFields(tx, workspaceId, "CONTACT"))],
        place: (tx, actor, row) => this.placeContact(tx, actor, row),
      },
    });
  }

  private async placeCompany(tx: Transaction, actor: ImportActor, row: ImportRow): Promise<ImportPlacement> {
    const reader = await oncePerBatch<ImportTextReader>(row.batch, "companies.reader", () => importTextReader(tx, actor.workspaceId, "COMPANY"));
    const stageText = cell(row.values, "lifecycleStage");
    const custom = customCells(row.values);
    const input = createCompanyInput.safeParse({
      name: cell(row.values, "name"),
      domain: cell(row.values, "domain"),
      website: cell(row.values, "website"),
      industry: cell(row.values, "industry"),
      phone: cell(row.values, "phone"),
      lifecycleStage: stageText === undefined ? undefined : reader.option("LIFECYCLE_STAGE", stageText),
      ownerMembershipId: row.ownerMembershipId,
      customFields: Object.keys(custom).length ? reader.custom(custom) : undefined,
    });
    if (!input.success) throw invalid(input.error);
    return createUnlessDuplicate(
      tx,
      async (sp) => ({ id: (await this.companies.createIn(sp, actor, input.data, row.importJobId)).id, warnings: [] }),
      async (sp, id) => {
        const [made] = await sp.select({ domain: companies.domain }).from(companies).where(and(eq(companies.workspaceId, actor.workspaceId), eq(companies.id, id)));
        if (!made?.domain) return { keys: [], duplicate: null };
        const [existing] = await sp
          .select({ id: companies.id, owner: companies.ownerMembershipId })
          .from(companies)
          .where(and(eq(companies.workspaceId, actor.workspaceId), ne(companies.id, id), isNull(companies.archivedAt), eq(companies.domain, made.domain)))
          .limit(1);
        const keys = [`domain:${made.domain}`];
        if (!existing) return { keys, duplicate: null };
        const scope = await recordScope(sp, actor, "companies.read");
        return { keys, duplicate: { field: "domain", id: sees(scope, existing.owner) ? existing.id : null } };
      },
    );
  }

  private async placeContact(tx: Transaction, actor: ImportActor, row: ImportRow): Promise<ImportPlacement> {
    const reader = await oncePerBatch<ImportTextReader>(row.batch, "contacts.reader", () => importTextReader(tx, actor.workspaceId, "CONTACT"));
    const scope = await oncePerBatch<RecordScope>(row.batch, "contacts.scope", () => recordScope(tx, actor, "contacts.read"));
    const companyScope = await oncePerBatch<RecordScope>(row.batch, "companies.scope", () => recordScope(tx, actor, "companies.read"));
    const stageText = cell(row.values, "lifecycleStage");
    const custom = customCells(row.values);
    const email = cell(row.values, "email");
    const warnings: string[] = [];
    // BR-DAT-007: an active contact with this email is a duplicate, checked before anything is written.
    if (email) {
      const [existing] = await tx
        .select({ id: contacts.id, owner: contacts.ownerMembershipId })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), isNull(contacts.archivedAt), eq(contacts.normalizedEmail, email.toLowerCase())))
        .limit(1);
      if (existing) {
        return { kind: "DUPLICATE", field: "email", duplicateOfId: sees(scope, existing.owner) ? existing.id : null, keys: [`email:${email.toLowerCase()}`], warnings };
      }
    }
    const input = createContactInput.safeParse({
      firstName: cell(row.values, "firstName"),
      lastName: cell(row.values, "lastName"),
      email,
      phone: cell(row.values, "phone"),
      jobTitle: cell(row.values, "jobTitle"),
      lifecycleStage: stageText === undefined ? undefined : reader.option("LIFECYCLE_STAGE", stageText),
      ownerMembershipId: row.ownerMembershipId,
      customFields: Object.keys(custom).length ? reader.custom(custom) : undefined,
    });
    if (!input.success) throw invalid(input.error);
    const companyName = cell(row.values, "company");
    let companyId: string | undefined;
    if (companyName) {
      // BR-DAT-006: an active company the importer can see with exactly this name, ignoring case and outer spaces.
      const named = await tx
        .select({ id: companies.id, owner: companies.ownerMembershipId })
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), isNull(companies.archivedAt), eq(sql`lower(btrim(${companies.name}))`, companyName.toLowerCase())))
        .orderBy(asc(companies.createdAt), asc(companies.id));
      const visible = named.filter((company) => sees(companyScope, company.owner));
      if (visible.length === 1) companyId = visible[0]?.id;
      else if (visible.length > 1) warnings.push("COMPANY_AMBIGUOUS");
      else if (row.createMissingCompanies) {
        const company = createCompanyInput.safeParse({ name: companyName, ownerMembershipId: row.ownerMembershipId });
        if (!company.success) throw invalid(company.error);
        companyId = (await this.companies.createIn(tx, actor, company.data, row.importJobId)).id;
      } else warnings.push("COMPANY_NOT_FOUND");
    }
    const made = await this.contacts.createIn(tx, actor, { ...input.data, ...(companyId ? { companyId } : {}) }, row.importJobId);
    return { kind: "CREATED", id: made.id, keys: made.email ? [`email:${made.email.toLowerCase()}`] : [], warnings };
  }
}
