import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  formDefinition,
  formMapping,
  starterForm,
  type CreateCaptureFormInput,
  type FormDefinition,
  type FormField,
  type ListCaptureFormsQuery,
} from "@folio/contracts/capture-forms";
import {
  captureFieldMappings as mappings,
  captureFormVersions as versions,
  captureForms as forms,
  captureSources as sources,
  leadSubmissions as submissions,
} from "@folio/database/schema/acquisition";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import { assertOption, formCustomFields } from "../customization/public.js";
import { Database, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, isActiveMember, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { invalidTransition, manager, member, ownerInactive, versionConflict } from "./sources.js";
import type { CaptureForm, CaptureFormListResponse, CaptureFormResponse } from "./types.js";

type SourceRow = typeof sources.$inferSelect;
type FormRow = typeof forms.$inferSelect;

const formInvalid = (path: string, message: string) => apiError(400, "FORM_INVALID", "Check the form and try again.", { [path]: message });
const newAddress = () => {
  const publicId = randomBytes(16).toString("base64url");
  return { publicId, publicIdHash: createHash("sha256").update(publicId).digest() };
};
const publicUrl = (publicId: string) => `${webOrigin()}/f/${publicId}`;
const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Web forms as capture sources (BR-ACQ-013 to 016): each is a `FORM` source with a public address and immutable
 * versions. A save also writes the mapping its fields stand for under the same number, so the shared processing reads a
 * form as it reads any source. The source's version is the one lock for all of it.
 */
@Injectable()
export class CaptureForms {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext, query: ListCaptureFormsQuery): Promise<CaptureFormListResponse> {
    const limit = query.limit ?? 25;
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, "forms") : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => {
      const conditions: SQL[] = [eq(sources.workspaceId, actor.workspaceId)];
      if (position) conditions.push(sql`(${sources.createdAt}, ${sources.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      return tx
        .select({ source: sources, form: forms, position: microseconds(sources.createdAt) })
        .from(sources)
        .innerJoin(forms, and(eq(forms.workspaceId, sources.workspaceId), eq(forms.sourceId, sources.id)))
        .where(and(...conditions))
        .orderBy(desc(sources.createdAt), desc(sources.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, "forms", { at: last.position, id: last.source.id }) : null,
    };
  }

  async get(actor: ActorContext, sourceId: string): Promise<CaptureFormResponse> {
    const found = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ source: sources, form: forms, version: versions })
        .from(sources)
        .innerJoin(forms, and(eq(forms.workspaceId, sources.workspaceId), eq(forms.sourceId, sources.id)))
        .innerJoin(versions, and(eq(versions.workspaceId, forms.workspaceId), eq(versions.sourceId, forms.sourceId), eq(versions.version, forms.currentVersion)))
        .where(and(eq(sources.workspaceId, actor.workspaceId), eq(sources.id, sourceId)));
      return row;
    });
    if (!found) throw notFound();
    const [view] = await this.views(actor, [found]);
    if (!view) throw notFound();
    const { version } = found;
    const author = (await this.members.describeMembers(actor, [version.createdByMembershipId])).get(version.createdByMembershipId);
    return {
      data: {
        ...view,
        title: version.title,
        fields: version.fields as FormField[],
        consent: version.consentText === null ? null : { text: version.consentText, required: version.consentRequired },
        successMessage: version.successMessage,
        redirectUrl: version.redirectUrl,
        allowedOrigins: found.form.allowedOrigins,
        savedAt: version.createdAt.toISOString(),
        savedByName: author?.name ?? null,
        embedCode: `<iframe src="${publicUrl(found.form.publicId)}" title="${escaped(version.title)}" style="width:100%;height:720px;border:0"></iframe>`,
      },
    };
  }

  /** `createCaptureForm`, idempotent: a DRAFT source with a complete first version, ready to change or activate. */
  async create(actor: ActorContext, input: CreateCaptureFormInput, key: string) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      return idempotent(tx, { scope, operation: "createCaptureForm", key, input }, async () => {
        const owner = input.defaultOwnerMembershipId ?? null;
        if (owner && !(await isActiveMember(tx, caller, owner))) throw ownerInactive();
        await assertOption(tx, caller.workspaceId, "LEAD_SOURCE", input.leadSource, "leadSource");
        const id = randomUUID();
        await tx.insert(sources).values({
          id,
          workspaceId: caller.workspaceId,
          kind: "FORM",
          displayName: input.displayName,
          leadSource: input.leadSource,
          ownerSetting: input.ownerSetting ?? "MEMBER",
          defaultOwnerMembershipId: owner,
          createdByMembershipId: caller.membershipId,
        });
        await tx.insert(forms).values({ sourceId: id, workspaceId: caller.workspaceId, ...newAddress() });
        await this.addVersion(tx, caller, id, 1, starterForm(input.displayName));
        await tx.update(sources).set({ currentMappingVersion: 1 }).where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, id)));
        await append(tx, member(caller), {
          action: "capture-source.created",
          entityType: "capture-source",
          entityId: id,
          changes: { kind: "FORM", displayName: input.displayName, leadSource: input.leadSource, ownerSetting: input.ownerSetting ?? "MEMBER", defaultOwnerMembershipId: owner, status: "DRAFT" },
        });
        return { status: 201, body: { sourceId: id } };
      });
    });
    return { status: result.status, body: await this.get(actor, result.body.sourceId) };
  }

  /** `saveCaptureFormVersion`: the next version, shown from now on (BR-ACQ-015). Pages already open keep theirs. */
  async save(actor: ActorContext, sourceId: string, expectedVersion: number, definition: unknown): Promise<CaptureFormResponse> {
    const parsed = parseDefinition(definition);
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const { source, form } = await this.lock(tx, caller, sourceId, expectedVersion);
      if (source.status === "ARCHIVED") throw invalidTransition("An archived form cannot change.");
      await assertCustomFields(tx, caller.workspaceId, parsed);
      const next = form.currentVersion + 1;
      await this.addVersion(tx, caller, sourceId, next, parsed);
      await tx
        .update(forms)
        .set({ currentVersion: next, allowedOrigins: parsed.allowedOrigins })
        .where(and(eq(forms.workspaceId, caller.workspaceId), eq(forms.sourceId, sourceId)));
      await this.touch(tx, caller, sourceId, { currentMappingVersion: next });
      const moved = JSON.stringify(form.allowedOrigins) !== JSON.stringify(parsed.allowedOrigins);
      await append(tx, member(caller), {
        action: "capture-source.form-saved",
        entityType: "capture-source",
        entityId: sourceId,
        changes: { formVersion: next, ...(moved ? { allowedOrigins: { old: form.allowedOrigins, new: parsed.allowedOrigins } } : {}) },
      });
    });
    return this.get(actor, sourceId);
  }

  /** `rotateCaptureFormAddress`: a new public address; the old one is unknown from the moment this commits. */
  async rotate(actor: ActorContext, sourceId: string, expectedVersion: number): Promise<CaptureFormResponse> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const { source } = await this.lock(tx, caller, sourceId, expectedVersion);
      if (source.status === "ARCHIVED") throw invalidTransition("An archived form cannot change.");
      await tx.update(forms).set(newAddress()).where(and(eq(forms.workspaceId, caller.workspaceId), eq(forms.sourceId, sourceId)));
      await this.touch(tx, caller, sourceId, {});
      await append(tx, member(caller), { action: "capture-source.address-changed", entityType: "capture-source", entityId: sourceId, changes: {} });
    });
    return this.get(actor, sourceId);
  }

  private async addVersion(tx: Transaction, caller: ActorContext, sourceId: string, version: number, form: FormDefinition) {
    const common = { workspaceId: caller.workspaceId, sourceId, version, createdByMembershipId: caller.membershipId };
    await tx.insert(versions).values({
      ...common,
      title: form.title,
      fields: form.fields,
      consentText: form.consent?.text ?? null,
      consentRequired: form.consent?.required ?? false,
      successMessage: form.successMessage,
      redirectUrl: form.redirectUrl,
    });
    await tx.insert(mappings).values({ ...common, rules: formMapping(form.fields) });
  }

  private touch(tx: Transaction, caller: ActorContext, sourceId: string, set: Partial<typeof sources.$inferInsert>) {
    return tx
      .update(sources)
      .set({ ...set, version: sql`${sources.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)));
  }

  private async lock(tx: Transaction, caller: ActorContext, sourceId: string, expectedVersion: number): Promise<{ source: SourceRow; form: FormRow }> {
    const [source] = await tx
      .select()
      .from(sources)
      .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId), eq(sources.kind, "FORM")))
      .for("update");
    if (!source) throw notFound();
    if (source.version !== expectedVersion) throw versionConflict();
    const [form] = await tx.select().from(forms).where(and(eq(forms.workspaceId, caller.workspaceId), eq(forms.sourceId, sourceId)));
    if (!form) throw new Error("A form source always has its form.");
    return { source, form };
  }

  private async views(actor: ActorContext, rows: { source: SourceRow; form: FormRow }[]): Promise<CaptureForm[]> {
    if (rows.length === 0) return [];
    const owners = await this.members.describeMembers(
      actor,
      rows.flatMap(({ source }) => (source.defaultOwnerMembershipId ? [source.defaultOwnerMembershipId] : [])),
    );
    const counts = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({
          sourceId: submissions.sourceId,
          created: sql<number>`count(*) filter (where ${submissions.outcome} = 'CREATED')::int`,
          spam: sql<number>`count(*) filter (where ${submissions.rejectionCode} = 'SPAM_SUSPECTED')::int`,
          rejected: sql<number>`count(*) filter (where ${submissions.outcome} = 'REJECTED')::int`,
        })
        .from(submissions)
        .where(
          and(
            eq(submissions.workspaceId, actor.workspaceId),
            inArray(
              submissions.sourceId,
              rows.map(({ source }) => source.id),
            ),
            sql`${submissions.receivedAt} >= statement_timestamp() - interval '7 days'`,
          ),
        )
        .groupBy(submissions.sourceId),
    );
    const bySource = new Map(counts.map((count) => [count.sourceId, count]));
    return rows.map(({ source, form }) => {
      const owner = source.defaultOwnerMembershipId ? owners.get(source.defaultOwnerMembershipId) : undefined;
      const count = bySource.get(source.id);
      return {
        id: source.id,
        displayName: source.displayName,
        status: source.status,
        leadSource: source.leadSource,
        ownerSetting: source.ownerSetting,
        defaultOwner: owner ? { membershipId: owner.membershipId, name: owner.name } : null,
        attentionCode: source.attentionCode,
        formVersion: form.currentVersion,
        publicUrl: publicUrl(form.publicId),
        lastSevenDays: { created: count?.created ?? 0, spam: count?.spam ?? 0, otherRejected: (count?.rejected ?? 0) - (count?.spam ?? 0) },
        version: source.version,
        createdAt: source.createdAt.toISOString(),
        updatedAt: source.updatedAt.toISOString(),
        archivedAt: source.archivedAt?.toISOString() ?? null,
      };
    });
  }
}

