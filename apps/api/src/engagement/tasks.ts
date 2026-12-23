import { Inject, Injectable } from "@nestjs/common";
import { maxReminders, type CreateTaskInput, type ListTasksQuery, type TaskPriority, type TaskStatus, type UpdateTaskInput } from "@folio/contracts/engagement";
import { reminders, tasks } from "@folio/database/schema/engagement";
import { and, asc, eq, gte, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { taskAssigned, taskCompleted } from "./events.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import {
  MemberDirectory,
  auditActorOf,
  eventActorOf,
  isAdministrator,
  isDelegated,
  memberActor,
  memberScope,
  principalCan,
  resolveActor,
  type ActorContext,
  type Caller,
  type DelegatedPrincipal,
} from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint, isInstant } from "./cursor.js";
import { assertRemindAt, cancelScheduled, remindersOf, scheduleReminder, type ReminderView } from "./reminders.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { assertTargetEditable, assertTargetVisible, describeTargets, targetColumns, targetOf, type RecordTarget, type TargetNames } from "./targets.js";

const DEFAULT_PAGE = 25;

/** A task as the API returns it. */
export interface TaskView {
  id: string;
  title: string;
  description: string | null;
  dueAt: string;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: string | null;
  cancelledAt: string | null;
  target: RecordTarget;
  /** Null when the caller cannot see the record (an assignee may still see their task, BR-ENG-014). */
  targetName: string | null;
  /** Null while an onboarding task waits to be assigned (BR-ENG-021). */
  assigneeMembershipId: string | null;
  assigneeName: string | null;
  createdByMembershipId: string | null;
  createdByName: string | null;
  /** Every Scheduled reminder and the most recent others, soonest first. */
  reminders: ReminderView[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  dueAt: Date;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: Date | null;
  cancelledAt: Date | null;
  leadId: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
  assigneeMembershipId: string | null;
  createdByMembershipId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const columns = {
  id: tasks.id,
  title: tasks.title,
  description: tasks.description,
  dueAt: tasks.dueAt,
  priority: tasks.priority,
  status: tasks.status,
  completedAt: tasks.completedAt,
  cancelledAt: tasks.cancelledAt,
  leadId: tasks.leadId,
  contactId: tasks.contactId,
  companyId: tasks.companyId,
  dealId: tasks.dealId,
  assigneeMembershipId: tasks.assigneeMembershipId,
  createdByMembershipId: tasks.createdByMembershipId,
  version: tasks.version,
  createdAt: tasks.createdAt,
  updatedAt: tasks.updatedAt,
};

const targetColumn = {
  lead: tasks.leadId,
  contact: tasks.contactId,
  company: tasks.companyId,
  deal: tasks.dealId,
} as const;

type Transition = "complete" | "cancel" | "reopen";
/** BR-ENG-016: Pending tasks complete or cancel; Completed and Cancelled tasks reopen to Pending. */
const transitions: Record<Transition, { from: readonly TaskStatus[]; to: TaskStatus; action: string; refused: string }> = {
  complete: { from: ["PENDING"], to: "COMPLETED", action: "task.completed", refused: "Only an open task can be completed." },
  cancel: { from: ["PENDING"], to: "CANCELLED", action: "task.cancelled", refused: "Only an open task can be cancelled." },
  reopen: { from: ["COMPLETED", "CANCELLED"], to: "PENDING", action: "task.reopened", refused: "This task is already open." },
};

const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This task changed since you loaded it. Reload and try again.");
const assigneeNotAllowed = (message: string) =>
  apiError(400, "ASSIGNEE_NOT_ALLOWED", message, { assigneeMembershipId: message });
const reminderClosed = () => apiError(409, "INVALID_TRANSITION", "This reminder was already sent or cancelled.");
const member = (caller: ActorContext): AuditActor => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId });

/** BR-ENG-021: only Owner and Admin see and assign a task nobody has, and list anyone's tasks. */
const seesUnassigned = (actor: ActorContext) => isAdministrator(actor);

/** What a task is shown with besides its row: its record's name and its reminders. */
interface Surroundings {
  names: TargetNames;
  reminders: Map<string, ReminderView[]>;
}

/**
 * Tasks and their reminders (Engagement). Every statement runs in the workspace's unit of work, so RLS confines it to
 * that workspace. A task is visible to its assignee and to anyone who can see its target (BR-ENG-014); anyone else
 * finds it missing (404). Its assignee and whoever may change the target record edit, complete, cancel and reopen it; for
 * someone who only sees the record that is 403. Assignees follow BR-ENG-013. Nobody deletes a task. Every change writes its audit
 * entry in the same transaction, with descriptions recorded as changed without their text.
 * Reminder changes take the task's row lock first, so they cannot cross a completion, a reassignment or each other.
 */
