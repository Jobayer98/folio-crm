import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { contactMethodMessage, createLeadInput } from "@folio/contracts/leads";
import { leads } from "@folio/database/schema/leads";
import { and, eq, isNull, ne, or, type SQL } from "drizzle-orm";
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
  type ImportRow,
  type Transaction,
} from "../platform/public.js";
import { visibilityScope } from "../tenancy/public.js";
import { Leads } from "./leads.js";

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

/**
 * Registers leads as importable records (Data transfer §H). A row is created through `createLead`'s own rules; it is a
 * duplicate when an active lead has the same normalized email or phone (BR-DAT-007).
 */
@Injectable()
export class LeadImport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Leads) private readonly leads: Leads,
  ) {}

  onModuleInit() {
    this.participants.register(ImportParticipants, {
      name: "leads.leads",
      impl: {
        entity: "LEAD",
        groups: [{ fields: ["email", "phone"], message: contactMethodMessage }],
        fields: async (tx, workspaceId) => [...builtIn, ...(await importableCustomFields(tx, workspaceId, "LEAD"))],
        place: (tx, actor, row) => this.place(tx, actor, row),
      },
    });
  }

  private async place(tx: Transaction, actor: ImportActor, row: ImportRow) {
    const reader = await oncePerBatch<ImportTextReader>(row.batch, "leads.reader", () => importTextReader(tx, actor.workspaceId, "LEAD"));
    const source = cell(row.values, "source");
    const custom = customCells(row.values);
    const input = createLeadInput.safeParse({
      firstName: cell(row.values, "firstName"),
      lastName: cell(row.values, "lastName"),
      companyName: cell(row.values, "companyName"),
      email: cell(row.values, "email"),
      phone: cell(row.values, "phone"),
      source: source === undefined ? undefined : reader.option("LEAD_SOURCE", source),
      ownerMembershipId: row.ownerMembershipId,
      customFields: Object.keys(custom).length ? reader.custom(custom) : undefined,
    });
    if (!input.success) throw invalid(input.error);
    return createUnlessDuplicate(
      tx,
      async (sp) => ({ id: (await this.leads.createIn(sp, actor, input.data, row.importJobId)).id, warnings: [] }),
      (sp, id) => match(sp, actor, id),
    );
  }
}

/** The new lead's keys and an existing active lead with the same normalized email or phone, if any. */
async function match(tx: Transaction, actor: ImportActor, id: string) {
  const [made] = await tx
    .select({ email: leads.normalizedEmail, phone: leads.phone })
    .from(leads)
    .where(and(eq(leads.workspaceId, actor.workspaceId), eq(leads.id, id)));
  const keys = [...(made?.email ? [`email:${made.email}`] : []), ...(made?.phone ? [`phone:${made.phone}`] : [])];
  const same: SQL[] = [];
  if (made?.email) same.push(eq(leads.normalizedEmail, made.email));
  if (made?.phone) same.push(eq(leads.phone, made.phone));
  if (same.length === 0) return { keys, duplicate: null };
  const found = await tx
    .select({ id: leads.id, email: leads.normalizedEmail, owner: leads.ownerMembershipId })
    .from(leads)
    .where(and(eq(leads.workspaceId, actor.workspaceId), ne(leads.id, id), isNull(leads.archivedAt), or(...same)))
    .limit(1);
  const existing = found[0];
  if (!existing) return { keys, duplicate: null };
  const scope = await visibilityScope(tx, actor);
  const visible = scope.all || (existing.owner !== null && scope.membershipIds.includes(existing.owner));
  return { keys, duplicate: { field: made?.email && existing.email === made.email ? "email" : "phone", id: visible ? existing.id : null } };
}
