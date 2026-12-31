import { readInboundPayloadDays } from "@folio/config/env";
import { channelAccounts as accounts, channelSyncStates as syncStates } from "@folio/database/schema/communication";
import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import {
  AccessTokens,
  ConnectionHealth,
  Deliveries,
  GrantRefused,
  IntegrationProviders,
  ProviderThrottled,
  ProviderUnavailable,
  connectionStates,
  deliveryReceived,
} from "../integrations/public.js";
import {
  Database,
  Entitlements,
  EventHandlers,
  InboundLedger,
  InboundSources,
  JobQueues,
  Jobs,
  Participants,
  failureCode,
  log,
  type StoredEvent,
  type Transaction,
} from "../platform/public.js";
import { MailboxAdapters, type MailAttachment, type MailboxMessage } from "./adapters.js";
import { Attachments } from "./attachments.js";
import { ConversationAudience } from "./audience.js";
import { MAIL_SOURCE, type MailAccount, classifyMail, ledgerId, mailPayload, normalizeAttachments, normalizeMail, storeMail } from "./mail.js";
import { tellObservers } from "./observers.js";

const SYNC_JOB = "communication.mailbox-sync";
const POLL = "communication.mailbox-poll";
const NOTICE = "communication.mailbox-notice";
/** Pages one run reads before it hands over to the next run, so one busy mailbox can't hold a worker. */
const PAGES = 20;
const DAY_MS = 86_400_000;
/** How far back a first sync and the daily reconciliation read (BR-COM-013, `[OPEN]` until the owner sets it). */
const HISTORY_DAYS = 30;
const CURSOR_BYTES = 2048;

interface SyncRequest {
  workspaceId: string;
  accountId: string;
}

/** Why a sync stopped, as the account shows it. */
type SyncError = "GRANT_REFUSED" | "PROVIDER_UNAVAILABLE" | "PROVIDER_DISABLED" | "NO_ADAPTER" | "CURSOR_INVALID";

/**
 * Keeps each active mailbox in step with its provider (BR-COM-014): a sync job per account reads its changes from the
 * cursor and puts each message into the inbound ledger, where `storeMail` keeps it. Push notices and a poll every 5
 * minutes ask for a sync; a day after the last reconciliation, a sync reads the whole history window again. Provider
 * calls never run inside a transaction, and a message's content never comes from a notice: a forged notice can only cause a read.
 */
