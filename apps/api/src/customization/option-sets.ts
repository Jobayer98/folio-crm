import { Inject, Injectable } from "@nestjs/common";
import { optionLimit, optionSetPurposes, type AddOptionInput, type ListOptionSetsQuery, type OptionSetPurpose } from "@folio/contracts/customization";
import { optionSetOptions as options, optionSets as sets, systemOptionSeeds } from "@folio/database/schema/customization";
import { and, asc, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { Database, Participants, apiError, defineKind, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import type { OptionSetListResponse, OptionSetView } from "./types.js";

/**
 * Another context's use of an option as a default (BR-CFG-002), counted without Customization reading its tables:
 * Acquisition registers one for capture sources' lead source.
 */
export interface OptionDefaultReference {
  purpose: OptionSetPurpose;
  /** How many of the workspace's live items use `key` as their default. */
  count(tx: Transaction, workspaceId: string, key: string): Promise<number>;
}
export const OptionDefaultReferences = defineKind<OptionDefaultReference>("option-default", { owner: "customization" });

type SetRow = typeof sets.$inferSelect;
type OptionRow = typeof options.$inferSelect;

const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can change pick lists.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This option changed since you loaded it. Reload and try again.");
const labelTaken = () => apiError(409, "OPTION_EXISTS", "Another active option already has this label.", { label: "Use a label no other active option has." });

/**
 * The workspace's system set for a purpose, created with its seed options on first use (BR-CFG-013, BR-CFG-014).
 * Concurrent first uses meet the unique key; the loser reads the winner's set once it commits.
 */
export async function systemSet(tx: Transaction, workspaceId: string, purpose: OptionSetPurpose): Promise<SetRow> {
  const [found] = await tx.select().from(sets).where(and(eq(sets.workspaceId, workspaceId), eq(sets.purpose, purpose)));
  if (found) return found;
  const [created] = await tx.insert(sets).values({ workspaceId, kind: "SYSTEM", purpose }).onConflictDoNothing().returning();
  if (created) {
    await tx
      .insert(options)
      .values(systemOptionSeeds[purpose].map((seed, position) => ({ workspaceId, optionSetId: created.id, key: seed.key, label: seed.label, position })));
    return created;
  }
  const [winner] = await tx.select().from(sets).where(and(eq(sets.workspaceId, workspaceId), eq(sets.purpose, purpose)));
  if (!winner) throw new Error("The option set was neither created nor found.");
  return winner;
}

/** Whether `key` may be stored as a new value: an active option of the purpose's set (BR-CFG-013, BR-CFG-014). */
export async function isActiveOption(tx: Transaction, workspaceId: string, purpose: OptionSetPurpose, key: string) {
  const set = await systemSet(tx, workspaceId, purpose);
  const [option] = await tx
    .select({ archivedAt: options.archivedAt })
    .from(options)
    .where(and(eq(options.workspaceId, workspaceId), eq(options.optionSetId, set.id), eq(options.key, key)));
  return option !== undefined && option.archivedAt === null;
}

/**
 * An option another context gives its records on its own, added when the workspace has none by that key or name.
 * Null when the list is full: the caller goes on without a value. Writes one audit entry, as `by`.
 */
export async function ensureOption(tx: Transaction, workspaceId: string, purpose: OptionSetPurpose, wanted: { key: string; label: string }, by: AuditActor): Promise<string | null> {
  const set = await systemSet(tx, workspaceId, purpose);
  const read = () => tx.select().from(options).where(and(eq(options.workspaceId, workspaceId), eq(options.optionSetId, set.id)));
  const found = (rows: OptionRow[]) => knownOption(rows, wanted);
  const known = found(await read());
  if (known) return known;
  await lockOptions(tx, set.id);
  const rows = await read();
  // Another booking may have added it while this one waited.
  const now = found(rows);
  if (now) return now;
  const position = rows.reduce((max, row) => Math.max(max, row.position + 1), 0);
  const archived = rows.some((row) => row.key === wanted.key);
  if (archived) {
    await tx
      .update(options)
      .set({ archivedAt: null, position, version: sql`${options.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(options.workspaceId, workspaceId), eq(options.optionSetId, set.id), eq(options.key, wanted.key)));
  } else {
    if (rows.length >= optionLimit) return null;
    await tx.insert(options).values({ workspaceId, optionSetId: set.id, ...wanted, position });
  }
  await append(tx, by, { action: archived ? "option.restored" : "option.added", entityType: "option-set", entityId: set.id, changes: { set: purpose, key: wanted.key } });
  return wanted.key;
}

/**
 * The active option with this key, or else with this name: a workspace may have made one of its own already. An archived
 * option counts by the name the workspace gave it, which an active one may have since and two active ones never share.
 */
export function knownOption(rows: ReadonlyArray<{ key: string; label: string; archivedAt: Date | null }>, wanted: { key: string; label: string }): string | undefined {
  const active = rows.filter((row) => row.archivedAt === null);
  const named = (label: string | undefined) => active.find((row) => row.label.toLowerCase() === label?.toLowerCase());
  const renamed = rows.find((row) => row.key === wanted.key)?.label;
  return (active.find((row) => row.key === wanted.key) ?? named(wanted.label) ?? named(renamed))?.key;
}

const lockOptions = (tx: Transaction, setId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`customization:option-set:${setId}`}, 0))`);

/**
 * `assertActive` for records: a new value must be an active option; the value a record already holds is accepted even
 * when archived, so an old record stays editable. Throws 400 `INVALID_INPUT` naming `field`.
 */
export async function assertOption(
  tx: Transaction,
  workspaceId: string,
  purpose: OptionSetPurpose,
  key: string | null | undefined,
  field: string,
  current: string | null = null,
) {
  if (key === null || key === undefined || key === current) return;
  if (!(await isActiveOption(tx, workspaceId, purpose, key))) {
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: "Choose an option from the list." });
  }
}

/** Option sets and their options (Customization §G). Every change re-reads the caller's role and writes one audit entry. */
@Injectable()
export class OptionSets {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /**
   * `listOptionSets`: the system sets, seeded on first use, with options in order. Any member may read them; ticket
   * categories are listed only where there are tickets.
   */
  async list(actor: ActorContext, query: ListOptionSetsQuery): Promise<OptionSetListResponse> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const purposes = query.purpose ? [query.purpose] : optionSetPurposes.filter((purpose) => purpose !== "TICKET_CATEGORY" || can(actor, "tickets.read"));
      const data: OptionSetView[] = [];
      for (const purpose of purposes) {
        const set = await systemSet(tx, actor.workspaceId, purpose);
        data.push(await this.view(tx, set, query.includeArchived ?? false));
      }
      return { data };
    });
  }

  /** `addOption`: a new key at the end of the set (BR-CFG-001). */
  async add(actor: ActorContext, setId: string, input: AddOptionInput): Promise<OptionSetView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const set = await this.lockSet(tx, caller.workspaceId, setId);
      const rows = await this.options(tx, set, true);
      if (rows.some((row) => row.key === input.key)) {
        throw apiError(409, "OPTION_EXISTS", "This key is in use, or was used before, in this list.", { key: "Use a key this list has never had." });
      }
      if (rows.length >= optionLimit) throw apiError(409, "OPTION_LIMIT", `A list holds at most ${optionLimit} options, archived ones included.`);
      if (rows.some((row) => row.archivedAt === null && row.label.toLowerCase() === input.label.toLowerCase())) throw labelTaken();
      const position = rows.reduce((max, row) => Math.max(max, row.position + 1), 0);
      await tx.insert(options).values({ workspaceId: caller.workspaceId, optionSetId: set.id, key: input.key, label: input.label, position });
      await this.audit(tx, caller, "option.added", set, { key: input.key, label: input.label });
      return this.view(tx, set, true);
    });
  }

  /** `updateOption`: a new label; the key never changes. */
  async update(actor: ActorContext, setId: string, key: string, expectedVersion: number, label: string): Promise<OptionSetView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const set = await this.lockSet(tx, caller.workspaceId, setId);
      const option = await this.option(tx, set, key, expectedVersion);
      if (option.label !== label) {
        const rows = await this.options(tx, set, false);
        if (rows.some((row) => row.key !== key && row.label.toLowerCase() === label.toLowerCase())) throw labelTaken();
        await this.write(tx, set, key, { label });
        await this.audit(tx, caller, "option.updated", set, { key, label: { old: option.label, new: label } });
      }
      return this.view(tx, set, true);
    });
  }

  /** `reorderOptions`: every active key exactly once; archived options keep their places after them. */
  async reorder(actor: ActorContext, setId: string, keys: readonly string[]): Promise<OptionSetView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const set = await this.lockSet(tx, caller.workspaceId, setId);
      const rows = await this.options(tx, set, true);
      const active = rows.filter((row) => row.archivedAt === null).map((row) => row.key);
      if (keys.length !== active.length || !active.every((key) => keys.includes(key))) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { keys: "List every active option once." });
      }
      const archived = rows.filter((row) => row.archivedAt !== null).map((row) => row.key);
      const order = [...keys, ...archived];
      const changed = order.some((key, index) => rows.find((row) => row.key === key)?.position !== index);
      if (changed) {
        for (const [position, key] of order.entries()) {
          await tx
            .update(options)
            .set({ position, updatedAt: sql`statement_timestamp()` })
            .where(and(eq(options.workspaceId, set.workspaceId), eq(options.optionSetId, set.id), eq(options.key, key)));
        }
        await this.audit(tx, caller, "option.reordered", set, { keys: [...keys] });
      }
      return this.view(tx, set, true);
    });
  }

  /**
   * `archiveOption`: hidden from new choices, kept on records (BR-CFG-002). Refused while it is a default elsewhere,
   * or when it is the set's last active option (BR-CFG-001).
   */
  async archive(actor: ActorContext, setId: string, key: string, expectedVersion: number): Promise<OptionSetView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const set = await this.lockSet(tx, caller.workspaceId, setId);
      const option = await this.option(tx, set, key, expectedVersion);
      if (option.archivedAt === null) {
        const [active] = await tx
          .select({ total: count() })
          .from(options)
          .where(and(eq(options.workspaceId, set.workspaceId), eq(options.optionSetId, set.id), isNull(options.archivedAt)));
        if ((active?.total ?? 0) <= 1) throw apiError(409, "LAST_ACTIVE_OPTION", "A list keeps at least one active option.");
        let uses = 0;
        for (const reference of this.participants.list(OptionDefaultReferences)) {
          if (reference.impl.purpose === set.purpose) uses += await reference.impl.count(tx, set.workspaceId, key);
        }
        if (uses > 0) {
          throw apiError(409, "OPTION_IN_USE_AS_DEFAULT", `This option is the default of ${uses} ${uses === 1 ? "item" : "items"}. Change ${uses === 1 ? "it" : "them"} first.`, {
            uses: String(uses),
          });
        }
        await this.write(tx, set, key, { archivedAt: sql`statement_timestamp()` });
        await this.audit(tx, caller, "option.archived", set, { key });
      }
      return this.view(tx, set, true);
    });
  }

  /**
   * `restoreOption`: available again for new choices, as the last option, unless its label is now taken by another
   * active option. Restoring an active option changes nothing.
   */
  async restore(actor: ActorContext, setId: string, key: string, expectedVersion: number): Promise<OptionSetView> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const set = await this.lockSet(tx, caller.workspaceId, setId);
      const option = await this.option(tx, set, key, expectedVersion);
      if (option.archivedAt !== null) {
        const rows = await this.options(tx, set, true);
        const taken = rows.some((row) => row.archivedAt === null && row.label.toLowerCase() === option.label.toLowerCase());
        if (taken) throw labelTaken();
        // Its old place may belong to another option since a reorder; the end of the list is free.
        const position = rows.reduce((max, row) => Math.max(max, row.position + 1), 0);
        await this.write(tx, set, key, { archivedAt: null, position });
        await this.audit(tx, caller, "option.restored", set, { key });
      }
      return this.view(tx, set, true);
    });
  }

  /** The set, with its writers serialised so limits, labels and positions hold under concurrent changes. */
  private async lockSet(tx: Transaction, workspaceId: string, setId: string): Promise<SetRow> {
    const [row] = await tx.select().from(sets).where(and(eq(sets.workspaceId, workspaceId), eq(sets.id, setId)));
    if (!row) throw notFound();
    await lockOptions(tx, setId);
    return row;
  }

  private async option(tx: Transaction, set: SetRow, key: string, expectedVersion: number): Promise<OptionRow> {
    const [row] = await tx
      .select()
      .from(options)
      .where(and(eq(options.workspaceId, set.workspaceId), eq(options.optionSetId, set.id), eq(options.key, key)));
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private options(tx: Transaction, set: SetRow, includeArchived: boolean) {
    return tx
      .select()
      .from(options)
      .where(and(eq(options.workspaceId, set.workspaceId), eq(options.optionSetId, set.id), includeArchived ? undefined : isNull(options.archivedAt)))
      .orderBy(asc(options.position), asc(options.key));
  }

  private async write(tx: Transaction, set: SetRow, key: string, values: { label?: string; archivedAt?: SQL | null; position?: number }) {
    await tx
      .update(options)
      .set({ ...values, version: sql`${options.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(options.workspaceId, set.workspaceId), eq(options.optionSetId, set.id), eq(options.key, key)));
  }

  private async audit(tx: Transaction, caller: { workspaceId: string; membershipId: string }, action: string, set: SetRow, changes: Record<string, unknown>) {
    await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
      action,
      entityType: "option-set",
      entityId: set.id,
      changes: { set: set.purpose ?? "FIELD", ...changes },
    });
  }

  private async view(tx: Transaction, set: SetRow, includeArchived: boolean): Promise<OptionSetView> {
    const rows = await this.options(tx, set, includeArchived);
    return {
      id: set.id,
      kind: set.kind,
      purpose: set.purpose,
      options: rows.map((row) => ({ key: row.key, label: row.label, position: row.position, archived: row.archivedAt !== null, version: row.version })),
    };
  }
}

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "customization.manage")) throw forbidden();
  return caller;
}
