import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { fileExtension } from "@folio/contracts/files";
import { channelAccounts as accounts, messageAttachments as attachments, messages, type AttachmentState } from "@folio/database/schema/communication";
import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { AuditActor } from "../audit/public.js";
import { FileIntake, FileParents, Files, statusOf, type FileStatusView, type StoredFile } from "../files/public.js";
import { AccessTokens, GrantRefused, ProviderThrottled, connectionStates } from "../integrations/public.js";
import { Database, Entitlements, JobQueues, Jobs, Participants, apiError, failureCode, log, notFound, type Transaction } from "../platform/public.js";
import { can, isAdministrator, type ActorContext } from "../tenancy/public.js";
import { AttachmentTooLarge, MailboxAdapters, type MailFile } from "./adapters.js";
import { ConversationAudience } from "./audience.js";
import { visibleConversation } from "./scope.js";
import type { EmailAttachment } from "./types.js";

const FETCH = "communication.attachment";
const SWEEP = 200;
const ATTEMPTS = 5;
/** Files added to an email that was never sent are kept this long. */
const DRAFT_HOURS = 24;

type Row = typeof attachments.$inferSelect;
interface Ref {
  workspaceId: string;
  id: string;
}
const only = ({ workspaceId, id }: Ref) => and(eq(attachments.workspaceId, workspaceId), eq(attachments.id, id));
const after = (minutes: number) => sql`statement_timestamp() + make_interval(mins => ${minutes})`;
const codeOf = (error: unknown) => (error instanceof HttpException ? (error.getResponse() as { error?: { code?: string } }).error?.code : undefined);
const parentOf = (id: string) => ({ type: "MESSAGE" as const, id });
const memberOf = (actor: ActorContext) => ({ type: "MEMBER" as const, workspaceId: actor.workspaceId, membershipId: actor.membershipId });
const sizeText = (bytes: number) => `${Math.floor(bytes / 1024 / 1024)} MB`;

/** How Files ended an attempt to keep a file; anything else may pass, so it is tried again. */
const refusals: Record<string, AttachmentState> = {
  FILE_TYPE_NOT_ALLOWED: "REFUSED",
  INVALID_INPUT: "REFUSED",
  PAYLOAD_TOO_LARGE: "TOO_LARGE",
  QUOTA_EXCEEDED: "NO_ROOM",
  PLAN_LIMIT: "NO_ROOM",
};

/**
 * Files of emails (BR-COM-015). A received email is stored with placeholders; a job then fetches each file from the
 * mailbox and gives it to Files, which checks and scans it. A member adds files while writing: each is a draft of theirs
 * until the email is sent. A file chosen from a record is copied, so an email keeps what was sent with it.
 */
