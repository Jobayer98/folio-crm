import { randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { meetingAttendees, meetings } from "@folio/database/schema/calendar";
import { and, asc, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { NotificationFanout } from "../notifications/public.js";
import { Database, FeatureAccess, JobQueues, Jobs, WorkRefused, failureCode, log, type ScheduledJob, type Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import { reminderStep } from "./rules.js";

const JOB = "calendar.meeting-reminder";
const RECONCILE_SECONDS = 5 * 60;
/** A reminder this long overdue has lost its job; before that, its job is about to run. */
const OVERDUE_SECONDS = 2 * 60;
const BATCH = 500;
/** Meetings further ahead keep no job waiting in the queue; reconciliation finds their reminder once it is due. */
const QUEUED_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

class ReminderNotDue extends WorkRefused {
  readonly code = "REMINDER_NOT_DUE";
}

interface Planned {
  id: string;
  workspaceId: string;
  reminderGeneration: number;
  remindAt: Date | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jobOf(meeting: Planned, runAt: Date): ScheduledJob {
  return {
    name: JOB,
    jobId: `meeting.${meeting.id}.${meeting.reminderGeneration}`,
    runAt,
    data: { meetingId: meeting.id, workspaceId: meeting.workspaceId, generation: meeting.reminderGeneration },
  };
}

/**
 * BR-CAL-004: tells every member attendee in the app, once per start. The database decides everything: a queue job only
 * says when to look. The notifications and the mark that they were made commit together under the meeting's lock, so a
 * job that runs twice tells nobody twice.
 */
@Injectable()
export class ReminderDelivery implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(NotificationFanout) private readonly notifications: NotificationFanout,
  ) {}

  onModuleInit() {
    this.jobs.handle({
      name: JOB,
      run: (data) => this.deliver(data),
      cancel: async (tx, data) => {
        const { meetingId, workspaceId, generation } = readJob(data);
        await this.settle(tx, workspaceId, meetingId, generation);
      },
    });
    this.jobs.every({ name: "calendar.reminder-reconciliation", everySeconds: RECONCILE_SECONDS, run: () => this.reconcile() });
  }

  /** Queues the reminder once the current unit of work commits. If queuing fails, reconciliation finds it when due. */
  plan(meeting: Planned) {
    const { remindAt } = meeting;
    if (!remindAt || remindAt.getTime() - Date.now() > QUEUED_AHEAD_MS) return;
    this.database.afterCommit(() => {
      void this.queues.schedule(jobOf(meeting, remindAt)).catch((error: unknown) => {
        log.warn("Meeting reminder not queued; reconciliation will queue it.", { jobId: jobOf(meeting, remindAt).jobId, workspaceId: meeting.workspaceId, errorCode: failureCode(error) });
      });
    });
  }

  async deliver(data: unknown): Promise<void> {
    const { meetingId, workspaceId, generation } = readJob(data);
    await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ meeting: meetings, now: sql<Date>`statement_timestamp()`.mapWith(meetings.startsAt) })
        .from(meetings)
        .where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meetingId)))
        .for("update");
      if (!row) return;
      const settings = await workspaceSettings(tx, workspaceId);
      const open = settings.status === "ACTIVE" && !settings.suspended && (await this.access.isOpen(workspaceId, "calendar", tx));
      const step = reminderStep(row.meeting, { generation, now: row.now, open });
      // The queue's clock can run slightly ahead of the database's. Trying again in a few seconds keeps the time.
      if (step === "early") throw new ReminderNotDue("The reminder is not due yet.");
      if (step === "drop" || step === "wait") return;
      if (step === "send") {
        const attendees = await tx
          .select({ membershipId: meetingAttendees.membershipId })
          .from(meetingAttendees)
          .where(and(eq(meetingAttendees.workspaceId, workspaceId), eq(meetingAttendees.meetingId, meetingId), isNotNull(meetingAttendees.membershipId)));
        await this.notifications.notify(
          tx,
          { workspaceId, eventId: randomUUID(), actorKind: "SYSTEM", actorId: null },
          { kind: "MEETING_REMINDER", recipients: attendees.flatMap(({ membershipId }) => membershipId ?? []), subject: { type: "meeting", id: meetingId } },
        );
      }
      await this.settle(tx, workspaceId, meetingId, generation);
    });
  }

  private async settle(tx: Transaction, workspaceId: string, meetingId: string, generation: number) {
    await tx
      .update(meetings)
      .set({ reminderDoneAt: sql`statement_timestamp()` })
      .where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, meetingId), eq(meetings.reminderGeneration, generation), isNull(meetings.reminderDoneAt)));
  }

  /**
   * Queues every waiting reminder that is more than two minutes overdue and has no job: Redis lost it, was away when it
   * was planned, or the workspace was closed then. Reads all workspaces, under a setting that shows meetings with a due
   * reminder and nothing else.
   */
  async reconcile(): Promise<void> {
    let after: string | undefined;
    let queued = 0;
    for (;;) {
      const overdue = await this.database.run({ systemJob: "meeting-reminders" }, (tx) =>
        tx
          .select({ id: meetings.id, workspaceId: meetings.workspaceId, reminderGeneration: meetings.reminderGeneration, remindAt: meetings.remindAt })
          .from(meetings)
          .where(
            and(
              eq(meetings.status, "SCHEDULED"),
              isNull(meetings.reminderDoneAt),
              lt(meetings.remindAt, sql`now() - make_interval(secs => ${OVERDUE_SECONDS})`),
              after ? gt(meetings.id, after) : undefined,
            ),
          )
          .orderBy(asc(meetings.id))
          .limit(BATCH),
      );
      for (const meeting of overdue) if (meeting.remindAt && (await this.queues.restore(jobOf(meeting, meeting.remindAt)))) queued += 1;
      after = overdue.at(-1)?.id;
      if (overdue.length < BATCH) break;
    }
    if (queued > 0) log.warn("Overdue meeting reminders queued again.", { count: queued });
  }
}

function readJob(data: unknown): { meetingId: string; workspaceId: string; generation: number } {
  const job = (data ?? {}) as Record<string, unknown>;
  if (!uuid.test(String(job.meetingId)) || !uuid.test(String(job.workspaceId)) || !Number.isInteger(job.generation)) throw new Error("Invalid meeting reminder job.");
  return job as { meetingId: string; workspaceId: string; generation: number };
}
