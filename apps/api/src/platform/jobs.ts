import { Injectable } from "@nestjs/common";

/**
 * Thrown by a handler whose work cannot begin yet: the job gives up its slot and runs again after `seconds`. It is not a
 * failure and uses up no attempt.
 */
export class RunLater extends Error {
  constructor(readonly seconds: number) {
    super("Run later.");
  }
}

/** Work run at a time chosen by its owner (`JobQueues.schedule`). It may run twice, and later than planned. */
export interface JobHandler {
  name: string;
  run(data: unknown): Promise<void>;
}

/** Work the worker repeats by itself every `everySeconds`, such as an owner's reconciliation. */
export interface PeriodicTask {
  name: string;
  everySeconds: number;
  run(): Promise<void>;
}

/** Work at fixed UTC times. */
export interface CronJob {
  name: string;
  /** Five-field cron expression, in UTC. */
  cron: string;
  run(): Promise<void>;
}

/** What the worker runs besides events. Contexts register theirs when their module starts. */
@Injectable()
export class Jobs {
  readonly handlers = new Map<string, JobHandler>();
  readonly tasks = new Map<string, PeriodicTask>();
  readonly crons = new Map<string, CronJob>();

  handle(handler: JobHandler) {
    this.add(this.handlers, handler);
  }

  every(task: PeriodicTask) {
    this.add(this.tasks, task);
  }

  cron(job: CronJob) {
    this.add(this.crons, job);
  }

  private add<T extends { name: string }>(to: Map<string, T>, entry: T) {
    if (this.handlers.has(entry.name) || this.tasks.has(entry.name) || this.crons.has(entry.name)) {
      throw new Error(`Job registered twice: ${entry.name}`);
    }
    to.set(entry.name, entry);
  }
}
