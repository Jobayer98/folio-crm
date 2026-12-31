import { randomUUID } from "node:crypto";
import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { webOrigin } from "../auth/public.js";
import {
  AccessTokens,
  ConnectionHealth,
  Deliveries,
  GrantRefused,
  IntegrationProviders,
  ProviderThrottled,
  ProviderUnavailable,
  deliveryReceived,
} from "../integrations/public.js";
import { Database, Entitlements, EventHandlers, JobQueues, Jobs, Participants, Purges, RedisConnection, RunLater, failureCode, log, type StoredEvent, type Transaction } from "../platform/public.js";
import { CalendarAdapters, CalendarMissing, EventMissing, EventRefused, type CalendarAdapter, type OutsideEvent } from "./providers.js";
import { REFRESH_SECONDS, busyWindow, retryDelayMs, watchDue } from "./sync-rules.js";
import { SyncStore, type Link } from "./sync-store.js";

const SYNC_JOB = "calendar.sync";
const POLL = "calendar.sync-poll";
const NOTICE = "calendar.sync-notice";
const MINUTE = 60_000;
/** One sync of a calendar at a time. The lock outlasts a run, whose last provider call may still be waiting. */
const LOCK_MS = 10 * MINUTE;
/** A run hands over to the next one after this long, before its access token can expire. */
const RUN_MS = 4 * MINUTE;
/** Events one run writes at most, so one busy calendar can't hold a worker. */
const EVENTS = 100;

interface SyncRequest {
  workspaceId: string;
  linkId: string;
}

/**
 * Keeps each linked calendar in step with Folio (BR-CAL-005). One job per calendar writes its member's meetings to it
 * and then reads when it is busy. A change of a meeting, a provider's notice and a poll every 15 minutes ask for a
 * sync, which compares what the calendar holds with the meetings, so a lost request is made up for by the next. Provider
 * calls never run inside a transaction, and a provider that is down never holds up a meeting.
 */
