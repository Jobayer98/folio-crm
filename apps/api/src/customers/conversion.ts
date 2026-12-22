import { companies, contacts } from "@folio/database/schema/customers";
import { and, eq } from "drizzle-orm";
import { append } from "../audit/public.js";
import { companyCreated, contactCreated } from "./events.js";
import { apiError, notFound, type Transaction } from "../platform/public.js";
import { recordScope, type ActorContext } from "../tenancy/public.js";
import { databaseError, member, storedPhone } from "./records.js";

/** The new contact's fields, already validated by the caller's contract (`convertContactFields`). */
export interface ConversionContactFields {
  firstName?: string | null | undefined;
  lastName: string;
  email?: string | null | undefined;
  phone?: string | null | undefined;
  phoneRegion?: string | undefined;
}

/**
 * `assertReusable` (Leads conversion): each record exists, is visible to the actor (404 otherwise, the same as missing)
 * and is active (409). The rows are share-locked, so they cannot be archived before the caller's transaction commits.
 * Reuse never changes the record (BR-LEA-018).
 */
export async function assertReusable(tx: Transaction, actor: ActorContext, ids: { contactId?: string | undefined; companyId?: string | undefined }) {
  if (ids.companyId) {
    const scope = await recordScope(tx, actor, "companies.read");
    const [company] = await tx
      .select({ archivedAt: companies.archivedAt })
      .from(companies)
      .where(and(eq(companies.workspaceId, actor.workspaceId), eq(companies.id, ids.companyId), scope.condition(companies.ownerMembershipId)))
      .for("share");
    if (!company) throw notFound();
    if (company.archivedAt) throw apiError(409, "COMPANY_ARCHIVED", "The company you chose is archived.");
  }
  if (ids.contactId) {
    const scope = await recordScope(tx, actor, "contacts.read");
    const [contact] = await tx
      .select({ archivedAt: contacts.archivedAt })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, actor.workspaceId), eq(contacts.id, ids.contactId), scope.condition(contacts.ownerMembershipId)))
      .for("share");
    if (!contact) throw notFound();
    if (contact.archivedAt) throw apiError(409, "CONTACT_ARCHIVED", "The contact you chose is archived.");
  }
}

/**
 * `createForConversion`: the same validation and audit as the public creates, inside the caller's unit of work. `owner`
 * is the lead's owner, already checked to be active by the caller (BR-LEA-017); the actor's own owner rules for
 * creating records (BR-CUS-015) do not apply, because the records are the lead's. The company is created first so a new
 * contact can be linked to it, or to `linkCompanyId` when an existing company is reused. A new contact whose email an
 * active contact uses fails with 409 EMAIL_IN_USE and no details, so conversion never discloses another contact.
 */
export async function createForConversion(
  tx: Transaction,
  actor: ActorContext,
  owner: string,
  input: { contact?: ConversionContactFields | undefined; company?: { name: string } | undefined; linkCompanyId?: string | null | undefined },
): Promise<{ contactId: string | null; companyId: string | null }> {
  let companyId = input.linkCompanyId ?? null;
  if (input.company) {
    const [created] = await tx
      .insert(companies)
      .values({ workspaceId: actor.workspaceId, name: input.company.name, ownerMembershipId: owner })
      .returning({ id: companies.id, name: companies.name });
    if (!created) throw new Error("Insert returned no row.");
    await append(tx, member(actor), {
      action: "company.created",
      entityType: "company",
      entityId: created.id,
      changes: { name: created.name, ownerMembershipId: owner },
    });
    await companyCreated(tx, { companyId: created.id, ownerMembershipId: owner }, { actorMembershipId: actor.membershipId });
    companyId = created.id;
  }
  let contactId: string | null = null;
  if (input.contact) {
    const fields = input.contact;
    const phone = await storedPhone(tx, actor.workspaceId, fields.phone, fields.phoneRegion);
    let created: { id: string } | undefined;
    try {
      [created] = await tx
        .insert(contacts)
        .values({
          workspaceId: actor.workspaceId,
          firstName: fields.firstName ?? null,
          lastName: fields.lastName,
          email: fields.email ?? null,
          phone: phone ?? null,
          companyId,
          ownerMembershipId: owner,
        })
        .returning({ id: contacts.id });
    } catch (error) {
      const { code, constraint } = databaseError(error);
      if (code === "23505" && constraint === "contacts_email_active") {
        throw apiError(409, "EMAIL_IN_USE", "Another active contact already uses this email address.");
      }
      throw error;
    }
    if (!created) throw new Error("Insert returned no row.");
    const changes: Record<string, unknown> = { lastName: fields.lastName, ownerMembershipId: owner };
    if (fields.firstName) changes.firstName = fields.firstName;
    if (fields.email) changes.email = fields.email;
    if (phone) changes.phone = phone;
    if (companyId) changes.companyId = companyId;
    await append(tx, member(actor), { action: "contact.created", entityType: "contact", entityId: created.id, changes });
    await contactCreated(tx, { contactId: created.id, ownerMembershipId: owner }, { actorMembershipId: actor.membershipId });
    contactId = created.id;
  }
  return { contactId, companyId };
}