@Injectable()
export class Tasks {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(ReminderDelivery) private readonly delivery: ReminderDelivery,
  ) {}

  /**
   * REQ-ENG-006: the caller's own tasks (even on records they can no longer see, AC-ENG-018), the tasks on one record
   * they can see, or, for Owner and Admin, any tasks and the unassigned ones (BR-ENG-021). Soonest due first, then by ID; the cursor is bound to the
   * workspace and the filters.
   */
  async list(actor: ActorContext, query: ListTasksQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const assignee = query.assignee === "me" ? actor.membershipId : query.assignee;
    const target: RecordTarget | undefined = query.targetType && query.targetId ? { type: query.targetType, id: query.targetId } : undefined;
    const filter = fingerprint({
      assignee,
      unassigned: query.unassigned,
      status: query.status,
      priority: query.priority,
      dueFrom: query.dueFrom,
      dueTo: query.dueTo,
      targetType: target?.type,
      targetId: target?.id,
    });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter, isInstant) : undefined;
    const { rows, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const seesAll = seesUnassigned(actor);
      if (query.unassigned && !seesAll) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { unassigned: "Only Owners and Admins can list unassigned tasks." });
      }
      if (target) {
        await assertTargetVisible(tx, actor, target);
      } else if (assignee !== actor.membershipId && !seesAll) {
        // Only Owner and Admin see every record, so only they may list tasks that are neither theirs nor on one record.
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { assignee: "Choose your own tasks or a record." });
      }
      const after = position
        ? or(
            sql`${tasks.dueAt} > ${position.value}::timestamptz`,
            and(sql`${tasks.dueAt} = ${position.value}::timestamptz`, sql`${tasks.id} > ${position.id}::uuid`),
          )
        : undefined;
      const rows = (await tx
        .select({
          ...columns,
          position: sql<string>`to_char(${tasks.dueAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.workspaceId, actor.workspaceId),
            assignee ? eq(tasks.assigneeMembershipId, assignee) : undefined,
            query.unassigned ? isNull(tasks.assigneeMembershipId) : seesAll ? undefined : isNotNull(tasks.assigneeMembershipId),
            target ? eq(targetColumn[target.type], target.id) : undefined,
            query.status ? eq(tasks.status, query.status) : undefined,
            query.priority ? eq(tasks.priority, query.priority) : undefined,
            query.dueFrom ? gte(tasks.dueAt, new Date(query.dueFrom)) : undefined,
            query.dueTo ? lte(tasks.dueAt, new Date(query.dueTo)) : undefined,
            after,
          ),
        )
        .orderBy(asc(tasks.dueAt), asc(tasks.id))
        .limit(limit + 1)) as Array<TaskRow & { position: string }>;
      const page = rows.slice(0, limit);
      return { rows, around: await this.surroundings(tx, actor, page) };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page, around),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.id }) : null,
    };
  }

  async get(actor: ActorContext, taskId: string) {
    const { row, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = (await tx
        .select(columns)
        .from(tasks)
        .where(and(eq(tasks.workspaceId, actor.workspaceId), eq(tasks.id, taskId)))) as TaskRow[];
      if (!row) throw notFound();
      const around = await this.surroundings(tx, actor, [row]);
      if (!this.visibleTo(actor, row, around.names)) throw notFound();
      return { row, around };
    });
    return { data: (await this.views(actor, [row], around))[0] };
  }

  /** A Pending task on one record the caller can see, assigned per BR-ENG-013, saved together with its reminders. */
  async create(actor: ActorContext, input: CreateTaskInput) {
    for (const remindAt of input.reminders ?? []) assertRemindAt(remindAt, "reminders");
    const { row, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const created = await this.insert(tx, caller, input, input.assigneeMembershipId ?? caller.membershipId);
      for (const remindAt of input.reminders ?? []) this.delivery.plan(await scheduleReminder(tx, member(caller), created.id, remindAt));
      return { row: created, around: await this.surroundings(tx, caller, [created]) };
    });
    return { data: (await this.views(actor, [row], around))[0] };
  }

  /** `createTask` for an automation rule, in its unit of work: the same rules, no reminders, and no member as creator. */
  async createFor(tx: Transaction, principal: DelegatedPrincipal, input: Omit<CreateTaskInput, "reminders" | "assigneeMembershipId"> & { assigneeMembershipId: string }): Promise<string> {
    if (!principalCan(principal, "tasks.create")) throw forbidden();
    return (await this.insert(tx, principal, input, input.assigneeMembershipId)).id;
  }

  private async insert(tx: Transaction, caller: Caller, input: CreateTaskInput, assignee: string): Promise<TaskRow> {
    await assertTargetVisible(tx, caller, input.target);
    await this.assertAssignable(tx, caller, assignee, input.target);
    const [created] = (await tx
      .insert(tasks)
      .values({
        workspaceId: caller.workspaceId,
        title: input.title,
        description: input.description ?? null,
        dueAt: new Date(input.dueAt),
        priority: input.priority ?? "NORMAL",
        ...targetColumns(input.target),
        assigneeMembershipId: assignee,
        createdByMembershipId: isDelegated(caller) ? null : caller.membershipId,
      })
      .returning(columns)) as TaskRow[];
    if (!created) throw new Error("Insert returned no row.");
    const changes: Record<string, unknown> = {
      title: created.title,
      dueAt: created.dueAt.toISOString(),
      priority: created.priority,
      assigneeMembershipId: created.assigneeMembershipId,
      target: input.target,
    };
    if (created.description !== null) changes.description = { changed: true };
    await append(tx, auditActorOf(caller), { action: "task.created", entityType: "task", entityId: created.id, changes });
    await taskAssigned(tx, { taskId: created.id, from: null, to: created.assigneeMembershipId, ...eventActorOf(caller) });
    return created;
  }

  /** REQ-ENG-005: field edits and reassignment, each audited as its own action. */
  async update(actor: ActorContext, taskId: string, input: UpdateTaskInput) {
    const { row, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockEditable(tx, caller, taskId);
      if (current.version !== input.expectedVersion) throw versionConflict();
      const next: Partial<Pick<typeof tasks.$inferInsert, "title" | "description" | "dueAt" | "priority">> = {};
      if (input.title !== undefined && input.title !== current.title) next.title = input.title;
      if (input.description !== undefined && input.description !== current.description) next.description = input.description;
      if (input.dueAt !== undefined && Date.parse(input.dueAt) !== current.dueAt.getTime()) next.dueAt = new Date(input.dueAt);
      if (input.priority !== undefined && input.priority !== current.priority) next.priority = input.priority;
      const reassignTo =
        input.assigneeMembershipId !== undefined && input.assigneeMembershipId !== current.assigneeMembershipId
          ? input.assigneeMembershipId
          : undefined;
      if (reassignTo) await this.assertAssignable(tx, caller, reassignTo, targetOf(current));
      if (Object.keys(next).length === 0 && !reassignTo) return { row: current, around: await this.surroundings(tx, caller, [current]) };
      const [updated] = (await tx
        .update(tasks)
        .set({
          ...next,
          ...(reassignTo ? { assigneeMembershipId: reassignTo } : {}),
          version: current.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(tasks.id, current.id))
        .returning(columns)) as TaskRow[];
      if (!updated) throw notFound();
      const changes: Record<string, unknown> = {};
      if (next.title !== undefined) changes.title = { old: current.title, new: updated.title };
      if (next.dueAt !== undefined) changes.dueAt = { old: current.dueAt.toISOString(), new: updated.dueAt.toISOString() };
      if (next.priority !== undefined) changes.priority = { old: current.priority, new: updated.priority };
      if (next.description !== undefined) changes.description = { changed: true };
      if (Object.keys(changes).length > 0) {
        await append(tx, member(caller), { action: "task.updated", entityType: "task", entityId: current.id, changes });
      }
      if (reassignTo) {
        await append(tx, member(caller), {
          action: "task.reassigned",
          entityType: "task",
          entityId: current.id,
          changes: { assigneeMembershipId: { old: current.assigneeMembershipId, new: reassignTo } },
        });
        await taskAssigned(tx, { taskId: current.id, from: current.assigneeMembershipId, to: reassignTo, actorMembershipId: caller.membershipId });
        await cancelScheduled(tx, member(caller), current.id, "reassigned");
      }
      return { row: updated, around: await this.surroundings(tx, caller, [updated]) };
    });
    return { data: (await this.views(actor, [row], around))[0] };
  }

  /** Complete, cancel or reopen (BR-ENG-016); any other move is 409 INVALID_TRANSITION. Completing logs no activity. */
  async transition(actor: ActorContext, taskId: string, expectedVersion: number, kind: Transition) {
    const rule = transitions[kind];
    const { row, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockEditable(tx, caller, taskId);
      if (current.version !== expectedVersion) throw versionConflict();
      if (!rule.from.includes(current.status)) throw apiError(409, "INVALID_TRANSITION", rule.refused);
      const [updated] = (await tx
        .update(tasks)
        .set({
          status: rule.to,
          completedAt: rule.to === "COMPLETED" ? sql`statement_timestamp()` : null,
          cancelledAt: rule.to === "CANCELLED" ? sql`statement_timestamp()` : null,
          version: current.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(eq(tasks.id, current.id))
        .returning(columns)) as TaskRow[];
      if (!updated) throw notFound();
      await append(tx, member(caller), {
        action: rule.action,
        entityType: "task",
        entityId: current.id,
        changes: { status: { old: current.status, new: updated.status } },
      });
      // BR-ENG-017: reopening finds none Scheduled, and restores none (BR-ENG-016).
      if (rule.to === "COMPLETED") {
        const target = targetOf(current);
        await taskCompleted(tx, { taskId: current.id, targetType: target.type, targetId: target.id }, eventActorOf(caller));
      }
      if (rule.to !== "PENDING") await cancelScheduled(tx, member(caller), current.id, "task_finished");
      return { row: updated, around: await this.surroundings(tx, caller, [updated]) };
    });
    return { data: (await this.views(actor, [row], around))[0] };
  }

  /** One more reminder on a Pending task, at most five Scheduled at a time (BR-ENG-017). */
  addReminder(actor: ActorContext, taskId: string, input: { expectedVersion: number; remindAt: string }) {
    return this.changeReminders(actor, taskId, input.expectedVersion, async (tx, caller, task) => {
      if (task.status !== "PENDING") throw apiError(409, "TASK_NOT_PENDING", "Reopen this task to add a reminder.");
      if (!task.assigneeMembershipId) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { remindAt: "Assign this task first; reminders go to its assignee." });
      }
      assertRemindAt(input.remindAt, "remindAt");
      const [held] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(reminders)
        .where(and(eq(reminders.workspaceId, caller.workspaceId), eq(reminders.taskId, task.id), eq(reminders.status, "SCHEDULED")));
      if ((held?.count ?? 0) >= maxReminders) {
        throw apiError(409, "LIMIT_REACHED", `A task can have up to ${maxReminders} scheduled reminders.`);
      }
      this.delivery.plan(await scheduleReminder(tx, member(caller), task.id, input.remindAt));
      return true;
    });
  }

  /** Moves a Scheduled reminder; its new generation makes any delivery planned for the old time do nothing. */
  rescheduleReminder(actor: ActorContext, taskId: string, reminderId: string, input: { expectedVersion: number; remindAt: string }) {
    return this.changeReminders(actor, taskId, input.expectedVersion, async (tx, caller, task) => {
      const current = await this.lockReminder(tx, caller, task.id, reminderId);
      if (current.status !== "SCHEDULED") throw reminderClosed();
      const remindAt = new Date(input.remindAt);
      if (remindAt.getTime() === current.remindAt.getTime()) return false;
      assertRemindAt(input.remindAt, "remindAt");
      await tx
        .update(reminders)
        .set({ remindAt, generation: current.generation + 1, attempts: 0, updatedAt: sql`statement_timestamp()` })
        .where(eq(reminders.id, current.id));
      this.delivery.plan({ id: current.id, workspaceId: caller.workspaceId, generation: current.generation + 1, remindAt });
      await append(tx, member(caller), {
        action: "reminder.rescheduled",
        entityType: "reminder",
        entityId: current.id,
        changes: { taskId: task.id, remindAt: { old: current.remindAt.toISOString(), new: remindAt.toISOString() } },
      });
      return true;
    });
  }

  cancelReminder(actor: ActorContext, taskId: string, reminderId: string, expectedVersion: number) {
    return this.changeReminders(actor, taskId, expectedVersion, async (tx, caller, task) => {
      const current = await this.lockReminder(tx, caller, task.id, reminderId);
      if (current.status !== "SCHEDULED") throw reminderClosed();
      await cancelScheduled(tx, member(caller), task.id, "member", current.id);
      return true;
    });
  }

  /**
   * Runs one reminder change under the task's row lock and its optimistic version. `change` returns whether anything
   * changed; if so the task gets its next version.
   */
  private async changeReminders(
    actor: ActorContext,
    taskId: string,
    expectedVersion: number,
    change: (tx: Transaction, caller: ActorContext, task: TaskRow) => Promise<boolean>,
  ) {
    const { row, around } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const current = await this.lockEditable(tx, caller, taskId);
      if (current.version !== expectedVersion) throw versionConflict();
      let row = current;
      if (await change(tx, caller, current)) {
        const [updated] = (await tx
          .update(tasks)
          .set({ version: current.version + 1, updatedAt: sql`statement_timestamp()` })
          .where(eq(tasks.id, current.id))
          .returning(columns)) as TaskRow[];
        if (!updated) throw notFound();
        row = updated;
      }
      return { row, around: await this.surroundings(tx, caller, [row]) };
    });
    return { data: (await this.views(actor, [row], around))[0] };
  }

  /** Locks a reminder of this task, or 404. */
  private async lockReminder(tx: Transaction, caller: ActorContext, taskId: string, reminderId: string) {
    const [row] = await tx
      .select({ id: reminders.id, remindAt: reminders.remindAt, generation: reminders.generation, status: reminders.status })
      .from(reminders)
      .where(and(eq(reminders.workspaceId, caller.workspaceId), eq(reminders.taskId, taskId), eq(reminders.id, reminderId)))
      .for("update");
    if (!row) throw notFound();
    return row;
  }

  private async surroundings(tx: Transaction, actor: ActorContext, rows: TaskRow[]): Promise<Surroundings> {
    return {
      names: await describeTargets(tx, actor, rows.map(targetOf)),
      reminders: await remindersOf(tx, actor.workspaceId, rows.map((row) => row.id)),
    };
  }

  /**
   * BR-ENG-013 and BR-ENG-002: the caller assigns the members `tasks.update` reaches for them (a Rep only themselves,
   * a Manager members of their teams, Owner and Admin anyone); the assignee must be Active and able to see the target.
   * Every refusal is 400 ASSIGNEE_NOT_ALLOWED. The membership is share-locked, so a concurrent deactivation cannot slip
   * in before this transaction commits.
   */
  private async assertAssignable(tx: Transaction, caller: Caller, assigneeId: string, target: RecordTarget) {
    if (!isDelegated(caller) && assigneeId !== caller.membershipId) {
      const people = await memberScope(tx, caller, "tasks.update");
      if (people.none || people.onlySelf) throw assigneeNotAllowed("You can only assign tasks to yourself.");
      if (!people.allows(assigneeId)) throw assigneeNotAllowed("You can only assign tasks to members of your teams.");
    }
    const assignee = await memberActor(tx, caller, assigneeId);
    if (!assignee) throw assigneeNotAllowed("Choose an active member of this workspace.");
    if (!(await describeTargets(tx, assignee, [target])).visible(target)) {
      throw assigneeNotAllowed("This member can't see this record. Choose someone who can.");
    }
  }

  /** BR-ENG-014: the assignee, or anyone who can see the target; BR-ENG-021 for a task without an assignee. */
  private visibleTo(actor: ActorContext, row: TaskRow, names: TargetNames) {
    if (!row.assigneeMembershipId && !seesUnassigned(actor)) return false;
    return row.assigneeMembershipId === actor.membershipId || names.visible(targetOf(row));
  }

  /** Re-reads the caller under this transaction, so a member demoted since the pipeline ran acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
    const current = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (current.membershipId !== actor.membershipId) throw notFound();
    return current;
  }

  /** Locks a task the caller may change (BR-ENG-014): 404 when they cannot see it, 403 when they can only see it. */
  private async lockEditable(tx: Transaction, caller: ActorContext, taskId: string): Promise<TaskRow> {
    const [row] = (await tx
      .select(columns)
      .from(tasks)
      .where(and(eq(tasks.workspaceId, caller.workspaceId), eq(tasks.id, taskId)))
      .for("update")) as TaskRow[];
    if (!row || (!row.assigneeMembershipId && !seesUnassigned(caller))) throw notFound();
    if (row.assigneeMembershipId !== caller.membershipId) await assertTargetEditable(tx, caller, targetOf(row));
    return row;
  }

  private async views(actor: ActorContext, rows: TaskRow[], around: Surroundings): Promise<TaskView[]> {
    const people = await this.members.describeMembers(
      actor,
      rows.flatMap((row) => [row.assigneeMembershipId, row.createdByMembershipId]).filter((id) => id !== null),
    );
    return rows.map((row) => {
      const target = targetOf(row);
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        dueAt: row.dueAt.toISOString(),
        priority: row.priority,
        status: row.status,
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
        target,
        targetName: around.names.nameOf(target),
        assigneeMembershipId: row.assigneeMembershipId,
        assigneeName: row.assigneeMembershipId ? (people.get(row.assigneeMembershipId)?.name ?? "Unknown member") : null,
        createdByMembershipId: row.createdByMembershipId,
        createdByName: row.createdByMembershipId ? (people.get(row.createdByMembershipId)?.name ?? "Unknown member") : null,
        reminders: around.reminders.get(row.id) ?? [],
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }
}