@Injectable()
export class CalendarSync implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SyncStore) private readonly store: SyncStore,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Deliveries) private readonly deliveries: Deliveries,
    @Inject(AccessTokens) private readonly tokens: AccessTokens,
    @Inject(ConnectionHealth) private readonly health: ConnectionHealth,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.deliveries.registerConsumer("calendar", NOTICE);
    this.handlers.register({ name: NOTICE, ...deliveryReceived, handle: (tx, event) => this.notice(tx, event) });
    this.jobs.handle({ name: SYNC_JOB, run: (data) => this.sync(data as SyncRequest) });
    this.jobs.every({ name: POLL, everySeconds: REFRESH_SECONDS, run: () => this.poll() });
    this.purges.register({ name: "calendar.busy-blocks", purgeExpired: (limit) => this.store.purge(limit) });
  }

  /** Asks for a sync now. Never fails: the poll makes up for a request that could not be queued. */
  request(workspaceId: string, linkId: string): Promise<void> {
    return this.queue({ workspaceId, linkId }, new Date(), new Date(Date.now() + 5_000));
  }

  /** After the commit, a sync of every linked calendar of these members. */
  async requestFor(tx: Transaction, workspaceId: string, membershipIds: readonly string[]) {
    if (membershipIds.length === 0) return;
    const found = await this.store.linksOf(tx, workspaceId, membershipIds);
    if (found.length === 0) return;
    // Not awaited: with Redis away each request takes seconds to give up, and the member's save would wait for all of them.
    this.database.afterCommit(() => {
      for (const { id } of found) void this.request(workspaceId, id);
    });
  }

  /** Every linked calendar of every workspace gets a sync. */
  async poll() {
    const active = await this.store.active();
    for (const link of active) await this.request(link.workspaceId, link.id);
  }

  /** A running job keeps its ID, and what changed since it started may be missed: the second ID runs after it. */
  private async queue(data: SyncRequest, runAt: Date, after = runAt) {
    try {
      const job = { name: SYNC_JOB, data: { ...data } };
      if (await this.queues.restore({ ...job, jobId: `calendar-sync-${data.linkId}`, runAt })) return;
      await this.queues.restore({ ...job, jobId: `calendar-sync-${data.linkId}-next`, runAt: after });
    } catch (error) {
      log.error("A calendar sync could not be queued.", { errorCode: failureCode(error) });
    }
  }

  /** A provider's notice says only which account changed: the times are read from the provider itself. */
  private async notice(tx: Transaction, event: StoredEvent) {
    const { deliveryId, connectionId, capability } = event.payload as { deliveryId: string; connectionId: string; capability?: string };
    if (capability !== "calendar" || !event.workspaceId) return;
    const workspaceId = event.workspaceId;
    const link = await this.store.linkOf(tx, workspaceId, connectionId);
    await this.deliveries.completeDelivery(tx, deliveryId, link ? { status: "PROCESSED" } : { status: "REJECTED", errorCode: "ACCOUNT_NOT_FOUND" });
    if (link?.status === "ACTIVE") this.database.afterCommit(() => this.request(workspaceId, link.id));
  }

  async sync(request: SyncRequest) {
    const lock = `calendar:sync:${request.linkId}`;
    const holder = randomUUID();
    if ((await this.redis.client.set(lock, holder, "PX", LOCK_MS, "NX")) !== "OK") {
      // This job waits itself: both job IDs may be taken by the two that run now, and a new request would be dropped.
      throw new RunLater(30);
    }
    try {
      await this.run(request);
    } finally {
      // Release only our own lock: a slow run may have outlived it.
      await this.redis.client.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, lock, holder);
    }
  }

  private async run(request: SyncRequest) {
    const { workspaceId, linkId } = request;
    const loaded = await this.store.load(workspaceId, linkId);
    if (!loaded || (await this.entitlements.isHeld(workspaceId, undefined, "calendar"))) return;
    // A disconnected calendar, one to reconnect, or one of a held workspace is left alone; the poll asks again.
    if (!loaded.connection || (loaded.connection.status !== "ACTIVE" && loaded.connection.status !== "ERROR")) return;
    const { link, connection, timeZone } = loaded;
    const adapter = this.participants.find(CalendarAdapters, link.provider);
    if (!adapter) return void (await this.store.failed(link, "NO_ADAPTER"));
    try {
      const token = await this.tokens.access(workspaceId, link.connectionId);
      if (watchDue(link.watchExpiresAt, new Date())) await this.watch(link, adapter, token, connection.externalAccountId ?? "");
      const pushed = await this.push(link, adapter, token);
      if (pushed === "stopped") return;
      const window = busyWindow(new Date());
      const spans = await adapter.busy(token, { ...window, timeZone });
      await this.store.saveBusy(link, window, spans);
      if (pushed === "more") await this.queue(request, new Date(Date.now() + 5_000));
    } catch (error) {
      if (error instanceof GrantRefused) {
        await this.tokens.refused(workspaceId, link.connectionId);
        return void (await this.store.failed(link, "GRANT_REFUSED"));
      }
      if (error instanceof ProviderThrottled) return this.queue(request, new Date(Date.now() + MINUTE));
      if (error instanceof ProviderUnavailable) {
        await this.health.recordFailure(workspaceId, link.connectionId, "SYNC_FAILED");
        const failures = await this.store.failed(link, "PROVIDER_UNAVAILABLE");
        return this.queue(request, new Date(Date.now() + retryDelayMs(failures)));
      }
      // Nothing is lost: the poll goes on once the provider is switched on again.
      if (codeOf(error) === "PROVIDER_DISABLED") return void (await this.store.failed(link, "PROVIDER_DISABLED"));
      // The connection stopped working between the check and the token, which its own status says.
      if (codeOf(error) === "CONNECTION_INACTIVE") return;
      throw error;
    }
    await this.health.recordSuccess(workspaceId, link.connectionId);
  }

  /** Without notices the poll still reads the calendar, so a failure to get them is only logged. */
  private async watch(link: Link, adapter: CalendarAdapter, token: string, accountId: string) {
    if (!adapter.watch || !accountId) return;
    try {
      const watchExpiresAt = await adapter.watch(token, accountId);
      if (watchExpiresAt) await this.store.change(link, { watchExpiresAt });
    } catch (error) {
      if (error instanceof GrantRefused) throw error;
      log.warn("Notices for a calendar could not be started.", { handler: link.provider, errorCode: failureCode(error) });
    }
  }

  /** Writes what the calendar lacks. `more`: some is left for the next run. `stopped`: the calendar may not be used any more. */
  private async push(link: Link, adapter: CalendarAdapter, token: string): Promise<"done" | "more" | "stopped"> {
    const started = Date.now();
    const state = { calendarId: link.externalCalendarId, remade: false };
    for (let done = 0; ; ) {
      const due = await this.store.due(link);
      if (due.length === 0) return "done";
      for (const meetingId of due) {
        if (done >= EVENTS || Date.now() - started > RUN_MS) return "more";
        done += 1;
        if (!(await this.pushOne(link, adapter, token, meetingId, state))) return "stopped";
      }
      // Staff may switch the provider off, or the workspace be held, while a long run goes on.
      if ((await this.entitlements.isHeld(link.workspaceId, undefined, "calendar")) || !(await this.providers.isOn(link.provider))) return "stopped";
    }
  }

  /** One meeting, read again just before it is written. Returns false when the calendar was disconnected meanwhile. */
  private async pushOne(link: Link, adapter: CalendarAdapter, token: string, meetingId: string, state: { calendarId: string | null; remade: boolean }): Promise<boolean> {
    const plan = await this.store.plan(link, meetingId);
    if (!plan) return false;
    const { step, meeting, row } = plan;
    if (step === "none" || !meeting || !row) return true;
    if (step === "forget" || (step === "clear" && adapter.createCalendar && !state.calendarId)) return this.store.forget(row);
    const outside = outsideEvent(row, meeting);
    try {
      if (adapter.createCalendar && !state.calendarId) {
        state.calendarId = await adapter.createCalendar(token);
        await this.store.change(link, { externalCalendarId: state.calendarId });
      }
      if (step === "remove" && row.externalId) await adapter.remove(token, state.calendarId, row.externalId);
      else {
        const externalId = await adapter.write(token, state.calendarId, outside, row.externalId);
        if (step !== "clear") return this.store.mark(row, { externalId, meetingVersion: meeting.version });
        await adapter.remove(token, state.calendarId, externalId);
      }
      return this.store.forget(row);
    } catch (error) {
      // Its owner deleted it there: it comes back while the meeting is still ahead.
      if (error instanceof EventMissing) return this.store.forget(row);
      if (error instanceof EventRefused) {
        if (step === "clear") return this.store.forget(row);
        // What the calendar still shows is out of date, and nothing would remove it once its ID is dropped.
        if (row.externalId) await adapter.remove(token, state.calendarId, row.externalId);
        return this.store.refused(row, meeting.version);
      }
      if (error instanceof CalendarMissing) {
        if (state.remade) throw new ProviderUnavailable("The calendar just made is missing.");
        state.calendarId = null;
        state.remade = true;
        await this.store.calendarGone(link);
        return true;
      }
      throw error;
    }
  }
}

/** BR-CAL-002: the title, time and place, and the way back to Folio. Notes, the customer and the record stay out. */
export const outsideEvent = (row: { id: string }, meeting: { id: string; workspaceId: string; title: string; startsAt: Date; endsAt: Date; location: string | null }): OutsideEvent => ({
  key: row.id,
  title: meeting.title,
  startsAt: meeting.startsAt,
  endsAt: meeting.endsAt,
  location: meeting.location,
  url: `${webOrigin().replace(/\/$/, "")}/w/${meeting.workspaceId}/calendar?meeting=${meeting.id}`,
});

const codeOf = (error: unknown) => (error instanceof HttpException ? (error.getResponse() as { error?: { code?: string } }).error?.code : undefined);
