import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  applyMapping,
  mappingComplete,
  mappingRules,
  type CreateCaptureSourceInput,
  type ListCaptureSourcesQuery,
  type MappingRule,
  type UpdateCaptureSourceInput,
} from "@folio/contracts/acquisition";
import { captureFieldMappings as mappings, captureSources as sources } from "@folio/database/schema/acquisition";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { assertOption } from "../customization/public.js";
import { IntegrationProviders, connectionSummary } from "../integrations/public.js";
import { Database, RateLimiter, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import {
  MemberDirectory,
  can,
  isActiveMember,
  resolveActor,
  workspaceSettings,
  type ActorContext,
} from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import type { CaptureSource, CaptureSourceListResponse, CaptureSourceResponse, MappingTestResponse, SavedMappingResponse } from "./types.js";

/** Mapping tests per member per minute (D121). */
const TESTS_PER_MINUTE = 20;
const SAMPLE_BYTES = 64 * 1024;

const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can manage lead capture.");
export const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This source changed since you loaded it. Reload and try again.");
export const invalidTransition = (message: string) => apiError(409, "INVALID_TRANSITION", message);
export const ownerInactive = () =>
  apiError(400, "OWNER_INACTIVE", "Choose an active member of this workspace.", { defaultOwnerMembershipId: "Choose an active member." });
export const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

type SourceRow = typeof sources.$inferSelect;
type Status = SourceRow["status"];

/** Allowed moves (BR-ACQ-001); ARCHIVED is final. */
const moves: Record<"activate" | "pause" | "archive", { from: readonly Status[]; to: Status; action: string }> = {
  activate: { from: ["DRAFT", "PAUSED"], to: "ACTIVE", action: "capture-source.activated" },
  pause: { from: ["ACTIVE"], to: "PAUSED", action: "capture-source.paused" },
  archive: { from: ["DRAFT", "ACTIVE", "PAUSED"], to: "ARCHIVED", action: "capture-source.archived" },
};

/**
 * Capture sources and their mappings (Acquisition §E–§G). Every change re-reads the caller's role in its unit of work
 * (BR-ACQ-012), checks the version, and writes one audit entry. Mapping versions are never changed (BR-ACQ-003).
 */
@Injectable()
export class CaptureSources {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async list(actor: ActorContext, query: ListCaptureSourcesQuery): Promise<CaptureSourceListResponse> {
    const limit = query.limit ?? 25;
    const filter = `${query.connectionId ?? ""}|${query.status ?? ""}`;
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => {
      const conditions: SQL[] = [eq(sources.workspaceId, actor.workspaceId)];
      if (query.connectionId) conditions.push(eq(sources.connectionId, query.connectionId));
      if (query.status) conditions.push(eq(sources.status, query.status));
      if (position) conditions.push(sql`(${sources.createdAt}, ${sources.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      return tx
        .select({ row: sources, position: microseconds(sources.createdAt) })
        .from(sources)
        .where(and(...conditions))
        .orderBy(desc(sources.createdAt), desc(sources.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page.map((entry) => entry.row)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
    };
  }

  async get(actor: ActorContext, sourceId: string): Promise<CaptureSourceResponse> {
    const { row, mapping } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [found] = await tx.select().from(sources).where(and(eq(sources.workspaceId, actor.workspaceId), eq(sources.id, sourceId)));
      if (!found) throw notFound();
      return { row: found, mapping: await this.current(tx, found) };
    });
    const [view] = await this.views(actor, [row]);
    if (!view) throw notFound();
    const rules = (mapping?.rules ?? []) as MappingRule[];
    return {
      data: {
        ...view,
        mapping: mapping ? { version: mapping.version, rules, createdAt: mapping.createdAt.toISOString() } : null,
        mappingComplete: mapping !== undefined && mappingComplete(rules),
      },
    };
  }

  /**
   * `createCaptureSource`, idempotent. A member creates the source of a connection with its own intake address (the
   * custom webhook); provider forms get theirs from discovery or their first delivery (D123, D154).
   */
  async create(actor: ActorContext, input: CreateCaptureSourceInput, key: string) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      return idempotent(tx, { scope, operation: "createCaptureSource", key, input }, async () => {
        const connection = await connectionSummary(tx, caller.workspaceId, input.connectionId);
        if (!connection) throw notFound();
        if (connection.status === "REVOKED") throw apiError(409, "CONNECTION_REVOKED", "This connection was disconnected.");
        if (this.providers.find(connection.provider)?.intake !== "PER_CONNECTION") {
          throw apiError(400, "SOURCE_NOT_SUPPORTED", "This connection's forms are set up from the provider.", { connectionId: "Choose a webhook connection." });
        }
        const owner = input.defaultOwnerMembershipId ?? null;
        if (owner && !(await isActiveMember(tx, caller, owner))) throw ownerInactive();
        await assertOption(tx, caller.workspaceId, "LEAD_SOURCE", input.leadSource, "leadSource");
        const id = randomUUID();
        try {
          await tx.transaction((step) =>
            step.insert(sources).values({
              id,
              workspaceId: caller.workspaceId,
              connectionId: input.connectionId,
              displayName: input.displayName,
              leadSource: input.leadSource,
              ownerSetting: input.ownerSetting ?? "MEMBER",
              defaultOwnerMembershipId: owner,
              createdByMembershipId: caller.membershipId,
            }),
          );
        } catch (error) {
          if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
            throw apiError(409, "SOURCE_EXISTS", "This connection already has a lead capture source.");
          }
          throw error;
        }
        await append(tx, member(caller), {
          action: "capture-source.created",
          entityType: "capture-source",
          entityId: id,
          changes: { connectionId: input.connectionId, displayName: input.displayName, leadSource: input.leadSource, ownerSetting: input.ownerSetting ?? "MEMBER", defaultOwnerMembershipId: owner, status: "DRAFT" },
        });
        return { status: 201, body: { sourceId: id } };
      });
    });
    return { status: result.status, body: await this.get(actor, result.body.sourceId) };
  }

  async update(actor: ActorContext, sourceId: string, input: UpdateCaptureSourceInput): Promise<CaptureSourceResponse> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, sourceId, input.expectedVersion);
      if (row.status === "ARCHIVED") throw invalidTransition("An archived source cannot change.");
      const changes: Record<string, unknown> = {};
      const set: Partial<typeof sources.$inferInsert> = {};
      if (input.displayName !== undefined && input.displayName !== row.displayName) {
        set.displayName = input.displayName;
        changes.displayName = { old: row.displayName, new: input.displayName };
      }
      if (input.leadSource !== undefined && input.leadSource !== row.leadSource) {
        await assertOption(tx, caller.workspaceId, "LEAD_SOURCE", input.leadSource, "leadSource", row.leadSource);
        set.leadSource = input.leadSource;
        changes.leadSource = { old: row.leadSource, new: input.leadSource };
      }
      const ownerSetting = input.ownerSetting ?? (input.defaultOwnerMembershipId ? "MEMBER" : row.ownerSetting);
      const owner = ownerSetting === "ROUTING" ? null : input.defaultOwnerMembershipId === undefined ? row.defaultOwnerMembershipId : input.defaultOwnerMembershipId;
      if (owner !== row.defaultOwnerMembershipId) {
        if (owner && !(await isActiveMember(tx, caller, owner))) throw ownerInactive();
        set.defaultOwnerMembershipId = owner;
        // A new choice settles an inactive owner (BR-ACQ-006).
        if (row.attentionCode === "ASSIGNEE_INACTIVE") set.attentionCode = null;
        changes.defaultOwnerMembershipId = { old: row.defaultOwnerMembershipId, new: owner };
      }
      if (ownerSetting !== row.ownerSetting) {
        set.ownerSetting = ownerSetting;
        changes.ownerSetting = { old: row.ownerSetting, new: ownerSetting };
      }
      if (Object.keys(changes).length === 0) return;
      await tx
        .update(sources)
        .set({ ...set, version: sql`${sources.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)));
      await append(tx, member(caller), { action: "capture-source.updated", entityType: "capture-source", entityId: sourceId, changes });
    });
    return this.get(actor, sourceId);
  }

  /** `saveCaptureMapping`: the next version, current at once (BR-ACQ-003); an active source's must stay complete. */
  async saveMapping(actor: ActorContext, sourceId: string, expectedVersion: number, rules: unknown): Promise<SavedMappingResponse> {
    const parsed = parseRules(rules);
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, sourceId, expectedVersion);
      if (row.status === "ARCHIVED") throw invalidTransition("An archived source cannot change.");
      if (row.kind === "FORM") throw invalidTransition("A form's mapping follows its fields. Save the form instead.");
      if (row.status === "ACTIVE" && !mappingComplete(parsed)) throw mappingIncomplete();
      const next = (row.currentMappingVersion ?? 0) + 1;
      await tx.insert(mappings).values({ workspaceId: caller.workspaceId, sourceId, version: next, rules: parsed, createdByMembershipId: caller.membershipId });
      await tx
        .update(sources)
        .set({ currentMappingVersion: next, version: sql`${sources.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)));
      await append(tx, member(caller), { action: "capture-source.mapping-saved", entityType: "capture-source", entityId: sourceId, changes: { mappingVersion: next } });
      return { data: { version: next } };
    });
  }

  /**
   * `testCaptureMapping`: applies rules to a sample and returns the would-be lead. Nothing is stored or logged
   * (BR-ACQ-011); 20 per member per minute.
   */
  async test(actor: ActorContext, res: Response, sourceId: string, rules: unknown, sample: unknown): Promise<MappingTestResponse> {
    await this.limiter.limit(res, { name: "acquisition-mapping-test", key: `acquisition:test:${actor.membershipId}`, max: TESTS_PER_MINUTE, windowSeconds: 60, failClosed: true });
    const parsed = parseRules(rules);
    if (!sample || typeof sample !== "object" || Array.isArray(sample)) {
      throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { sample: "Paste a JSON object." });
    }
    if (Buffer.byteLength(JSON.stringify(sample)) > SAMPLE_BYTES) {
      throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { sample: "Use a sample of up to 64 KiB." });
    }
    const region = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [row] = await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)));
      if (!row) throw notFound();
      return (await workspaceSettings(tx, caller.workspaceId)).defaultPhoneRegion;
    });
    const result = applyMapping(parsed, sample, region);
    return { data: { fields: { ...result.fields }, errors: result.errors, warnings: result.warnings } };
  }

  /** `activateCaptureSource`, `pauseCaptureSource`, `archiveCaptureSource` (BR-ACQ-001, BR-ACQ-004). */
  async move(actor: ActorContext, sourceId: string, expectedVersion: number, kind: keyof typeof moves): Promise<CaptureSourceResponse> {
    const move = moves[kind];
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, sourceId, expectedVersion);
      if (!move.from.includes(row.status)) throw invalidTransition(`A ${row.status.toLowerCase()} source cannot be moved that way.`);
      if (kind === "activate") {
        const mapping = await this.current(tx, row);
        if (!mapping || !mappingComplete(mapping.rules as MappingRule[])) throw mappingIncomplete();
        // A form has no connection: it receives as soon as it is active (BR-ACQ-013).
        const connection = row.connectionId ? await connectionSummary(tx, caller.workspaceId, row.connectionId) : undefined;
        if (row.connectionId && connection?.status !== "ACTIVE" && connection?.status !== "ERROR") {
          throw apiError(409, "CONNECTION_NOT_ACTIVE", "The connection is not receiving. Reconnect it first.");
        }
      }
      await tx
        .update(sources)
        .set({
          status: move.to,
          ...(move.to === "ARCHIVED" ? { archivedAt: sql`statement_timestamp()` } : {}),
          version: sql`${sources.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)));
      await append(tx, member(caller), { action: move.action, entityType: "capture-source", entityId: sourceId, changes: { status: { old: row.status, new: move.to } } });
    });
    return this.get(actor, sourceId);
  }

  private async lock(tx: Transaction, caller: ActorContext, sourceId: string, expectedVersion: number) {
    const [row] = await tx
      .select()
      .from(sources)
      .where(and(eq(sources.workspaceId, caller.workspaceId), eq(sources.id, sourceId)))
      .for("update");
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private async current(tx: Transaction, row: SourceRow) {
    if (row.currentMappingVersion === null) return undefined;
    const [mapping] = await tx
      .select({ version: mappings.version, rules: mappings.rules, createdAt: mappings.createdAt })
      .from(mappings)
      .where(and(eq(mappings.workspaceId, row.workspaceId), eq(mappings.sourceId, row.id), eq(mappings.version, row.currentMappingVersion)));
    return mapping;
  }

  private async views(actor: ActorContext, rows: SourceRow[]): Promise<CaptureSource[]> {
    const owners = await this.members.describeMembers(
      actor,
      rows.flatMap((row) => (row.defaultOwnerMembershipId ? [row.defaultOwnerMembershipId] : [])),
    );
    return rows.map((row) => {
      const owner = row.defaultOwnerMembershipId ? owners.get(row.defaultOwnerMembershipId) : undefined;
      return {
        id: row.id,
        kind: row.kind,
        connectionId: row.connectionId,
        externalFormId: row.externalFormId,
        externalFormName: row.externalFormName,
        displayName: row.displayName,
        status: row.status,
        leadSource: row.leadSource,
        ownerSetting: row.ownerSetting,
        defaultOwner: owner ? { membershipId: owner.membershipId, name: owner.name } : null,
        currentMappingVersion: row.currentMappingVersion,
        attentionCode: row.attentionCode,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        archivedAt: row.archivedAt?.toISOString() ?? null,
      };
    });
  }
}

const mappingIncomplete = () =>
  apiError(409, "MAPPING_INCOMPLETE", "Map a last name and an email or phone before the source can receive leads.");

/** The grammar's verdict as 400 MAPPING_INVALID, naming the failing rule (AC-ACQ-004). */
function parseRules(rules: unknown): MappingRule[] {
  const parsed = mappingRules.safeParse(rules);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const path = ["rules", ...(issue?.path ?? [])].join(".");
  throw apiError(400, "MAPPING_INVALID", "Check the mapping and try again.", { [path]: issue?.message ?? "Check this rule." });
}

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
export async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "integrations.manage")) throw forbidden();
  return caller;
}