@Injectable()
export class MailboxSync implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Deliveries) private readonly deliveries: Deliveries,
    @Inject(AccessTokens) private readonly tokens: AccessTokens,
    @Inject(ConnectionHealth) private readonly health: ConnectionHealth,
    @Inject(ConversationAudience) private readonly audience: ConversationAudience,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(Attachments) private readonly attachments: Attachments,
  ) {}

  onModuleInit() {
    this.participants.register(InboundSources, {
      name: MAIL_SOURCE,
      impl: {
        source: MAIL_SOURCE,
        retentionDays: readInboundPayloadDays(process.env),
        process: async (tx, delivery) => {
          const stored = await storeMail(tx, delivery);
          if (stored) {
            const message = { workspaceId: delivery.workspaceId, conversationId: stored.conversationId };
            await tellObservers(this.participants, (observer) => (stored.sent ? observer.onPublicReply(tx, { ...message, authorMembershipId: null }) : observer.onInboundMessage(tx, message)));
            await this.audience.announce(tx, delivery.workspaceId, [stored.conversationId]);
            this.attachments.request(delivery.workspaceId, stored.attachmentIds);
          }
          return undefined;
        },
      },
    });
    this.deliveries.registerConsumer("mailbox", NOTICE);
    this.handlers.register({ name: NOTICE, ...deliveryReceived, handle: (tx, event) => this.notice(tx, event) });
    this.jobs.handle({ name: SYNC_JOB, run: (data) => this.sync(data as SyncRequest) });
    this.jobs.every({ name: POLL, everySeconds: 300, run: () => this.poll() });
  }

  /** Queues a sync of one account unless one is waiting or running already. Failures are logged; the poll retries. */
  async request(workspaceId: string, accountId: string) {
    try {
      await this.queues.restore({ name: SYNC_JOB, jobId: `mailbox-sync-${accountId}`, runAt: new Date(), data: { workspaceId, accountId } });
    } catch (error) {
      log.error("A mailbox sync could not be queued.", { errorCode: failureCode(error) });
    }
  }

  /** The rest of a long read, a minute from now: this run's own job is still marked as running. */
  private async continueLater(workspaceId: string, accountId: string) {
    try {
      await this.queues.restore({ name: SYNC_JOB, jobId: `mailbox-sync-${accountId}-next`, runAt: new Date(Date.now() + 60_000), data: { workspaceId, accountId } });
    } catch (error) {
      log.error("The rest of a mailbox sync could not be queued.", { errorCode: failureCode(error) });
    }
  }

  /**
   * Asks the provider for push notices. They last some days, so each daily reconciliation asks again. Without them the
   * poll still reads the mailbox, so a failure is only logged.
   */
  private async subscribe(provider: string, token: string, address: string) {
    try {
      await this.providers.registered(provider)?.adapter.subscriptions?.subscribe(token, address);
    } catch (error) {
      if (error instanceof GrantRefused) throw error;
      log.warn("Push notices for a mailbox could not be started.", { handler: provider, errorCode: failureCode(error) });
    }
  }

  /** Every active mailbox of every workspace gets a sync. */
  async poll() {
    const active = await this.database.run({ systemJob: "mailbox-sync" }, (tx) =>
      tx.select({ id: accounts.id, workspaceId: accounts.workspaceId }).from(accounts).where(eq(accounts.status, "ACTIVE")),
    );
    for (const account of active) await this.request(account.workspaceId, account.id);
  }

  /**
   * A provider's notice that a mailbox changed. Only which account it names is used: the sync reads the messages from
   * the provider itself.
   */
  private async notice(tx: Transaction, event: StoredEvent) {
    const { deliveryId, connectionId, capability } = event.payload as { deliveryId: string; connectionId: string; capability?: string };
    if (capability !== "mailbox" || !event.workspaceId) return;
    const workspaceId = event.workspaceId;
    const [account] = await tx
      .select({ id: accounts.id, status: accounts.status })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.connectionId, connectionId)));
    await this.deliveries.completeDelivery(tx, deliveryId, account ? { status: "PROCESSED" } : { status: "REJECTED", errorCode: "ACCOUNT_NOT_FOUND" });
    if (account?.status === "ACTIVE") this.database.afterCommit(() => this.request(workspaceId, account.id));
  }

  /** One run for one account: from its cursor, or the whole history window when a reconciliation is due. */
  async sync({ workspaceId, accountId }: SyncRequest) {
    const loaded = await this.database.run({ workspaceId }, async (tx) => {
      const [account] = await tx
        .select({ id: accounts.id, workspaceId: accounts.workspaceId, kind: accounts.kind, ownerMembershipId: accounts.ownerMembershipId, address: accounts.address, status: accounts.status, connectionId: accounts.connectionId })
        .from(accounts)
        .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.id, accountId)));
      if (account?.status !== "ACTIVE" || (await this.entitlements.isHeld(workspaceId, tx, "conversations"))) return undefined;
      const connection = (await connectionStates(tx, workspaceId, [account.connectionId])).get(account.connectionId);
      const [state] = await tx
        .select({ cursor: syncStates.cursor, nextReconcileAt: syncStates.nextReconcileAt })
        .from(syncStates)
        .where(and(eq(syncStates.workspaceId, workspaceId), eq(syncStates.channelAccountId, accountId)));
      return { account, connection, state };
    });
    // A paused, disconnected or failing-for-good mailbox is not read; resuming or reauthorizing asks again. Nor is one of
    // a locked workspace; the poll asks again, and the sync goes on from its cursor.
    if (!loaded?.connection || (loaded.connection.status !== "ACTIVE" && loaded.connection.status !== "ERROR")) return;
    const { account, connection, state } = loaded;
    const adapter = this.participants.find(MailboxAdapters, connection.provider);
    if (!adapter) return this.stopped(workspaceId, accountId, "NO_ADAPTER");

    // A cursor without a next date is a reconciliation that is not finished: it goes on where the last run stopped.
    const unfinished = Boolean(state?.cursor && !state.nextReconcileAt);
    const starting = !state?.cursor || (state.nextReconcileAt !== null && state.nextReconcileAt.getTime() <= Date.now());
    const reconcile = starting || unfinished;
    let cursor = starting ? null : (state?.cursor ?? null);
    const since = new Date(Date.now() - HISTORY_DAYS * DAY_MS);
    try {
      const token = await this.tokens.access(workspaceId, account.connectionId);
      if (starting) await this.subscribe(connection.provider, token, account.address);
      let more = true;
      for (let page = 0; more && page < PAGES; page++) {
        if (await this.entitlements.isHeld(workspaceId, undefined, "conversations")) return;
        if (!(await this.providers.isOn(connection.provider))) return this.stopped(workspaceId, accountId, "PROVIDER_DISABLED");
        const changes = await adapter.inbound.changes(token, { address: account.address }, cursor, since);
        if (changes.cursor === "" || Buffer.byteLength(changes.cursor) > CURSOR_BYTES) return this.stopped(workspaceId, accountId, "CURSOR_INVALID");
        await this.take(account, changes.messages, async (messageId) => (await adapter.inbound.attachments?.(token, { address: account.address }, messageId)) ?? []);
        // The cursor moves only after the page is in the ledger: a crash reads the page again, and repeats change nothing.
        cursor = changes.cursor;
        more = changes.more;
        await this.advanced(workspaceId, accountId, cursor, reconcile ? (more ? "reading" : "done") : "none");
      }
      if (more) await this.continueLater(workspaceId, accountId);
    } catch (error) {
      if (error instanceof GrantRefused) {
        await this.tokens.refused(workspaceId, account.connectionId);
        return this.stopped(workspaceId, accountId, "GRANT_REFUSED");
      }
      if (error instanceof ProviderThrottled) return this.continueLater(workspaceId, accountId);
      if (error instanceof ProviderUnavailable) {
        await this.health.recordFailure(workspaceId, account.connectionId, "SYNC_FAILED");
        return this.stopped(workspaceId, accountId, "PROVIDER_UNAVAILABLE");
      }
      // The cursor stays, so the sync goes on from it once the provider is back (BR-OPS-032).
      if (error instanceof HttpException && codeOf(error) === "PROVIDER_DISABLED") return this.stopped(workspaceId, accountId, "PROVIDER_DISABLED");
      // The connection stopped receiving between the check and the token: nothing to record here.
      if (error instanceof HttpException && codeOf(error) === "CONNECTION_INACTIVE") return;
      throw error;
    }
    await this.health.recordSuccess(workspaceId, account.connectionId);
  }

  /**
   * Each message of a page into the ledger: a private one as an empty row, decided before anything is written. What
   * files a message has is asked only once it is to be kept.
   */
  private async take(account: MailAccount & { connectionId: string }, page: readonly MailboxMessage[], filesOf: (messageId: string) => Promise<readonly MailAttachment[]>) {
    for (const message of page) {
      const mail = normalizeMail(message);
      if (!mail) continue;
      const verdict = await this.database.run({ workspaceId: account.workspaceId }, (tx) => classifyMail(tx, account, mail));
      if (verdict === "STORED") continue;
      if (verdict === "KEEP" && message.attachments === "ASK") mail.attachments = normalizeAttachments(await filesOf(message.externalId));
      await this.ledger.receive({
        workspaceId: account.workspaceId,
        source: MAIL_SOURCE,
        targetId: account.id,
        externalId: ledgerId(account.id, mail.externalId),
        body: verdict === "PRIVATE" ? Buffer.alloc(0) : mailPayload(mail),
      });
    }
  }

  /** `reconciliation`: whether this page belongs to one, and whether it was the last; its end sets the next date. */
  private advanced(workspaceId: string, accountId: string, cursor: string, reconciliation: "none" | "reading" | "done") {
    const values = {
      cursor,
      lastSuccessAt: sql`statement_timestamp()`,
      lastErrorCode: null,
      lastErrorAt: null,
      lagSeconds: 0,
      updatedAt: sql`statement_timestamp()`,
      ...(reconciliation === "none" ? {} : { nextReconcileAt: reconciliation === "done" ? sql`statement_timestamp() + interval '1 day'` : null }),
    };
    return this.database.run({ workspaceId }, (tx) =>
      tx
        .insert(syncStates)
        .values({ workspaceId, channelAccountId: accountId, ...values })
        .onConflictDoUpdate({ target: [syncStates.workspaceId, syncStates.channelAccountId], set: values }),
    );
  }

  /** Records why the sync stopped and how far behind the mailbox is: the time since its last success, or since connecting. */
  private async stopped(workspaceId: string, accountId: string, code: SyncError) {
    await this.database.run({ workspaceId }, async (tx) => {
      const connectedAt = sql`(select ${accounts.createdAt} from ${accounts} where ${accounts.workspaceId} = ${workspaceId} and ${accounts.id} = ${accountId})`;
      const behind = (from: unknown) => sql`greatest(0, extract(epoch from statement_timestamp() - ${from}))::int`;
      await tx
        .insert(syncStates)
        .values({ workspaceId, channelAccountId: accountId, lastErrorCode: code, lastErrorAt: sql`statement_timestamp()`, lagSeconds: behind(connectedAt) })
        .onConflictDoUpdate({
          target: [syncStates.workspaceId, syncStates.channelAccountId],
          set: {
            lastErrorCode: code,
            lastErrorAt: sql`statement_timestamp()`,
            lagSeconds: behind(sql`coalesce(${syncStates.lastSuccessAt}, ${connectedAt})`),
            updatedAt: sql`statement_timestamp()`,
          },
        });
    });
  }
}

const codeOf = (error: HttpException) => (error.getResponse() as { error?: { code?: string } }).error?.code;