@Injectable()
export class Attachments implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(AccessTokens) private readonly tokens: AccessTokens,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(FileIntake) private readonly intake: FileIntake,
    @Inject(Files) private readonly files: Files,
    @Inject(ConversationAudience) private readonly audience: ConversationAudience,
  ) {}

  onModuleInit() {
    this.participants.register(FileParents, { name: "communication.message", impl: { type: "MESSAGE", access: (tx, actor, id) => this.access(tx, actor, id) } });
    this.jobs.handle({ name: FETCH, run: (data) => this.fetch(data as Ref) });
    this.jobs.every({ name: "communication.attachment-sweep", everySeconds: 60, run: () => this.sweep() });
  }

  /** Whether files can be added to emails on this server. */
  get offered() {
    return this.intake.offered;
  }

  /** Bytes one file may have. */
  get fileBytes() {
    return this.intake.limits.fileBytes;
  }

  /**
   * What Files asks about an email's file: whoever sees the conversation reads it, and a draft is its author's alone.
   * A sent or received email does not change, so its files count as archived; an Owner or Admin may still remove them.
   */
  private async access(tx: Transaction, actor: ActorContext, id: string) {
    const [row] = await tx.select().from(attachments).where(only({ workspaceId: actor.workspaceId, id }));
    if (!row) throw notFound();
    await this.assertSeen(tx, actor, row);
    return row.messageId ? { editable: isAdministrator(actor), archived: true } : { editable: true, archived: false };
  }

  /** The conversation of a sent or received file, null for the actor's own draft. Throws 404 for anything else. */
  private async assertSeen(tx: Transaction, actor: ActorContext, row: Row): Promise<{ id: string } | null> {
    if (!row.messageId) {
      if (row.createdByMembershipId !== actor.membershipId) throw notFound();
      return null;
    }
    if (!can(actor, "conversations.read")) throw notFound();
    const [message] = await tx.select({ conversationId: messages.conversationId }).from(messages).where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, row.messageId)));
    if (!message) throw notFound();
    await visibleConversation(tx, actor, message.conversationId);
    return { id: message.conversationId };
  }

  /** The files of these messages as the reader may use them. The caller has checked that the reader sees the messages. */
  async ofMessages(tx: Transaction, actor: ActorContext, messageIds: readonly string[]): Promise<Map<string, EmailAttachment[]>> {
    const found = new Map<string, EmailAttachment[]>();
    if (messageIds.length === 0) return found;
    const rows = await tx
      .select()
      .from(attachments)
      .where(and(eq(attachments.workspaceId, actor.workspaceId), inArray(attachments.messageId, [...messageIds])))
      .orderBy(asc(attachments.position), asc(attachments.id));
    const views = await this.views(tx, actor, rows);
    rows.forEach((row, index) => {
      const view = views[index];
      if (row.messageId && view) found.set(row.messageId, [...(found.get(row.messageId) ?? []), view]);
    });
    return found;
  }

  private async views(tx: Transaction, actor: ActorContext, rows: readonly Row[]): Promise<EmailAttachment[]> {
    const known = await statusOf(tx, actor.workspaceId, rows.flatMap((row) => row.fileId ?? []));
    return rows.map((row) => {
      const file = row.fileId ? known.get(row.fileId) : undefined;
      const status = this.status(row, file);
      const again = status === "FAILED" || status === "NO_ROOM";
      return {
        id: row.id,
        name: row.name,
        size: file?.size ?? row.size,
        status,
        fileId: status === "READY" ? row.fileId : null,
        canRetry: again && row.externalId !== null && this.offered && can(actor, "conversations.reply"),
        // Nothing is left to delete of a blocked file: its content went when the malware was found.
        canDelete: row.messageId ? file !== undefined && file.status !== "INFECTED" && isAdministrator(actor) : true,
      };
    });
  }

  private status(row: Row, file: FileStatusView | undefined): EmailAttachment["status"] {
    if (row.state === "WAITING") return this.offered ? "WAITING" : "UNAVAILABLE";
    if (row.state !== "STORED") return row.state;
    if (!file) return "DELETED";
    return ({ PENDING: "CHECKING", CLEAN: "READY", INFECTED: "BLOCKED", FAILED: "FAILED" } as const)[file.status];
  }

  private async view(tx: Transaction, actor: ActorContext, row: Row): Promise<EmailAttachment> {
    const [view] = await this.views(tx, actor, [row]);
    if (!view) throw new Error("One row has one view.");
    return view;
  }

  // Files a member adds while writing.

  /** `uploadEmailAttachment`: keeps the file `receive` reads from the request, as a draft of the member. */
  async upload(
    actor: ActorContext,
    expectedBytes: number | undefined,
    receive: (store: (name: string, body: Readable) => Promise<StoredFile>, discard: (stored: StoredFile) => Promise<void>) => Promise<StoredFile>,
  ): Promise<EmailAttachment> {
    const id = randomUUID();
    const stored = await receive((name, body) => this.keep(actor, id, name, body, expectedBytes), (file) => this.intake.discard(file));
    return this.draft(actor, id, stored);
  }

  /** `copyFileToAttachment`: a copy of a clean file the member can see, checked and scanned like an upload. */
  async copy(actor: ActorContext, fileId: string): Promise<EmailAttachment> {
    const file = await this.files.download(actor, fileId);
    const id = randomUUID();
    try {
      return await this.draft(actor, id, await this.keep(actor, id, file.name, file.body, file.size));
    } finally {
      file.body.destroy();
    }
  }

  private keep(actor: ActorContext, id: string, name: string, body: Readable, expectedBytes: number | undefined) {
    return this.intake.store({ workspaceId: actor.workspaceId, parent: parentOf(id), name, origin: "UPLOADED", membershipId: actor.membershipId, expectedBytes }, body);
  }

  private async draft(actor: ActorContext, id: string, stored: StoredFile): Promise<EmailAttachment> {
    try {
      return await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
        const file = await this.intake.register(tx, stored, memberOf(actor));
        const [row] = await tx
          .insert(attachments)
          .values({ id, workspaceId: actor.workspaceId, fileId: file.id, name: file.name, size: file.byteSize, state: "STORED", createdByMembershipId: actor.membershipId })
          .returning();
        if (!row) throw new Error("An attachment insert returns its row.");
        return this.view(tx, actor, row);
      });
    } catch (error) {
      await this.intake.discard(stored);
      throw error;
    }
  }

  /** `getEmailAttachment`: one file, to follow its check. */
  async get(actor: ActorContext, id: string): Promise<EmailAttachment> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const row = await this.row(tx, { workspaceId: actor.workspaceId, id });
      await this.assertSeen(tx, actor, row);
      return this.view(tx, actor, row);
    });
  }

  /** `deleteEmailAttachment`: a draft goes for good; of a sent or received email only the content goes and the name stays. */
  async delete(actor: ActorContext, id: string): Promise<void> {
    const { workspaceId } = actor;
    await this.database.run({ workspaceId }, async (tx) => {
      const row = await this.row(tx, { workspaceId, id }, true);
      const conversation = await this.assertSeen(tx, actor, row);
      if (conversation && !isAdministrator(actor)) throw apiError(403, "FORBIDDEN", "Only an owner or an admin can delete a file of an email.");
      if (row.fileId) await this.intake.release(tx, workspaceId, [row.fileId], memberOf(actor));
      if (!conversation) await tx.delete(attachments).where(only(row));
      else {
        await tx.update(attachments).set({ fileId: null }).where(only(row));
        await this.audience.announce(tx, workspaceId, [conversation.id]);
      }
    });
  }

  /**
   * Gives the member's drafts to the email being sent, in the order asked. Throws 400 when one is not theirs, is already
   * sent, or they are more than the mailbox sends, and 409 `ATTACHMENT_NOT_READY` until each is checked and clean.
   */
  async attach(tx: Transaction, actor: ActorContext, messageId: string, ids: readonly string[], maxBytes: number): Promise<void> {
    if (ids.length === 0) return;
    const wrong = (message: string) => apiError(400, "INVALID_INPUT", "Check the attached files and try again.", { attachmentIds: message });
    const wanted = ids.map((id) => id.toLowerCase());
    const rows = await tx
      .select()
      .from(attachments)
      .where(and(eq(attachments.workspaceId, actor.workspaceId), inArray(attachments.id, wanted), isNull(attachments.messageId), eq(attachments.createdByMembershipId, actor.membershipId)))
      .orderBy(asc(attachments.id))
      .for("update");
    if (rows.length !== wanted.length) throw wrong("A file is no longer available. Remove it and attach it again.");
    const known = await statusOf(tx, actor.workspaceId, rows.flatMap((row) => row.fileId ?? []));
    let bytes = 0;
    for (const row of rows) {
      const file = row.fileId ? known.get(row.fileId) : undefined;
      if (file?.status !== "CLEAN") throw apiError(409, "ATTACHMENT_NOT_READY", "Wait until every file is checked, and remove those that were blocked.");
      bytes += file.size;
    }
    if (bytes > maxBytes) throw wrong(maxBytes > 0 ? `This mailbox can send up to ${sizeText(maxBytes)} of files in one email.` : "This mailbox can't send files.");
    for (const [position, id] of wanted.entries()) await tx.update(attachments).set({ messageId, position }).where(only({ workspaceId: actor.workspaceId, id }));
  }

  /** The files to send with an email, read whole. Null when one is gone or no longer clean: the email must not go without it. */
  async toSend(workspaceId: string, messageId: string): Promise<MailFile[] | null> {
    const rows = await this.database.run({ workspaceId }, (tx) =>
      tx
        .select({ name: attachments.name, fileId: attachments.fileId })
        .from(attachments)
        .where(and(eq(attachments.workspaceId, workspaceId), eq(attachments.messageId, messageId)))
        .orderBy(asc(attachments.position), asc(attachments.id)),
    );
    const found: MailFile[] = [];
    for (const row of rows) {
      const file = row.fileId ? await this.intake.open(workspaceId, row.fileId) : null;
      if (!file) return null;
      const chunks: Buffer[] = [];
      for await (const chunk of file.body as AsyncIterable<Buffer>) chunks.push(chunk);
      found.push({ name: row.name, type: file.type, content: Buffer.concat(chunks) });
    }
    return found;
  }

  // Files of received email.

  /** Asks for the files of a stored message once the unit of work commits. */
  request(workspaceId: string, ids: readonly string[]) {
    if (ids.length > 0 && this.offered) this.database.afterCommit(() => this.queue(ids.map((id) => ({ workspaceId, id }))));
  }

  /** Gives up the files of messages that are about to be deleted. */
  async releaseOf(tx: Transaction, workspaceId: string, messageIds: readonly string[]) {
    if (messageIds.length === 0) return;
    const rows = await tx.select({ fileId: attachments.fileId }).from(attachments).where(and(eq(attachments.workspaceId, workspaceId), inArray(attachments.messageId, [...messageIds])));
    await this.intake.release(tx, workspaceId, rows.flatMap((row) => row.fileId ?? []));
  }

  /** `retryEmailAttachment`: fetches a received file again after that failed, the workspace was full, or its scan failed. */
  async retry(actor: ActorContext, id: string): Promise<EmailAttachment> {
    const { workspaceId } = actor;
    return this.database.run({ workspaceId }, async (tx) => {
      const row = await this.row(tx, { workspaceId, id }, true);
      const conversation = await this.assertSeen(tx, actor, row);
      const view = await this.view(tx, actor, row);
      if (!conversation || !view.canRetry) throw apiError(409, "ATTACHMENT_NOT_FAILED", "This file can't be fetched again. Its latest state is shown.");
      if (row.fileId) await this.intake.release(tx, workspaceId, [row.fileId]);
      const [waiting] = await tx.update(attachments).set({ state: "WAITING", fileId: null, attempts: 0, nextAttemptAt: after(1) }).where(only(row)).returning();
      if (!waiting) throw notFound();
      this.request(workspaceId, [id]);
      await this.audience.announce(tx, workspaceId, [conversation.id]);
      return this.view(tx, actor, waiting);
    });
  }

  /** Every minute: files whose job was lost or whose next attempt is due, and files of emails that were never sent. */
  async sweep(): Promise<void> {
    if (!this.offered) return;
    const context = { systemJob: "mail-attachments" as const };
    const columns = { workspaceId: attachments.workspaceId, id: attachments.id };
    const due = await this.database.run(context, (tx) =>
      tx
        .select(columns)
        .from(attachments)
        .where(and(eq(attachments.state, "WAITING"), lt(attachments.nextAttemptAt, sql`statement_timestamp()`)))
        .orderBy(asc(attachments.nextAttemptAt))
        .limit(SWEEP),
    );
    await this.queue(due);
    const unsent = await this.database.run(context, (tx) =>
      tx
        .select(columns)
        .from(attachments)
        .where(and(isNull(attachments.messageId), sql`${attachments.createdAt} < statement_timestamp() - make_interval(hours => ${DRAFT_HOURS})`))
        .orderBy(asc(attachments.createdAt))
        .limit(SWEEP),
    );
    for (const ref of unsent) {
      await this.database.run({ workspaceId: ref.workspaceId }, async (tx) => {
        const [gone] = await tx.delete(attachments).where(and(only(ref), isNull(attachments.messageId))).returning({ fileId: attachments.fileId });
        if (gone?.fileId) await this.intake.release(tx, ref.workspaceId, [gone.fileId]);
      });
    }
  }

  /** Fetches one received file and gives it to Files. Every end is on the row: ready to scan, refused, or when to try again. */
  async fetch({ workspaceId, id }: Ref): Promise<void> {
    if (!this.offered) return;
    const ref = { workspaceId, id };
    const loaded = await this.load(ref);
    if (!loaded) return;
    const { row, account, messageId, provider } = loaded;
    if (account.status === "DISCONNECTED") return this.settle(ref, { state: "FAILED" });
    // Reading waits, without counting an attempt, while the mailbox is paused or needs its member, or the workspace is locked.
    if (!provider || account.status !== "ACTIVE" || (await this.entitlements.isHeld(workspaceId, undefined, "conversations"))) return this.later(ref, 15);
    // What Files would refuse by name or size is not downloaded at all.
    if (!fileExtension(row.name)) return this.settle(ref, { state: "REFUSED" });
    if (row.size > this.intake.limits.fileBytes) return this.settle(ref, { state: "TOO_LARGE" });
    const inbound = this.participants.find(MailboxAdapters, provider)?.inbound;
    if (!inbound?.attachment) return this.settle(ref, { state: "FAILED" });
    let stored: StoredFile;
    try {
      const content = await inbound.attachment(await this.tokens.access(workspaceId, account.connectionId), { address: account.address }, messageId, row.externalId ?? "");
      if (!content) return await this.settle(ref, { state: "FAILED" });
      stored = await this.intake.store({ workspaceId, parent: parentOf(row.id), name: row.name, origin: "RECEIVED", expectedBytes: content.length }, Readable.from([content]));
    } catch (error) {
      return this.ended(ref, row, account.connectionId, error);
    }
    try {
      await this.settle(ref, stored);
    } catch (error) {
      await this.intake.discard(stored);
      await this.ended(ref, row, account.connectionId, error);
    }
  }

  private load(ref: Ref) {
    return this.database.run({ workspaceId: ref.workspaceId }, async (tx) => {
      const [found] = await tx
        .select({
          row: attachments,
          messageId: messages.externalMessageId,
          account: { connectionId: accounts.connectionId, address: accounts.address, status: accounts.status },
        })
        .from(attachments)
        .innerJoin(messages, and(eq(messages.workspaceId, attachments.workspaceId), eq(messages.id, attachments.messageId)))
        .innerJoin(accounts, and(eq(accounts.workspaceId, messages.workspaceId), eq(accounts.id, messages.channelAccountId)))
        .where(and(only(ref), eq(attachments.state, "WAITING")));
      if (!found?.messageId) return null;
      const connection = (await connectionStates(tx, ref.workspaceId, [found.account.connectionId])).get(found.account.connectionId);
      const usable = connection?.status === "ACTIVE" || connection?.status === "ERROR";
      return { row: found.row, messageId: found.messageId, account: found.account, provider: usable ? connection.provider : null };
    });
  }

  /** What a failed attempt means for the file. */
  private async ended(ref: Ref, row: Row, connectionId: string, error: unknown): Promise<void> {
    const code = codeOf(error);
    const refused = error instanceof AttachmentTooLarge ? "TOO_LARGE" : code ? refusals[code] : undefined;
    if (refused) return this.settle(ref, { state: refused });
    if (error instanceof GrantRefused) await this.tokens.refused(ref.workspaceId, connectionId);
    if (error instanceof GrantRefused || error instanceof ProviderThrottled || code === "CONNECTION_INACTIVE" || code === "PROVIDER_DISABLED" || code === "FILES_UNAVAILABLE") return this.later(ref, 5);
    log.warn("A file of an email could not be fetched.", { workspaceId: ref.workspaceId, errorCode: failureCode(error) });
    if (row.attempts + 1 >= ATTEMPTS) return this.settle(ref, { state: "FAILED" });
    // 5, 10, 20 and 40 minutes.
    await this.database.run({ workspaceId: ref.workspaceId }, (tx) =>
      tx.update(attachments).set({ attempts: row.attempts + 1, nextAttemptAt: after(5 * 2 ** row.attempts) }).where(and(only(ref), eq(attachments.state, "WAITING"))),
    );
  }

  private async later(ref: Ref, minutes: number) {
    await this.database.run({ workspaceId: ref.workspaceId }, (tx) => tx.update(attachments).set({ nextAttemptAt: after(minutes) }).where(and(only(ref), eq(attachments.state, "WAITING"))));
  }

  /** Ends the wait with a stored file or a reason. A row that another run ended, or that went away, takes neither. */
  private async settle(ref: Ref, result: StoredFile | { state: AttachmentState }): Promise<void> {
    const { workspaceId } = ref;
    const taken = await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ id: attachments.id, conversationId: messages.conversationId })
        .from(attachments)
        .innerJoin(messages, and(eq(messages.workspaceId, attachments.workspaceId), eq(messages.id, attachments.messageId)))
        .where(and(only(ref), eq(attachments.state, "WAITING")))
        .for("update", { of: attachments });
      if (!row) return false;
      const file = "state" in result ? null : await this.intake.register(tx, result, { type: "SYSTEM", workspaceId } satisfies AuditActor);
      await tx
        .update(attachments)
        .set({ state: "state" in result ? result.state : "STORED", nextAttemptAt: null, ...(file ? { fileId: file.id, size: file.byteSize } : {}) })
        .where(only(ref));
      await this.audience.announce(tx, workspaceId, [row.conversationId]);
      return true;
    });
    if (!taken && !("state" in result)) await this.intake.discard(result);
  }

  private async queue(refs: readonly Ref[]) {
    for (const { workspaceId, id } of refs) {
      try {
        await this.queues.restore({ name: FETCH, jobId: `mail-attachment-${id}`, runAt: new Date(), data: { workspaceId, id } });
      } catch (error) {
        log.error("A file of an email could not be queued.", { errorCode: failureCode(error) });
      }
    }
  }

  private async row(tx: Transaction, ref: Ref, lock = false): Promise<Row> {
    const query = tx.select().from(attachments).where(only(ref));
    const [row] = await (lock ? query.for("update") : query);
    if (!row) throw notFound();
    return row;
  }
}
