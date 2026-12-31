import { Inject, Injectable } from "@nestjs/common";
import {
  activityFutureLimitMs,
  futureMessage,
  type ActivityType,
  type LogActivityInput,
  type TimelineQuery,
  type UpdateActivityInput,
} from "@folio/contracts/engagement";
import { activities } from "@folio/database/schema/engagement";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { contactIdsForCompany } from "../customers/public.js";
import { convertedLeadsFor } from "../leads/public.js";
import { Database, Participants, apiError, notFound, type Transaction } from "../platform/public.js";
import { dealIdsFor } from "../sales/public.js";
import { MemberDirectory, auditActorOf, can, isDelegated, principalCan, resolveActor, type ActorContext, type Caller, type DelegatedPrincipal } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";
import { assertTargetEditable, assertTargetVisible, targetColumns, targetOf, type RecordTarget } from "./targets.js";
import { TimelineSources, type TimelineEmail } from "./timeline-source.js";

const DEFAULT_PAGE = 25;
/** BR-ENG-022: a timeline composes from at most this many related records. */
const RELATED_RECORD_LIMIT = 500;

/** The one record an activity is about. */
export type ActivityTarget = RecordTarget;

/** An activity as the API returns it. */
export interface ActivityView {
  id: string;
  type: ActivityType;
  subject: string;
  description: string | null;
  occurredAt: string;
  target: ActivityTarget;
  authorMembershipId: string;
  authorName: string;
  /** The automation rule that logged it in its author's name; null for a member's own. */
  loggedByRule: string | null;
  archivedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** A timeline entry: the activity, and whether it is history of a lead the record was converted from. */
export interface TimelineEntry extends ActivityView {
  fromLead: boolean;
}

/** The records whose activities a timeline shows besides the record's own, all visible to the actor (W11). */
interface RelatedRecords {
  leadIds: string[];
  contactIds: string[];
  dealIds: string[];
  /** More related records were visible than BR-ENG-022 allows; the timeline says some history is not shown. */
  truncated: boolean;
}

interface ActivityRow {
  id: string;
  type: ActivityType;
  subject: string;
  description: string | null;
  occurredAt: Date;
  leadId: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  authorMembershipId: string;
  archivedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  ruleId: string | null;
  ruleName: string | null;
}

const columns = {
  ruleId: activities.ruleId,
  ruleName: activities.ruleName,
  id: activities.id,
  type: activities.type,
  subject: activities.subject,
  description: activities.description,
  occurredAt: activities.occurredAt,
  leadId: activities.leadId,
  contactId: activities.contactId,
  companyId: activities.companyId,
  dealId: activities.dealId,
  authorMembershipId: activities.authorMembershipId,
  archivedAt: activities.archivedAt,
  version: activities.version,
  createdAt: activities.createdAt,
  updatedAt: activities.updatedAt,
};

const targetColumn = {
  lead: activities.leadId,
  contact: activities.contactId,
  company: activities.companyId,
  deal: activities.dealId,
} as const;

const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const versionConflict = () =>
  apiError(409, "VERSION_CONFLICT", "This activity changed since you loaded it. Reload and try again.");
const activityArchived = () =>
  apiError(409, "ACTIVITY_ARCHIVED", "This activity is archived, so it can't be changed.");
const member = (caller: ActorContext): AuditActor => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId });

/**
 * BR-ENG-010: when it happened, at most 5 minutes after this server's clock. The limit is checked here, not in the
 * shared schema, because only the server's clock counts.
 */
function occurredAt(value: string): Date {
  const instant = new Date(value);
  if (instant.getTime() > Date.now() + activityFutureLimitMs) {
    throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { occurredAt: futureMessage });
  }
  return instant;
}

/**
 * W11: a contact adds the leads converted into it; a company its contacts and deals; a deal the lead it came from; a
 * lead nothing. Each owner returns only IDs the actor can see, so hidden records never count towards the bound or the
 * notice. Deals are taken before contacts, so a company with very many people still shows every deal's history.
 * Each list asks for one more than the budget left, which is how an overflow is noticed.
 */
async function relatedRecords(tx: Transaction, actor: ActorContext, root: ActivityTarget): Promise<RelatedRecords> {
  const none: RelatedRecords = { leadIds: [], contactIds: [], dealIds: [], truncated: false };
  const bounded = (ids: string[], budget: number) => ({ ids: ids.slice(0, budget), over: ids.length > budget });
  switch (root.type) {
    case "lead":
      return none;
    case "contact":
    case "deal": {
      const into = root.type === "contact" ? { contactId: root.id } : { dealId: root.id };
      const leads = bounded(await convertedLeadsFor(tx, actor, into, RELATED_RECORD_LIMIT + 1), RELATED_RECORD_LIMIT);
      return { ...none, leadIds: leads.ids, truncated: leads.over };
    }
    case "company": {
      const deals = bounded(await dealIdsFor(tx, actor, { companyId: root.id }, RELATED_RECORD_LIMIT + 1), RELATED_RECORD_LIMIT);
      const budget = RELATED_RECORD_LIMIT - deals.ids.length;
      const contacts = bounded(await contactIdsForCompany(tx, actor, root.id, budget + 1), budget);
      return { ...none, contactIds: contacts.ids, dealIds: deals.ids, truncated: deals.over || contacts.over };
    }
  }
}

