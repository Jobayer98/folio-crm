import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { ReminderCancelReason } from "@folio/contracts/engagement";
import { reminders, tasks } from "@folio/database/schema/engagement";
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { webOrigin } from "../auth/public.js";
import { Database, FeatureAccess, JobQueues, Jobs, MailSender, SystemEmails, WorkRefused, defineSystemEmail, failureCode, log, mailFailures, reminderLag, type ScheduledJob, type Transaction } from "../platform/public.js";
import { DeliveryAddresses, memberActor, workspaceSettings } from "../tenancy/public.js";
import { cancelScheduled } from "./reminders.js";
import { describeTargets, targetOf } from "./targets.js";
import { formatDue } from "./when.js";

const JOB = "engagement.reminder-delivery";
const MAX_ATTEMPTS = 5;
const RECONCILE_SECONDS = 5 * 60;
/** A reminder this long overdue has lost its job; before that, its job is about to run. */
const OVERDUE_SECONDS = 2 * 60;
const BATCH = 500;

/** The task's title, its due time and a link (BR-ENG-018): there are no variables for other customer data. */
export const reminderEmail = defineSystemEmail({
  key: "task-reminder", name: "Task reminder", category: "TASKS", description: "To the person a task is assigned to, at the time they chose.",
  variables: {
    "task.title": { about: "The task's title.", sample: "Call Brightside Bakery", required: true },
    "task.due": { about: "When the task is due, in the workspace's time zone.", sample: "14 January 2027, 09:00" },
    "action.url": { about: "The list of tasks.", sample: "", required: true },
  },
  subject: "Reminder: {{task.title}}",
  body: `Reminder: {{task.title}}

Due {{task.due}}

[Open your tasks]({{action.url}})

You get this email because the task is assigned to you in Folio CRM.`,
});

class ReminderNotDue extends WorkRefused {
  readonly code = "REMINDER_NOT_DUE";
}

