import { type CreateTemplateInput, type MergeField, type RenderTemplateInput, type UpdateTemplateInput, mergeFields } from "@folio/contracts/communication";
import { messageTemplates as templates } from "@folio/database/schema/communication";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { mergeValues as customerValues } from "../customers/public.js";
import { mergeValues as leadValues } from "../leads/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import type { MessageTemplate, RenderedTemplate } from "./types.js";

type Row = typeof templates.$inferSelect;
type Values = Partial<Record<MergeField, string | null>>;

const forbidden = () => apiError(403, "FORBIDDEN", "You don't have permission to manage shared templates.");
/** Anything between double braces; what is not in the closed list counts as unknown. */
const FIELD = /\{\{\s*([^{}]{1,100}?)\s*\}\}/g;
/** A value goes in as one line of plain text, so a name can add neither lines nor headers. */
const clean = (value: string) => value.replace(/[\p{Cc}\p{Cs}]+/gu, " ").trim();

/**
 * Fills a template's fields (BR-COM-010). Each text is read once, so a value that itself looks like a field stays as
 * it is. An unknown field, or one without a value, comes out empty and is named in `missing`.
 */
export function fillTemplate(template: { subject: string; body: string }, values: Values): RenderedTemplate {
  const missing = new Set<string>();
  const fill = (text: string) =>
    text.replace(FIELD, (_, name: string) => {
      const field = mergeFields.find((known) => known === name);
      const value = field ? clean(values[field] ?? "") : "";
      if (!value) missing.add(name);
      return value;
    });
  const subject = fill(template.subject);
  return { subject, body: fill(template.body), missing: [...missing] };
}

/**
 * Saved email texts (BR-COM-010). Every member keeps their own; shared ones are readable by everyone and changed only
 * with `templates.manage`. Another member's own template answers 404.
 */
@Injectable()
export class MessageTemplates {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  async list(actor: ActorContext) {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select()
        .from(templates)
        .where(and(eq(templates.workspaceId, actor.workspaceId), this.readable(actor)))
        .orderBy(sql`lower(${templates.name})`, asc(templates.id)),
    );
    return { data: await this.views(actor, rows) };
  }

  async create(actor: ActorContext, input: CreateTemplateInput) {
    if (input.visibility === "SHARED" && !can(actor, "templates.manage")) throw forbidden();
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [created] = await tx
        .insert(templates)
        .values({ workspaceId: actor.workspaceId, ownerMembershipId: actor.membershipId, name: input.name, subject: input.subject ?? "", body: input.body, visibility: input.visibility })
        .returning();
      if (!created) throw new Error("A template insert returns its row.");
      await this.audit(tx, actor, "template.created", created.id, { visibility: created.visibility });
      return created;
    });
    return this.answer(actor, row);
  }

  async update(actor: ActorContext, templateId: string, input: UpdateTemplateInput) {
    const { expectedVersion, name, subject, body, visibility } = input;
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const current = await this.editable(tx, actor, templateId);
      if (visibility === "SHARED" && !can(actor, "templates.manage")) throw forbidden();
      if (current.version !== expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This template changed since you loaded it. Reload and try again.");
      const changes = {
        ...(name === undefined ? {} : { name }),
        ...(subject === undefined ? {} : { subject }),
        ...(body === undefined ? {} : { body }),
        ...(visibility === undefined ? {} : { visibility }),
      };
      const [updated] = await tx
        .update(templates)
        .set({ ...changes, version: sql`${templates.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(templates.workspaceId, actor.workspaceId), eq(templates.id, templateId)))
        .returning();
      if (!updated) throw new Error("A locked template can be updated.");
      await this.audit(tx, actor, "template.updated", templateId, { fields: Object.keys(changes) });
      return updated;
    });
    return this.answer(actor, row);
  }

  async delete(actor: ActorContext, templateId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await this.editable(tx, actor, templateId);
      await tx.delete(templates).where(and(eq(templates.workspaceId, actor.workspaceId), eq(templates.id, templateId)));
      await this.audit(tx, actor, "template.deleted", templateId, {});
    });
  }

  /** `renderTemplate`: the text for the given records, which the caller must be able to see. */
  async render(actor: ActorContext, templateId: string, input: RenderTemplateInput): Promise<{ data: RenderedTemplate }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [template] = await tx
        .select()
        .from(templates)
        .where(and(eq(templates.workspaceId, actor.workspaceId), eq(templates.id, templateId), this.readable(actor)));
      if (!template) throw notFound();
      const customer = await customerValues(tx, actor, input);
      const lead = input.leadId ? await leadValues(tx, actor, input.leadId) : null;
      const person = (await this.identity.describeUsers([actor.userId], tx)).get(actor.userId);
      const values: Values = {
        "contact.firstName": customer.contact?.firstName ?? null,
        "contact.lastName": customer.contact?.lastName ?? null,
        "contact.fullName": customer.contact?.fullName ?? null,
        "company.name": customer.companyName ?? lead?.companyName ?? null,
        "lead.firstName": lead?.firstName ?? null,
        "lead.lastName": lead?.lastName ?? null,
        "member.fullName": person?.name ?? null,
        "member.email": person?.email ?? null,
        "workspace.name": (await workspaceSettings(tx, actor.workspaceId)).name,
      };
      return { data: fillTemplate(template, values) };
    });
  }

  private readable(actor: ActorContext) {
    return or(eq(templates.visibility, "SHARED"), eq(templates.ownerMembershipId, actor.membershipId));
  }

  /** The template, locked: 404 when the actor cannot read it, 403 when it is shared and they may not manage it. */
  private async editable(tx: Transaction, actor: ActorContext, templateId: string): Promise<Row> {
    const [row] = await tx
      .select()
      .from(templates)
      .where(and(eq(templates.workspaceId, actor.workspaceId), eq(templates.id, templateId), this.readable(actor)))
      .for("update");
    if (!row) throw notFound();
    if (!canEdit(actor, row)) throw forbidden();
    return row;
  }

  private audit(tx: Transaction, actor: ActorContext, action: string, entityId: string, changes: Record<string, string | string[]>) {
    return append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, { action, entityType: "message-template", entityId, changes });
  }

  private async answer(actor: ActorContext, row: Row): Promise<{ data: MessageTemplate }> {
    const [view] = await this.views(actor, [row]);
    if (!view) throw new Error("One row gives one view.");
    return { data: view };
  }

  private async views(actor: ActorContext, rows: readonly Row[]): Promise<MessageTemplate[]> {
    const names = await this.members.describeMembers(actor, rows.map((row) => row.ownerMembershipId));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      subject: row.subject,
      body: row.body,
      visibility: row.visibility,
      owner: { membershipId: row.ownerMembershipId, name: names.get(row.ownerMembershipId)?.name ?? "Unknown member" },
      canEdit: canEdit(actor, row),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }));
  }
}

const canEdit = (actor: ActorContext, row: Row) => (row.visibility === "SHARED" ? can(actor, "templates.manage") : row.ownerMembershipId === actor.membershipId);