/** The record's own activities or a related record's: one condition per target column, each matching its index. */
function composedTargets(root: ActivityTarget, related: RelatedRecords): SQL | undefined {
  return or(
    eq(targetColumn[root.type], root.id),
    related.leadIds.length ? inArray(activities.leadId, related.leadIds) : undefined,
    related.contactIds.length ? inArray(activities.contactId, related.contactIds) : undefined,
    related.dealIds.length ? inArray(activities.dealId, related.dealIds) : undefined,
  );
}

/**
 * Activities (Engagement). Every statement runs in the workspace's unit of work, so RLS confines it to that workspace.
 * An activity is visible exactly when its target is; one whose target the actor cannot see looks missing (404). Only
 * the author edits; Owner and Admin archive; nobody deletes (BR-ENG-012). Every change writes its audit entry in the
 * same transaction, with descriptions recorded as changed without their text.
 */
@Injectable()
export class Activities {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /**
   * A visible record's timeline (BR-ENG-022, BR-ENG-023): its own unarchived activities and those of its related
   * records, newest first (occurredAt, then ID). An activity has exactly one target, so one pass over the distinct
   * target IDs returns each activity once. The cursor is bound to the workspace and the record; the related set is
   * recomposed on every page, so visibility changes apply at once. Other modules' entries (`timeline-source`) join the
   * same order: each source is asked for a whole page after the cursor, and the page is cut from everything together.
   */
  async timeline(actor: ActorContext, query: TimelineQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const root: ActivityTarget = { type: query.targetType, id: query.targetId };
    const filter = fingerprint({ targetType: root.type, targetId: root.id });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter, isInstant) : undefined;
    const { rows, emails, truncated } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await assertTargetVisible(tx, actor, root);
      const related = await relatedRecords(tx, actor, root);
      // Keyset in the order of the per-target partial indexes: occurred_at descending, then ID ascending.
      const after = position
        ? or(
            sql`${activities.occurredAt} < ${position.value}::timestamptz`,
            and(sql`${activities.occurredAt} = ${position.value}::timestamptz`, sql`${activities.id} > ${position.id}::uuid`),
          )
        : undefined;
      const rows = (await tx
        .select({
          ...columns,
          position: sql<string>`to_char(${activities.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(activities)
        .where(and(eq(activities.workspaceId, actor.workspaceId), composedTargets(root, related), isNull(activities.archivedAt), after))
        .orderBy(desc(activities.occurredAt), asc(activities.id))
        .limit(limit + 1)) as Array<ActivityRow & { position: string }>;
      const emails: TimelineEmail[] = [];
      const targets = { root, leadIds: related.leadIds, contactIds: related.contactIds };
      for (const source of this.participants.list(TimelineSources)) emails.push(...(await source.impl.emails(tx, actor, targets, position, limit + 1)));
      return { rows, emails, truncated: related.truncated };
    });
    const all = [...rows.map((row) => ({ row, position: row.position, id: row.id })), ...emails.map((email) => ({ email, position: email.position, id: email.id }))].sort((a, b) =>
      a.position === b.position ? (a.id < b.id ? -1 : 1) : a.position < b.position ? 1 : -1,
    );
    const shown = all.slice(0, limit);
    const last = shown.at(-1);
    const page = shown.flatMap((entry) => ("row" in entry ? [entry.row] : []));
    const views = await this.views(actor, page);
    return {
      // On a lead's own timeline its activities are its own, not lead history.
      data: views.map((view): TimelineEntry => ({ ...view, fromLead: view.target.type === "lead" && root.type !== "lead" })),
      emails: shown.flatMap((entry) => ("email" in entry ? [(({ position: _position, ...email }) => email)(entry.email)] : [])),
      nextCursor: all.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.id }) : null,
      relatedHistoryTruncated: truncated,
    };
  }

  async log(actor: ActorContext, input: LogActivityInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      return this.insert(tx, caller, input, caller.membershipId);
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  /**
   * `logActivity` for an automation rule, in its unit of work: a note that names the rule. Its author is the rule's
   * author, who can edit it like their own.
   */
  async noteFor(tx: Transaction, principal: DelegatedPrincipal, authorMembershipId: string, note: { target: ActivityTarget; subject: string; description?: string }): Promise<string> {
    if (!principalCan(principal, "activities.log")) throw forbidden();
    return (await this.insert(tx, principal, { type: "NOTE", ...note }, authorMembershipId)).id;
  }

  /**
   * `logActivity` for a meeting that took place, in the unit of work that marks it completed: a MEETING on the record it
   * is about, by the member who marked it. That member may take part without seeing the record, so the caller vouches
   * for the target, which was checked when the meeting was linked to it.
   */
  async meetingFor(tx: Transaction, actor: ActorContext, meeting: { target: ActivityTarget; subject: string; description: string | null; occurredAt: Date }): Promise<string> {
    const { target, subject, description, occurredAt: when } = meeting;
    return (await this.write(tx, actor, { type: "MEETING", target, subject, description }, actor.membershipId, when)).id;
  }

  private async insert(tx: Transaction, caller: Caller, input: LogActivityInput, authorMembershipId: string): Promise<ActivityRow> {
    const when = input.occurredAt === undefined ? undefined : occurredAt(input.occurredAt);
    await assertTargetVisible(tx, caller, input.target);
    return this.write(tx, caller, input, authorMembershipId, when);
  }

  private async write(tx: Transaction, caller: Caller, input: Omit<LogActivityInput, "occurredAt">, authorMembershipId: string, when: Date | undefined): Promise<ActivityRow> {
    const [created] = (await tx
      .insert(activities)
      .values({
        workspaceId: caller.workspaceId,
        type: input.type,
        subject: input.subject,
        description: input.description ?? null,
        occurredAt: when ?? sql`statement_timestamp()`,
        ...targetColumns(input.target),
        authorMembershipId,
        ...(isDelegated(caller) ? { ruleId: caller.id, ruleName: caller.label } : {}),
      })
      .returning(columns)) as ActivityRow[];
    if (!created) throw new Error("Insert returned no row.");
    const changes: Record<string, unknown> = {
      type: created.type,
      subject: created.subject,
      occurredAt: created.occurredAt.toISOString(),
      target: input.target,
    };
    if (created.description !== null) changes.description = { changed: true };
    await append(tx, auditActorOf(caller), { action: "activity.logged", entityType: "activity", entityId: created.id, changes });
    return created;
  }

  async update(actor: ActorContext, activityId: string, input: UpdateActivityInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockVisible(tx, caller, activityId);
      // BR-ENG-012: the author, and nobody else, whatever their role.
      if (current.authorMembershipId !== caller.membershipId) throw forbidden("Only the person who logged this activity can edit it.");
      if (current.archivedAt) throw activityArchived();
      if (current.version !== input.expectedVersion) throw versionConflict();
      const next: Partial<Pick<typeof activities.$inferInsert, "type" | "subject" | "description" | "occurredAt">> = {};
      if (input.type !== undefined && input.type !== current.type) next.type = input.type;
      if (input.subject !== undefined && input.subject !== current.subject) next.subject = input.subject;
      if (input.description !== undefined && input.description !== current.description) next.description = input.description;
      if (input.occurredAt !== undefined) {
        const when = occurredAt(input.occurredAt);
        if (when.getTime() !== current.occurredAt.getTime()) next.occurredAt = when;
      }
      if (Object.keys(next).length === 0) return current;
      const [updated] = (await tx
        .update(activities)
        .set({ ...next, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(activities.id, current.id))
        .returning(columns)) as ActivityRow[];
      if (!updated) throw notFound();
      const changes: Record<string, unknown> = {};
      if (next.type !== undefined) changes.type = { old: current.type, new: updated.type };
      if (next.subject !== undefined) changes.subject = { old: current.subject, new: updated.subject };
      if (next.occurredAt !== undefined) {
        changes.occurredAt = { old: current.occurredAt.toISOString(), new: updated.occurredAt.toISOString() };
      }
      if (next.description !== undefined) changes.description = { changed: true };
      await append(tx, member(caller), { action: "activity.updated", entityType: "activity", entityId: current.id, changes });
      return updated;
    });
    return { data: (await this.views(actor, [row]))[0] };
  }

  async archive(actor: ActorContext, activityId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      // The pipeline checked activities.archive with the role it read; recheck under this transaction.
      if (!can(caller, "activities.archive")) throw forbidden();
      const current = await this.lockVisible(tx, caller, activityId);
      await assertTargetEditable(tx, caller, targetOf(current));
      if (current.version !== expectedVersion) throw versionConflict();
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This activity is already archived.");
      await tx
        .update(activities)
        .set({ archivedAt: sql`statement_timestamp()`, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(eq(activities.id, current.id));
      await append(tx, member(caller), {
        action: "activity.archived",
        entityType: "activity",
        entityId: current.id,
        changes: { archived: { old: false, new: true } },
      });
    });
  }

  /** Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const current = await resolveActor(tx, actor);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** Locks an activity whose target the caller can see, or 404. */
  private async lockVisible(tx: Transaction, caller: ActorContext, activityId: string): Promise<ActivityRow> {
    const [row] = (await tx
      .select(columns)
      .from(activities)
      .where(and(eq(activities.workspaceId, caller.workspaceId), eq(activities.id, activityId)))
      .for("update")) as ActivityRow[];
    if (!row) throw notFound();
    await assertTargetVisible(tx, caller, targetOf(row));
    return row;
  }

  private async views(actor: ActorContext, rows: ActivityRow[]): Promise<ActivityView[]> {
    const authors = await this.members.describeMembers(
      actor,
      rows.map((row) => row.authorMembershipId),
    );
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      subject: row.subject,
      description: row.description,
      occurredAt: row.occurredAt.toISOString(),
      target: targetOf(row),
      authorMembershipId: row.authorMembershipId,
      authorName: authors.get(row.authorMembershipId)?.name ?? "Unknown member",
      loggedByRule: row.ruleName,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}