/** One planned delivery. A rescheduled reminder has a new generation, so the job for its old time does nothing. */
export interface PlannedReminder {
  id: string;
  workspaceId: string;
  generation: number;
  remindAt: Date;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jobOf(reminder: PlannedReminder): ScheduledJob {
  return {
    name: JOB,
    jobId: `reminder.${reminder.id}.${reminder.generation}`,
    runAt: reminder.remindAt,
    data: { reminderId: reminder.id, workspaceId: reminder.workspaceId, generation: reminder.generation },
  };
}

/**
 * Sends due reminders by email. The database decides everything: a queue job only says when to look. Each delivery
 * checks the reminder, its task and its assignee again under locks (BR-ENG-019), sends with no transaction open, then
 * records the result. A crash between sending and recording repeats the email; none is lost.
 */
@Injectable()
export class ReminderDelivery implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(MailSender) private readonly mail: MailSender,
    @Inject(DeliveryAddresses) private readonly addresses: DeliveryAddresses,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    this.emails.register(reminderEmail);
    mailFailures.inc({ purpose: JOB }, 0);
    this.jobs.handle({
      name: JOB,
      run: (data) => this.deliver(data),
      sendsMail: true,
      cancel: async (tx, data) => {
        const { reminderId, workspaceId, generation } = data as { reminderId: string; workspaceId: string; generation: number };
        await tx
          .update(reminders)
          .set({ status: "FAILED", updatedAt: sql`statement_timestamp()` })
          .where(and(eq(reminders.workspaceId, workspaceId), eq(reminders.id, reminderId), eq(reminders.generation, generation), eq(reminders.status, "SCHEDULED")));
      },
    });
    this.jobs.every({ name: "engagement.reminder-reconciliation", everySeconds: RECONCILE_SECONDS, run: () => this.reconcile() });
  }

  /**
   * Queues the delivery once the current unit of work commits. The response does not wait for Redis; if queuing fails,
   * reconciliation finds the reminder when it is due.
   */
  plan(reminder: PlannedReminder) {
    this.database.afterCommit(() => {
      void this.queues.schedule(jobOf(reminder)).catch((error: unknown) => {
        log.warn("Reminder not queued; reconciliation will queue it.", { jobId: jobOf(reminder).jobId, workspaceId: reminder.workspaceId, errorCode: failureCode(error) });
      });
    });
  }

  /** Delivers one reminder, or cancels it with the reason. Throws when sending failed, so the queue tries again. */
  async deliver(data: unknown): Promise<void> {
    const job = data as Partial<{ reminderId: string; workspaceId: string; generation: number }>;
    if (!uuid.test(String(job?.reminderId)) || !uuid.test(String(job?.workspaceId)) || !Number.isInteger(job.generation)) {
      throw new Error("Invalid reminder job.");
    }
    const { reminderId, workspaceId, generation } = job as { reminderId: string; workspaceId: string; generation: number };
    const prepared = await this.database.run({ workspaceId }, (tx) => this.prepare(tx, workspaceId, reminderId, generation));
    if (!prepared) return;
    const current = and(
      eq(reminders.workspaceId, workspaceId),
      eq(reminders.id, reminderId),
      eq(reminders.generation, generation),
      eq(reminders.status, "SCHEDULED"),
    );
    try {
      await this.mail.send({ ...prepared.message, purpose: JOB, idempotencyKey: `${reminderId}.${generation}` });
    } catch (error) {
      if (prepared.attempt >= MAX_ATTEMPTS) {
        await this.database.run({ workspaceId }, (tx) =>
          tx.update(reminders).set({ status: "FAILED", updatedAt: sql`statement_timestamp()` }).where(current),
        );
        log.error("Reminder could not be delivered.", { jobId: `reminder.${reminderId}.${generation}`, workspaceId, errorCode: failureCode(error), attempt: prepared.attempt });
      }
      throw error;
    }
    reminderLag.observe(Math.max(0, (Date.now() - prepared.remindAt.getTime()) / 1000));
    // Matches nothing if a member cancelled or moved the reminder while it was being sent; their change stands.
    await this.database.run({ workspaceId }, (tx) =>
      tx.update(reminders).set({ status: "SENT", sentAt: sql`statement_timestamp()`, updatedAt: sql`statement_timestamp()` }).where(current),
    );
  }

  /** BR-ENG-019. Locks the task before the reminder, as every reminder command does. Null: nothing to send. */
  private async prepare(tx: Transaction, workspaceId: string, reminderId: string, generation: number) {
    const [found] = await tx
      .select({ taskId: reminders.taskId })
      .from(reminders)
      .where(and(eq(reminders.workspaceId, workspaceId), eq(reminders.id, reminderId)));
    if (!found) return null;
    const [task] = await tx
      .select({
        id: tasks.id,
        title: tasks.title,
        dueAt: tasks.dueAt,
        status: tasks.status,
        assigneeMembershipId: tasks.assigneeMembershipId,
        leadId: tasks.leadId,
        contactId: tasks.contactId,
        companyId: tasks.companyId,
        dealId: tasks.dealId,
      })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.id, found.taskId)))
      .for("update");
    const [reminder] = await tx
      .select({
        status: reminders.status,
        generation: reminders.generation,
        attempts: reminders.attempts,
        remindAt: reminders.remindAt,
        due: sql<boolean>`${reminders.remindAt} <= statement_timestamp()`,
      })
      .from(reminders)
      .where(and(eq(reminders.workspaceId, workspaceId), eq(reminders.id, reminderId)))
      .for("update");
    if (!task || !reminder || reminder.status !== "SCHEDULED" || reminder.generation !== generation) return null;
    // The queue's clock can run slightly ahead of the database's. Trying again in a few seconds keeps the time.
    if (!reminder.due) throw new ReminderNotDue("The reminder is not due yet.");
    const settings = await workspaceSettings(tx, workspaceId);
    // Nobody can open a workspace that is suspended or waits for erasure. The reminder stays scheduled until it opens.
    if (settings.status !== "ACTIVE" || settings.suspended) return null;
    // The same while nobody in it can open a task.
    if (!(await this.access.isOpen(workspaceId, "activities", tx))) return null;

    const cancel = async (reason: ReminderCancelReason) => {
      await cancelScheduled(tx, { type: "SYSTEM", workspaceId }, task.id, reason, reminderId);
      return null;
    };
    if (task.status !== "PENDING") return cancel("task_finished");
    // BR-OPS-015: its time passed while the workspace was suspended.
    if (settings.reactivatedAt && reminder.remindAt < settings.reactivatedAt) return cancel("workspace_suspended");
    const assignee = task.assigneeMembershipId ? await memberActor(tx, { workspaceId }, task.assigneeMembershipId) : null;
    if (!assignee) return cancel("assignee_inactive");
    const target = targetOf(task);
    if (!(await describeTargets(tx, assignee, [target])).visible(target)) return cancel("target_not_visible");
    const to = await this.addresses.deliveryAddress(tx, workspaceId, assignee.membershipId);
    if (!to) return cancel("assignee_inactive");

    const attempt = reminder.attempts + 1;
    await tx.update(reminders).set({ attempts: attempt }).where(eq(reminders.id, reminderId));
    const values = { "task.title": task.title, "task.due": formatDue(task.dueAt, settings.timezone), "action.url": `${webOrigin()}/w/${workspaceId}/tasks` };
    return { attempt, remindAt: reminder.remindAt, message: { to, ...(await this.emails.compose(tx, reminderEmail, values)) } };
  }

  /**
   * Queues every Scheduled reminder that is more than two minutes overdue and has no job: Redis lost it, or was away
   * when it was planned. Reads all workspaces, under a setting that shows due Scheduled reminders and nothing else.
   */
  async reconcile(): Promise<void> {
    let after: string | undefined;
    let queued = 0;
    for (;;) {
      const overdue = await this.database.run({ systemJob: "due-reminders" }, (tx) =>
        tx
          .select({ id: reminders.id, workspaceId: reminders.workspaceId, generation: reminders.generation, remindAt: reminders.remindAt })
          .from(reminders)
          .where(
            and(
              eq(reminders.status, "SCHEDULED"),
              lt(reminders.remindAt, sql`now() - make_interval(secs => ${OVERDUE_SECONDS})`),
              after ? gt(reminders.id, after) : undefined,
            ),
          )
          .orderBy(asc(reminders.id))
          .limit(BATCH),
      );
      for (const reminder of overdue) if (await this.queues.restore(jobOf(reminder))) queued += 1;
      after = overdue.at(-1)?.id;
      if (overdue.length < BATCH) break;
    }
    if (queued > 0) log.warn("Overdue reminders queued again.", { count: queued });
  }
}