/** The rules' verdict as 400 FORM_INVALID, naming the first field that breaks one (BR-ACQ-014). */
function parseDefinition(definition: unknown): FormDefinition {
  const parsed = formDefinition.safeParse(definition);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const path = issue?.code === "unrecognized_keys" ? [...issue.path, issue.keys[0] ?? ""] : (issue?.path ?? []);
  throw formInvalid(path.join(".") || "body", issue?.message ?? "Check this field.");
}

/** The workspace's own fields on a form exist, are not archived, and a hidden one names an option of its pick list. */
async function assertCustomFields(tx: Transaction, workspaceId: string, form: FormDefinition) {
  if (!form.fields.some((field) => field.key.startsWith("custom."))) return;
  const known = new Map((await formCustomFields(tx, workspaceId, "LEAD")).map((field) => [`custom.${field.key}`, field]));
  form.fields.forEach((field, place) => {
    if (!field.key.startsWith("custom.")) return;
    const found = known.get(field.key);
    if (!found) throw formInvalid(`fields.${place}.key`, "This field no longer exists or is archived.");
    if (!field.hidden) return;
    if (found.type !== "SELECT") throw formInvalid(`fields.${place}.hidden`, "Only a pick list with one choice can be hidden.");
    if (!found.options?.some((option) => option.key === field.value)) throw formInvalid(`fields.${place}.value`, "Choose an option from the list.");
  });
}
