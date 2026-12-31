import { randomUUID } from "node:crypto";
import type { SendNewEmailInput, SendReplyInput } from "@folio/contracts/communication";
import {
  channelAccounts as accounts,
  conversationLinks as links,
  conversationParticipants as participants,
  conversations,
  inboxChannels,
  inboxMembers,
  messageDeliveryEvents as deliveryEvents,
  messages,
} from "@folio/database/schema/communication";
import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, desc, eq, exists, inArray, isNotNull, ne, notInArray, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { assertVisible as assertCustomersVisible } from "../customers/public.js";
import { AccessTokens, ConnectionHealth, GrantRefused, IntegrationProviders, ProviderUnavailable, connectionStates } from "../integrations/public.js";
import { assertVisible as assertLeadsVisible } from "../leads/public.js";
import { Database, Entitlements, JobQueues, Jobs, Participants, apiError, failureCode, idempotent, log, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, memberActor, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { MailboxAdapters, SendRefused, type OutboundMail } from "./adapters.js";
import { recordAssignment } from "./assignment.js";
import { Attachments } from "./attachments.js";
import { ConversationAudience } from "./audience.js";
import { mayRetry, messageColumns, messageView } from "./inbox.js";
import { linkTo, peopleByAddress, peopleSeenBy } from "./matching.js";
import { tellObservers } from "./observers.js";
import { visibleConversation } from "./scope.js";
import type { QueuedEmail, SendingAccount } from "./types.js";

const SEND_JOB = "communication.mail-send";
const SWEEP = "communication.mail-send-sweep";
const SWEEP_BATCH = 500;
/** An attempt older than this died with its worker; a provider call ends long before. */
const ATTEMPT_MINUTES = 5;
const SUBJECT_CHARS = 500;
const REFERENCES = 20;

interface SendRequest {
  workspaceId: string;
  messageId: string;
}
type Account = Pick<typeof accounts.$inferSelect, "id" | "kind" | "address" | "displayName" | "status" | "connectionId">;
const accountColumns = { id: accounts.id, kind: accounts.kind, address: accounts.address, displayName: accounts.displayName, status: accounts.status, connectionId: accounts.connectionId };

/** BR-COM-008: the mailboxes a member may send from: their own, and the shared ones feeding an inbox they belong to. */
const sendableBy = (tx: Transaction, workspaceId: string, membershipId: string) =>
  or(
    and(eq(accounts.kind, "PERSONAL"), eq(accounts.ownerMembershipId, membershipId)),
    and(
      eq(accounts.kind, "SHARED"),
      exists(
        tx
          .select({ one: sql`1` })
          .from(inboxChannels)
          .innerJoin(inboxMembers, and(eq(inboxMembers.workspaceId, inboxChannels.workspaceId), eq(inboxMembers.inboxId, inboxChannels.inboxId)))
          .where(and(eq(inboxChannels.workspaceId, workspaceId), eq(inboxChannels.channelAccountId, accounts.id), eq(inboxMembers.membershipId, membershipId))),
      ),
    ),
  );

/** How far a message has come; its status never moves back (BR-COM-008). */
const reached = { QUEUED: 0, SENDING: 1, FAILED: 2, SENT: 3, DELIVERED: 4 } as const;

/**
 * Records what the provider says happened to a sent message, and moves its status forward only: a late SENT never
 * replaces DELIVERED. A bounce of a message that was not delivered makes it FAILED.
 */
export async function recordDelivery(tx: Transaction, workspaceId: string, messageId: string, event: "SENT" | "DELIVERED" | "BOUNCED", code: string | null = null) {
  const where = and(eq(messages.workspaceId, workspaceId), eq(messages.id, messageId));
  const [row] = await tx.select({ status: messages.status, failureCode: messages.failureCode }).from(messages).where(where).for("update");
  if (!row?.status) return;
  await tx.insert(deliveryEvents).values({ workspaceId, messageId, event, code });
  if (event === "BOUNCED") {
    if (row.status !== "DELIVERED") await tx.update(messages).set({ status: "FAILED", failureCode: "BOUNCED" }).where(where);
  } else if (reached[event] > reached[row.status] && row.failureCode !== "BOUNCED") {
    await tx.update(messages).set({ status: event, failureCode: null }).where(where);
  }
}

/**
 * Sending email from Folio (BR-COM-008). A command stores the message as QUEUED and answers at once; a job sends it
 * outside any transaction, and a failure stays on the message until someone retries it. Only outbound, external
 * messages are ever sent: an internal note is refused even when it is queued directly (BR-COM-009).
 */
@Injectable()
export class Sending implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(AccessTokens) private readonly tokens: AccessTokens,
    @Inject(ConnectionHealth) private readonly health: ConnectionHealth,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(ConversationAudience) private readonly audience: ConversationAudience,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(Attachments) private readonly attachments: Attachments,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: SEND_JOB, run: (data) => this.send(data as SendRequest), cancel: (_tx, data) => this.failed((data as SendRequest).workspaceId, (data as SendRequest).messageId, "SEND_CANCELLED") });
    this.jobs.every({ name: SWEEP, everySeconds: 60, run: () => this.sweep() });
  }

  /** `listSendingAccounts`: the active mailboxes the caller may send from, their own first. */
  async accounts(actor: ActorContext): Promise<{ data: SendingAccount[] }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await tx
        .select(accountColumns)
        .from(accounts)
        .where(and(eq(accounts.workspaceId, actor.workspaceId), eq(accounts.status, "ACTIVE"), sendableBy(tx, actor.workspaceId, actor.membershipId)))
        .orderBy(asc(accounts.kind), asc(accounts.address));
      const limits = await this.attachmentLimits(tx, actor.workspaceId, rows);
      return { data: rows.map(({ id, kind, address, displayName }) => ({ id, kind, address, displayName, maxAttachmentBytes: limits.get(id) ?? 0 })) };
    });
  }

  /** Bytes of files each mailbox can send in one email; 0 when its provider sends none or this server takes no files. */
  private async attachmentLimits(tx: Transaction, workspaceId: string, from: readonly Account[]): Promise<Map<string, number>> {
    if (!this.attachments.offered) return new Map();
    const connections = await connectionStates(tx, workspaceId, from.map((account) => account.connectionId));
    return new Map(
      from.map((account) => {
        const provider = connections.get(account.connectionId)?.provider;
        return [account.id, (provider && this.participants.find(MailboxAdapters, provider)?.outbound?.maxAttachmentBytes) || 0];
      }),
    );
  }

  /** `sendReply`. */
  async reply(actor: ActorContext, conversationId: string, input: SendReplyInput, key: string) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      idempotent(tx, { scope: scopeOf(actor), operation: "sendReply", key, input: { conversationId, ...input } }, async () => {
        await visibleConversation(tx, actor, conversationId, true);
        const account = await this.sender(tx, actor, input.fromAccountId);
        const [row] = await tx.select({ subject: conversations.subject }).from(conversations).where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId)));
        const own = row?.subject ?? "";
        const subject = input.subject || (/^re:/i.test(own) ? own : `Re: ${own}`.trim());
        const messageId = await this.queue(tx, actor, conversationId, account, { ...input, subject: Array.from(subject).slice(0, SUBJECT_CHARS).join("") });
        return { status: 202, body: { conversationId, messageId } };
      }),
    );
    return this.answer(actor, result.body);
  }

  /** `sendNewEmail`: a new conversation, assigned to its sender. */
  async start(actor: ActorContext, input: SendNewEmailInput, key: string) {
    const workspaceId = actor.workspaceId;
    const result = await this.database.run({ workspaceId }, (tx) =>
      idempotent(tx, { scope: scopeOf(actor), operation: "sendNewEmail", key, input }, async () => {
        const account = await this.sender(tx, actor, input.fromAccountId);
        const record = await recordOf(tx, actor, input);
        const [feeds] = await tx
          .select({ inboxId: inboxChannels.inboxId })
          .from(inboxChannels)
          .where(and(eq(inboxChannels.workspaceId, workspaceId), eq(inboxChannels.channelAccountId, account.id)));
        // The member chose to write to these people, so the conversation never waits in the unmatched list.
        const [created] = await tx
          .insert(conversations)
          .values({ workspaceId, channelAccountId: account.id, inboxId: feeds?.inboxId ?? null, subject: input.subject, matched: true, lastMessageAt: sql`statement_timestamp()` })
          .returning({ id: conversations.id });
        if (!created) throw new Error("A conversation insert returns its row.");
        const people = [...input.to, ...(input.cc ?? [])];
        // From their own mailbox, only records the member can see: a link opens the email to the record's readers.
        const found = account.kind === "PERSONAL" ? await peopleSeenBy(tx, actor, people) : await peopleByAddress(tx, workspaceId, people);
        const values = [
          ...(record ? [{ origin: "MANUAL" as const, createdByMembershipId: actor.membershipId, ...record }] : []),
          ...found.map((person) => ({ origin: "AUTO" as const, ...linkTo(person) })),
        ];
        for (const value of values) await tx.insert(links).values({ workspaceId, conversationId: created.id, ...value }).onConflictDoNothing();
        await recordAssignment(tx, workspaceId, { conversationId: created.id, from: null, to: actor.membershipId, actorMembershipId: actor.membershipId });
        const messageId = await this.queue(tx, actor, created.id, account, input);
        return { status: 202, body: { conversationId: created.id, messageId } };
      }),
    );
    return this.answer(actor, result.body);
  }

  /** `retryMessage`: a failed email goes back in the queue, for its author or an Owner or Admin. */
  async retry(actor: ActorContext, messageId: string) {
    const where = and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, messageId));
    const conversationId = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [found] = await tx.select({ conversationId: messages.conversationId }).from(messages).where(where);
      if (!found) throw notFound();
      await visibleConversation(tx, actor, found.conversationId, true);
      const [row] = await tx.select().from(messages).where(where).for("update");
      if (row?.status !== "FAILED" || row.failureCode === "BOUNCED") throw apiError(409, "MESSAGE_NOT_FAILED", "This email can't be sent again.");
      if (!mayRetry(actor, row)) throw apiError(403, "FORBIDDEN", "Only its author, an owner or an admin can send this email again.");
      await tx.update(messages).set({ status: "QUEUED", failureCode: null, queuedAt: sql`statement_timestamp()` }).where(where);
      this.database.afterCommit(() => this.request({ workspaceId: actor.workspaceId, messageId }));
      await this.audience.announce(tx, actor.workspaceId, [found.conversationId]);
      return found.conversationId;
    });
    return this.answer(actor, { conversationId, messageId });
  }

  /** The mailbox to send from: 403 unless the actor may use it, whether or not it exists; 409 while it can't send. */
  private async sender(tx: Transaction, actor: ActorContext, accountId: string): Promise<Account> {
    const [account] = await tx
      .select(accountColumns)
      .from(accounts)
      .where(and(eq(accounts.workspaceId, actor.workspaceId), eq(accounts.id, accountId), sendableBy(tx, actor.workspaceId, actor.membershipId)));
    if (!account) throw apiError(403, "FORBIDDEN", "You can't send from this mailbox.");
    if (account.status !== "ACTIVE") throw apiError(409, "ACCOUNT_INACTIVE", "This mailbox is paused or disconnected.");
    const provider = (await connectionStates(tx, actor.workspaceId, [account.connectionId])).get(account.connectionId)?.provider;
    if (provider && !(await this.providers.isOn(provider, tx))) throw apiError(409, "PROVIDER_DISABLED", "Folio has switched this mail provider off for now. Try again later.");
    return account;
  }

  /** Stores the message as QUEUED with a Message-ID of its own, and asks for the send once everything is committed. */
  private async queue(tx: Transaction, actor: ActorContext, conversationId: string, account: Account, mail: { to: string[]; cc?: string[] | undefined; subject: string; body: string; attachmentIds?: string[] | undefined }) {
    const workspaceId = actor.workspaceId;
    const [latest] = await tx
      .select({ rfcMessageId: messages.rfcMessageId })
      .from(messages)
      .where(and(eq(messages.workspaceId, workspaceId), eq(messages.conversationId, conversationId), eq(messages.visibility, "EXTERNAL"), isNotNull(messages.rfcMessageId)))
      .orderBy(desc(messages.sentAt), desc(messages.id))
      .limit(1);
    const id = randomUUID();
    const cc = mail.cc ?? [];
    await tx.insert(messages).values({
      id,
      workspaceId,
      conversationId,
      channelAccountId: account.id,
      direction: "OUTBOUND",
      visibility: "EXTERNAL",
      rfcMessageId: `${id}@${account.address.slice(account.address.lastIndexOf("@") + 1)}`,
      inReplyTo: latest?.rfcMessageId ?? null,
      fromAddress: account.address,
      fromName: account.displayName || null,
      toAddresses: mail.to,
      ccAddresses: cc,
      sentAt: sql`statement_timestamp()`,
      subject: mail.subject,
      bodyText: mail.body.replace(/\r\n?/g, "\n"),
      status: "QUEUED",
      authorMembershipId: actor.membershipId,
    });
    const attached = mail.attachmentIds ?? [];
    if (attached.length) await this.attachments.attach(tx, actor, id, attached, (await this.attachmentLimits(tx, workspaceId, [account])).get(account.id) ?? 0);
    const people = [...mail.to.map((address) => ({ address, role: "TO" as const })), ...cc.map((address) => ({ address, role: "CC" as const }))];
    await tx.insert(participants).values(people.map((entry) => ({ workspaceId, conversationId, ...entry }))).onConflictDoNothing();
    await tx
      .update(conversations)
      .set({ lastMessageAt: sql`greatest(${conversations.lastMessageAt}, statement_timestamp())`, version: sql`${conversations.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.id, conversationId)));
    this.database.afterCommit(() => this.request({ workspaceId, messageId: id }));
    await this.audience.announce(tx, workspaceId, [conversationId]);
    return id;
  }

  private async answer(actor: ActorContext, sent: { conversationId: string; messageId: string }): Promise<{ data: QueuedEmail }> {
    const { row, files } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [found] = await tx.select(messageColumns).from(messages).where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, sent.messageId)));
      return { row: found, files: await this.attachments.ofMessages(tx, actor, found ? [found.id] : []) };
    });
    if (!row) throw notFound();
    const names = await this.members.describeMembers(actor, row.authorMembershipId ? [row.authorMembershipId] : []);
    return { data: { conversationId: sent.conversationId, message: messageView(actor, row, names, files) } };
  }

  /** Queues the send unless it is waiting or running already. A failure here is logged; the sweep asks again. */
  private async request(data: SendRequest) {
    try {
      await this.queues.restore({ name: SEND_JOB, jobId: `mail-send-${data.messageId}`, runAt: new Date(), data: { ...data } });
    } catch (error) {
      log.error("An email could not be queued for sending.", { errorCode: failureCode(error) });
    }
  }

  /** Asks again for messages whose job was lost, or whose attempt died with its worker. */
  async sweep() {
    const locked = new Set<string>();
    for (;;) {
      const waiting = await this.database.run({ systemJob: "mail-send" }, (tx) =>
        tx
          .select({ workspaceId: messages.workspaceId, messageId: messages.id })
          .from(messages)
          .where(
            and(
              or(
                and(eq(messages.status, "QUEUED"), sql`${messages.createdAt} < statement_timestamp() - interval '1 minute'`),
                and(eq(messages.status, "SENDING"), stale),
              ),
              locked.size > 0 ? notInArray(messages.workspaceId, [...locked]) : undefined,
            ),
          )
          .orderBy(asc(messages.createdAt))
          .limit(SWEEP_BATCH),
      );
      const held = await this.entitlements.heldAmong(waiting.map((message) => message.workspaceId), "conversations");
      for (const message of waiting) if (!held.has(message.workspaceId)) await this.request(message);
      // A full batch with locked workspaces in it may hide other messages behind them.
      if (held.size === 0 || waiting.length < SWEEP_BATCH) return;
      for (const workspaceId of held) locked.add(workspaceId);
    }
  }

  /** One attempt to send one message. Everything is checked again as it is now: who may send can have changed. */
  async send({ workspaceId, messageId }: SendRequest) {
    const claimed = await this.claim(workspaceId, messageId);
    if (!claimed) return;
    const { provider, connectionId, mail } = claimed;
    const outbound = this.participants.find(MailboxAdapters, provider)?.outbound;
    if (!outbound) return this.failed(workspaceId, messageId, "NO_ADAPTER");
    let sent: Awaited<ReturnType<typeof outbound.send>>;
    try {
      const files = await this.attachments.toSend(workspaceId, messageId);
      if (!files) return await this.failed(workspaceId, messageId, "ATTACHMENT_MISSING");
      sent = await outbound.send(await this.tokens.access(workspaceId, connectionId), files.length ? { ...mail, attachments: files } : mail);
    } catch (error) {
      if (error instanceof GrantRefused) {
        await this.tokens.refused(workspaceId, connectionId);
        return this.failed(workspaceId, messageId, "GRANT_REFUSED");
      }
      if (error instanceof ProviderUnavailable) {
        await this.health.recordFailure(workspaceId, connectionId, "SEND_FAILED");
        return this.failed(workspaceId, messageId, "PROVIDER_UNAVAILABLE");
      }
      if (error instanceof SendRefused) return this.failed(workspaceId, messageId, "REFUSED");
      if (error instanceof HttpException) return this.failed(workspaceId, messageId, codeOf(error) === "PROVIDER_DISABLED" ? "PROVIDER_DISABLED" : "ACCOUNT_INACTIVE");
      log.error("An email could not be sent.", { errorCode: failureCode(error) });
      return this.failed(workspaceId, messageId, "SEND_FAILED");
    }
    await this.sent(workspaceId, messageId, sent);
    await this.health.recordSuccess(workspaceId, connectionId);
  }

  /** Takes the message for one attempt, or records why it can't be sent. Undefined when there is nothing to do. */
  private claim(workspaceId: string, messageId: string) {
    return this.database.run({ workspaceId }, async (tx) => {
      // The message waits, unchanged, until the workspace is paid for or open again; the sweep then asks again.
      if (await this.entitlements.isHeld(workspaceId, tx, "conversations")) return undefined;
      const where = and(eq(messages.workspaceId, workspaceId), eq(messages.id, messageId));
      const [row] = await tx.select({ message: messages, abandoned: sql<boolean>`coalesce(${stale}, false)` }).from(messages).where(where).for("update");
      if (!row) return undefined;
      const { message, abandoned } = row;
      if (message.visibility !== "EXTERNAL" || message.direction !== "OUTBOUND") {
        log.error("A message that is never sent was queued for sending.", { errorCode: "NOT_SENDABLE" });
        return undefined;
      }
      if (message.status !== "QUEUED" && !(message.status === "SENDING" && abandoned)) return undefined;
      // BR-OPS-015: written before a suspension that is over now. Its author decides whether it still fits.
      const { reactivatedAt } = await workspaceSettings(tx, workspaceId);
      if (reactivatedAt && message.queuedAt < reactivatedAt) return this.fail(tx, workspaceId, message, "WORKSPACE_SUSPENDED");
      const author = message.authorMembershipId ? await memberActor(tx, { workspaceId }, message.authorMembershipId) : null;
      if (!author || !can(author, "conversations.reply")) return this.fail(tx, workspaceId, message, "NOT_ALLOWED");
      const [account] = await tx
        .select(accountColumns)
        .from(accounts)
        .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.id, message.channelAccountId), sendableBy(tx, workspaceId, author.membershipId)));
      if (!account) return this.fail(tx, workspaceId, message, "NOT_ALLOWED");
      const connection = (await connectionStates(tx, workspaceId, [account.connectionId])).get(account.connectionId);
      if (account.status !== "ACTIVE" || !connection) return this.fail(tx, workspaceId, message, "ACCOUNT_INACTIVE");
      await tx.update(messages).set({ status: "SENDING", attemptedAt: sql`statement_timestamp()` }).where(where);
      const [conversation] = await tx
        .select({ accountId: conversations.channelAccountId, threadId: conversations.externalThreadId })
        .from(conversations)
        .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.id, message.conversationId)));
      const earlier = await tx
        .select({ rfcMessageId: messages.rfcMessageId })
        .from(messages)
        .where(
          and(
            eq(messages.workspaceId, workspaceId),
            eq(messages.conversationId, message.conversationId),
            isNotNull(messages.rfcMessageId),
            ne(messages.id, messageId),
            sql`${messages.sentAt} <= ${message.sentAt.toISOString()}::timestamptz`,
          ),
        )
        .orderBy(desc(messages.sentAt), desc(messages.id))
        .limit(REFERENCES);
      const mail: OutboundMail = {
        key: message.id,
        rfcMessageId: message.rfcMessageId ?? message.id,
        retry: message.attemptedAt !== null,
        from: { address: account.address, name: account.displayName },
        to: message.toAddresses,
        cc: message.ccAddresses,
        subject: message.subject,
        text: message.bodyText,
        ...(message.inReplyTo ? { inReplyTo: message.inReplyTo } : {}),
        references: earlier.flatMap((entry) => entry.rfcMessageId ?? []).reverse(),
        // A thread ID means something only in the mailbox it came from.
        ...(conversation?.threadId && conversation.accountId === account.id ? { threadId: conversation.threadId } : {}),
      };
      return { provider: connection.provider, connectionId: account.connectionId, mail };
    });
  }

  private async sent(workspaceId: string, messageId: string, result: { externalId?: string | undefined; threadId?: string | undefined }) {
    await this.database.run({ workspaceId }, async (tx) => {
      const where = and(eq(messages.workspaceId, workspaceId), eq(messages.id, messageId));
      const [message] = await tx.select().from(messages).where(where).for("update");
      if (!message) return;
      // A provider that replaces the Message-ID lets a sync store the sent copy first: the message Folio wrote stays.
      if (result.externalId) {
        const copy = and(eq(messages.workspaceId, workspaceId), eq(messages.channelAccountId, message.channelAccountId), eq(messages.externalMessageId, result.externalId), ne(messages.id, messageId));
        const copies = await tx.select({ id: messages.id }).from(messages).where(copy).for("update");
        await this.attachments.releaseOf(tx, workspaceId, copies.map((row) => row.id));
        await tx.delete(messages).where(copy);
        await tx.update(messages).set({ externalMessageId: result.externalId }).where(where);
      }
      if (result.threadId) {
        await tx
          .update(conversations)
          .set({ externalThreadId: sql`coalesce(${conversations.externalThreadId}, ${result.threadId})` })
          .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.id, message.conversationId), eq(conversations.channelAccountId, message.channelAccountId)));
      }
      await recordDelivery(tx, workspaceId, messageId, "SENT");
      if (message.authorMembershipId) {
        await append(tx, { type: "MEMBER", workspaceId, membershipId: message.authorMembershipId }, {
          action: "message.sent",
          entityType: "conversation",
          entityId: message.conversationId,
          changes: { messageId, recipients: message.toAddresses.length + message.ccAddresses.length },
        });
      }
      await tellObservers(this.participants, (observer) => observer.onPublicReply(tx, { workspaceId, conversationId: message.conversationId, authorMembershipId: message.authorMembershipId }));
      await this.audience.announce(tx, workspaceId, [message.conversationId]);
    });
  }

  private async failed(workspaceId: string, messageId: string, code: string) {
    await this.database.run({ workspaceId }, async (tx) => {
      const [message] = await tx
        .select({ id: messages.id, conversationId: messages.conversationId })
        .from(messages)
        .where(and(eq(messages.workspaceId, workspaceId), eq(messages.id, messageId), inArray(messages.status, ["QUEUED", "SENDING"])))
        .for("update");
      if (message) await this.fail(tx, workspaceId, message, code);
    });
  }

  private async fail(tx: Transaction, workspaceId: string, message: { id: string; conversationId: string }, code: string): Promise<undefined> {
    await tx.update(messages).set({ status: "FAILED", failureCode: code }).where(and(eq(messages.workspaceId, workspaceId), eq(messages.id, message.id)));
    await tx.insert(deliveryEvents).values({ workspaceId, messageId: message.id, event: "FAILED", code });
    await this.audience.announce(tx, workspaceId, [message.conversationId]);
    return undefined;
  }
}

const stale = sql`${messages.attemptedAt} < statement_timestamp() - make_interval(mins => ${sql.raw(String(ATTEMPT_MINUTES))})`;
const scopeOf = (actor: ActorContext) => ({ kind: "MEMBERSHIP" as const, id: actor.membershipId, workspaceId: actor.workspaceId });

/** The record a new email is about, which the actor must be able to see. */
async function recordOf(tx: Transaction, actor: ActorContext, input: SendNewEmailInput) {
  const { recordType, recordId } = input;
  if (!recordType || !recordId) return null;
  if (recordType === "LEAD") {
    await assertLeadsVisible(tx, actor, [recordId]);
    return { leadId: recordId };
  }
  await assertCustomersVisible(tx, actor, recordType === "CONTACT" ? { contactIds: [recordId] } : { companyIds: [recordId] });
  return recordType === "CONTACT" ? { contactId: recordId } : { companyId: recordId };
}

const codeOf = (error: HttpException) => (error.getResponse() as { error?: { code?: string } }).error?.code;
