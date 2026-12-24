import type {
  AddConversationNoteInput,
  AssignConversationInput,
  CountConversationsQuery,
  ListConversationsQuery,
  SetConversationStatusInput,
} from "@folio/contracts/communication";
import type { CreateLeadInput } from "@folio/contracts/leads";
import {
  channelAccounts as accounts,
  conversationLinks as links,
  conversationParticipants as participants,
  conversations,
  inboxes,
  messages,
} from "@folio/database/schema/communication";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, exists, getTableColumns, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { contactIdsOfDeal } from "../sales/public.js";
import { assertVisible as assertCustomersVisible, companyIdsByDomain, summaries as customerSummaries } from "../customers/public.js";
import { Leads, assertVisible as assertLeadsVisible, summaries as leadSummaries } from "../leads/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, isAdministrator, type ActorContext } from "../tenancy/public.js";
import { assignableMembers, assignmentHistory, recordAssignment } from "./assignment.js";
import { Attachments } from "./attachments.js";
import { ConversationAudience } from "./audience.js";
import { REMOTE_IMAGE, emailDocument } from "./html.js";
import { before, decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { peopleSeenBy } from "./matching.js";
import { type ScopedConversation, conversationScope, visibleConversation, worksOn } from "./scope.js";
import type {
  ConversationCounts,
  ConversationDetail,
  ConversationLinkView,
  ConversationListItem,
  ConversationMessage,
  ConversationMessagePage,
  EmailAttachment,
} from "./types.js";

const PAGE = 25;
const MESSAGES = 50;
const HISTORY = 20;
const PREVIEW = 200;
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This conversation changed since you loaded it. Reload and try again.");
const member = (actor: ActorContext) => ({ type: "MEMBER" as const, workspaceId: actor.workspaceId, membershipId: actor.membershipId });
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
const iso = (value: Date) => value.toISOString();
const preview = (text: string) => Array.from(text.replace(/\s+/g, " ").trim()).slice(0, PREVIEW).join("");

type Names = Map<string, { name: string }>;
const named = (names: Names, id: string | null) => (id ? { membershipId: id, name: names.get(id)?.name ?? "Unknown member" } : null);

type ConversationRow = {
  id: string;
  subject: string;
  status: "OPEN" | "PENDING" | "CLOSED";
  matched: boolean;
  lastMessageAt: Date;
  inboxId: string | null;
  channelAccountId: string;
  assigneeMembershipId: string | null;
  version: number;
};
const rowColumns = {
  id: conversations.id,
  subject: conversations.subject,
  status: conversations.status,
  matched: conversations.matched,
  lastMessageAt: conversations.lastMessageAt,
  inboxId: conversations.inboxId,
  channelAccountId: conversations.channelAccountId,
  assigneeMembershipId: conversations.assigneeMembershipId,
  version: conversations.version,
};

const { bodyHtml, search: words, ...plainColumns } = getTableColumns(messages);
/** A message without its HTML, which can be large: a thread only needs to know that there is some. */
export const messageColumns = {
  ...plainColumns,
  hasHtml: sql<boolean>`${bodyHtml} is not null`,
  remoteImages: sql<boolean>`coalesce(position(${REMOTE_IMAGE} in ${bodyHtml}) > 0, false)`,
};
type MessageRow = Omit<typeof messages.$inferSelect, "bodyHtml" | "search"> & { hasHtml: boolean; remoteImages: boolean };
/** A failed send can be tried again by its author or an Owner or Admin; one that bounced reached the provider already. */
export const mayRetry = (actor: ActorContext, row: Pick<MessageRow, "status" | "failureCode" | "authorMembershipId">) =>
  row.status === "FAILED" && row.failureCode !== "BOUNCED" && (row.authorMembershipId === actor.membershipId || isAdministrator(actor));

export const messageView = (actor: ActorContext, row: MessageRow, names: Names, files: ReadonlyMap<string, EmailAttachment[]> = new Map()): ConversationMessage => ({
  id: row.id,
  direction: row.direction,
  visibility: row.visibility,
  from: row.fromAddress ? { address: row.fromAddress, name: row.fromName } : null,
  author: named(names, row.authorMembershipId),
  to: row.toAddresses,
  cc: row.ccAddresses,
  subject: row.subject,
  text: row.bodyText,
  truncated: row.truncated,
  hasHtml: row.hasHtml,
  remoteImages: row.remoteImages,
  sentAt: iso(row.sentAt),
  status: row.status,
  failureCode: row.failureCode,
  canRetry: mayRetry(actor, row),
  attachments: files.get(row.id) ?? [],
});

/** A list or detail read before member names are filled in, which happens outside the unit of work. */
interface Loaded<T> {
  value: T;
  memberIds: string[];
}

/**
 * Conversations as members work them (BR-COM-006, 007, 009, 011): the inbox list and counts, one conversation with its
 * messages and notes, assignment, status, internal notes and a lead from a conversation. Every read and command applies
 * the conversation scope; a conversation outside it is 404.
 */
@Injectable()
export class Conversations {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(ConversationAudience) private readonly audience: ConversationAudience,
    @Inject(Leads) private readonly leads: Leads,
    @Inject(Attachments) private readonly attachments: Attachments,
  ) {}

  /** `listConversations`: newest activity first, keyset pages bound to the filter. */
  async list(actor: ActorContext, query: ListConversationsQuery) {
    const { cursor, limit, ...filter } = query;
    const key = JSON.stringify(filter);
    const position = cursor ? decodeCursor(cursor, actor.workspaceId, key) : null;
    const size = limit ?? PAGE;
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const about = query.recordType && query.recordId ? await this.aboutRecord(tx, actor, query.recordType, query.recordId) : undefined;
      const rows = await tx
        .select({ ...rowColumns, position: microseconds(conversations.lastMessageAt) })
        .from(conversations)
        .where(
          and(
            eq(conversations.workspaceId, actor.workspaceId),
            await conversationScope(tx, actor),
            ...this.filters(tx, actor, query),
            about,
            position ? before(conversations.lastMessageAt, conversations.id, position) : undefined,
          ),
        )
        .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
        .limit(size + 1);
      const shown = rows.slice(0, size);
      const last = shown.at(-1);
      const items = await this.items(tx, actor, shown);
      return { ...items, nextCursor: rows.length > size && last ? encodeCursor(actor.workspaceId, key, { at: last.position, id: last.id }) : null };
    });
    const names = await this.members.describeMembers(actor, loaded.memberIds);
    return { data: loaded.value.map((item) => ({ ...item, assignee: item.assignee ? named(names, item.assignee.membershipId) : null })), nextCursor: loaded.nextCursor };
  }

  /** `countConversations`: open and pending conversations per view, inside the scope. */
  async counts(actor: ActorContext, query: CountConversationsQuery): Promise<{ data: ConversationCounts }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await tx
        .select({
          mine: sql<number>`count(*) filter (where ${conversations.assigneeMembershipId} = ${actor.membershipId})::int`,
          unassigned: sql<number>`count(*) filter (where ${conversations.assigneeMembershipId} is null)::int`,
          unmatched: sql<number>`count(*) filter (where not ${conversations.matched})::int`,
          open: sql<number>`count(*)::int`,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.workspaceId, actor.workspaceId),
            await conversationScope(tx, actor),
            ne(conversations.status, "CLOSED"),
            query.inboxId ? eq(conversations.inboxId, query.inboxId) : undefined,
            query.accountId ? eq(conversations.channelAccountId, query.accountId) : undefined,
          ),
        );
      return { data: row ?? { mine: 0, unassigned: 0, unmatched: 0, open: 0 } };
    });
  }

  /** `getConversation`. */
  async get(actor: ActorContext, conversationId: string) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => this.detail(tx, actor, await visibleConversation(tx, actor, conversationId)));
    return { data: await this.finish(actor, loaded) };
  }

  /** `listConversationMessages`: the messages and notes before a cursor from the detail or an earlier page. */
  async messagesBefore(actor: ActorContext, conversationId: string, cursor: string): Promise<ConversationMessagePage> {
    const position = decodeCursor(cursor, actor.workspaceId, `messages:${conversationId}`, "before");
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await visibleConversation(tx, actor, conversationId);
      return this.messagePage(tx, actor, conversationId, position);
    });
    const names = await this.members.describeMembers(actor, loaded.memberIds);
    return { data: loaded.rows.map((row) => messageView(actor, row, names, loaded.files)), before: loaded.before };
  }

  /** `getMessageBody` (BR-COM-012): an email's cleaned HTML as a document for a sandboxed frame. 404 when it has none. */
  async body(actor: ActorContext, messageId: string, images: boolean) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ conversationId: messages.conversationId, html: messages.bodyHtml })
        .from(messages)
        .where(and(eq(messages.workspaceId, actor.workspaceId), eq(messages.id, messageId)));
      if (!row) throw notFound();
      await visibleConversation(tx, actor, row.conversationId);
      if (!row.html) throw notFound();
      return emailDocument(row.html, images);
    });
  }

  /** `assignConversation` (BR-COM-007). */
  async assign(actor: ActorContext, conversationId: string, input: AssignConversationInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await this.workable(tx, actor, conversationId, input.expectedVersion);
      const to = input.assigneeMembershipId?.toLowerCase() ?? null;
      if (to && !(await assignableMembers(tx, actor.workspaceId, conversation)).includes(to)) {
        const message = "Choose an active member of this conversation's inbox.";
        throw apiError(400, "ASSIGNEE_NOT_ALLOWED", message, { assigneeMembershipId: message });
      }
      if (to !== conversation.assigneeMembershipId) {
        await recordAssignment(tx, actor.workspaceId, { conversationId, from: conversation.assigneeMembershipId, to, actorMembershipId: actor.membershipId });
        await append(tx, member(actor), {
          action: "conversation.assigned",
          entityType: "conversation",
          entityId: conversationId,
          changes: { from: conversation.assigneeMembershipId, to },
        });
        await this.audience.announce(tx, actor.workspaceId, [conversationId]);
      }
      return this.detail(tx, actor, await visibleConversation(tx, actor, conversationId));
    });
    return { data: await this.finish(actor, loaded) };
  }

  /** `setConversationStatus` (BR-COM-007). */
  async setStatus(actor: ActorContext, conversationId: string, input: SetConversationStatusInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await this.workable(tx, actor, conversationId, input.expectedVersion);
      if (input.status !== conversation.status) {
        await tx
          .update(conversations)
          .set({ status: input.status, version: sql`${conversations.version} + 1`, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId)));
        await append(tx, member(actor), {
          action: "conversation.status-changed",
          entityType: "conversation",
          entityId: conversationId,
          changes: { from: conversation.status, to: input.status },
        });
        await this.audience.announce(tx, actor.workspaceId, [conversationId]);
      }
      return this.detail(tx, actor, await visibleConversation(tx, actor, conversationId));
    });
    return { data: await this.finish(actor, loaded) };
  }

  /**
   * `addConversationNote` (BR-COM-009): an internal message by the member, visible to everyone who sees the
   * conversation. A note is a separate command with no send path: it is stored without a sending state.
   */
  async addNote(actor: ActorContext, conversationId: string, input: AddConversationNoteInput) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId, true);
      const [note] = await tx
        .insert(messages)
        .values({
          workspaceId: actor.workspaceId,
          conversationId,
          channelAccountId: conversation.channelAccountId,
          direction: "OUTBOUND",
          visibility: "INTERNAL",
          sentAt: sql`statement_timestamp()`,
          bodyText: input.body,
          authorMembershipId: actor.membershipId,
        })
        .returning(messageColumns);
      if (!note) throw new Error("A note insert returns its row.");
      await this.audience.announce(tx, actor.workspaceId, [conversationId]);
      return note;
    });
    const names = await this.members.describeMembers(actor, [actor.membershipId]);
    return { data: messageView(actor, row, names) };
  }

  /**
   * `createLeadFromConversation` (BR-COM-011): the lead is created by Leads' own command, under every Leads rule and
   * audit, as the member; the conversation is then linked to it and leaves the unmatched list. Both commit together.
   */
  async createLead(actor: ActorContext, conversationId: string, input: CreateLeadInput): Promise<{ data: { leadId: string; link: ConversationLinkView } }> {
    if (!can(actor, "leads.create")) throw apiError(403, "FORBIDDEN", "You don't have permission to create leads.");
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const conversation = await visibleConversation(tx, actor, conversationId, true);
      const lead = await this.leads.createIn(tx, actor, input);
      const [link] = await tx
        .insert(links)
        .values({ workspaceId: actor.workspaceId, conversationId, origin: "MANUAL", createdByMembershipId: actor.membershipId, leadId: lead.id })
        .returning();
      if (!link) throw new Error("A link insert returns its row.");
      if (!conversation.matched) {
        await tx
          .update(conversations)
          .set({ matched: true, version: sql`${conversations.version} + 1`, updatedAt: sql`statement_timestamp()` })
          .where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversationId)));
      }
      await append(tx, member(actor), {
        action: "conversation.linked",
        entityType: "conversation",
        entityId: conversationId,
        changes: { recordType: "LEAD", recordId: lead.id },
      });
      await this.audience.announce(tx, actor.workspaceId, [conversationId]);
      return {
        data: { leadId: lead.id, link: { id: link.id, recordType: "LEAD", recordId: lead.id, origin: "MANUAL", createdAt: iso(link.createdAt) } },
      };
    });
  }

  /** The conversation, locked, when the actor works it (403 otherwise) at the version they saw (409 otherwise). */
  private async workable(tx: Transaction, actor: ActorContext, conversationId: string, expectedVersion: number) {
    const conversation = await visibleConversation(tx, actor, conversationId, true);
    if (!(await worksOn(tx, actor, conversation))) {
      throw apiError(403, "FORBIDDEN", "Only members of the conversation's inbox can assign it or change its status.");
    }
    if (conversation.version !== expectedVersion) throw versionConflict();
    return conversation;
  }

  private filters(tx: Transaction, actor: ActorContext, query: ListConversationsQuery): Array<SQL | undefined> {
    return [
      query.inboxId ? eq(conversations.inboxId, query.inboxId) : undefined,
      query.accountId ? eq(conversations.channelAccountId, query.accountId) : undefined,
      query.status ? inArray(conversations.status, query.status) : undefined,
      query.assignee === "me"
        ? eq(conversations.assigneeMembershipId, actor.membershipId)
        : query.assignee === "none"
          ? isNull(conversations.assigneeMembershipId)
          : query.assignee
            ? eq(conversations.assigneeMembershipId, query.assignee)
            : undefined,
      query.matched ? eq(conversations.matched, query.matched === "true") : undefined,
      query.q ? this.matching(tx, query.q) : undefined,
    ];
  }

  /** Conversations linked to a record the reader can see (404 otherwise). A deal stands for its contacts. */
  private async aboutRecord(tx: Transaction, actor: ActorContext, recordType: "CONTACT" | "LEAD" | "COMPANY" | "DEAL", recordId: string): Promise<SQL> {
    let about: SQL;
    if (recordType === "DEAL") {
      const contactIds = await contactIdsOfDeal(tx, actor, recordId);
      if (contactIds.length === 0) return sql`false`;
      about = inArray(links.contactId, contactIds);
    } else {
      await assertRecordVisible(tx, actor, recordType, recordId);
      about = eq(recordType === "CONTACT" ? links.contactId : recordType === "LEAD" ? links.leadId : links.companyId, recordId);
    }
    return exists(
      tx
        .select({ one: sql`1` })
        .from(links)
        .where(and(eq(links.workspaceId, conversations.workspaceId), eq(links.conversationId, conversations.id), about)),
    );
  }

  /** The text in the subject or in a participant's address or name, or its words in an email or note. */
  private matching(tx: Transaction, text: string) {
    const pattern = likePattern(text);
    return or(
      sql`${conversations.subject} ilike ${pattern} escape '\\'`,
      exists(
        tx
          .select({ one: sql`1` })
          .from(participants)
          .where(
            and(
              eq(participants.workspaceId, conversations.workspaceId),
              eq(participants.conversationId, conversations.id),
              sql`(${participants.address} ilike ${pattern} escape '\\' or ${participants.displayName} ilike ${pattern} escape '\\')`,
            ),
          ),
      ),
      exists(
        tx
          .select({ one: sql`1` })
          .from(messages)
          .where(and(eq(messages.workspaceId, conversations.workspaceId), eq(messages.conversationId, conversations.id), sql`${words} @@ websearch_to_tsquery('simple', ${text})`)),
      ),
    );
  }

  /** For the header's search: conversations the reader may see that match, newest activity first. */
  async search(actor: ActorContext, text: string, limit: number): Promise<Array<{ id: string; title: string; detail: string | null }>> {
    if (!can(actor, "conversations.read")) return [];
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await tx
        .select(rowColumns)
        .from(conversations)
        .where(and(eq(conversations.workspaceId, actor.workspaceId), await conversationScope(tx, actor), this.matching(tx, text)))
        .orderBy(desc(conversations.lastMessageAt), desc(conversations.id))
        .limit(limit);
      const { value } = await this.items(tx, actor, rows);
      return value.map((item) => ({ id: item.id, title: item.subject || "(no subject)", detail: item.correspondent?.name ?? item.correspondent?.address ?? null }));
    });
  }

  /** List items for a page of conversations, with member IDs to name afterwards. */
  private async items(tx: Transaction, actor: ActorContext, rows: ConversationRow[]): Promise<Loaded<ConversationListItem[]>> {
    if (rows.length === 0) return { value: [], memberIds: [] };
    const ids = rows.map((row) => row.id);
    const [accountRows, inboxRows, latest, recordLinks] = [
      await this.accountsOf(tx, actor.workspaceId, rows.map((row) => row.channelAccountId)),
      await this.inboxNames(tx, actor.workspaceId, rows.flatMap((row) => row.inboxId ?? [])),
      await tx
        .selectDistinctOn([messages.conversationId], {
          conversationId: messages.conversationId,
          direction: messages.direction,
          fromAddress: messages.fromAddress,
          fromName: messages.fromName,
          to: messages.toAddresses,
          text: messages.bodyText,
        })
        .from(messages)
        .where(and(eq(messages.workspaceId, actor.workspaceId), inArray(messages.conversationId, ids), eq(messages.visibility, "EXTERNAL")))
        .orderBy(messages.conversationId, desc(messages.sentAt), desc(messages.id)),
      await this.visibleLinks(tx, actor, ids),
    ];
    const latestOf = new Map(latest.map((row) => [row.conversationId, row]));
    const correspondentOf = (last: (typeof latest)[number] | undefined) =>
      !last ? null : last.direction === "INBOUND" && last.fromAddress ? { address: last.fromAddress, name: last.fromName } : last.to[0] ? { address: last.to[0], name: null } : null;
    // A message without a display name takes the one the conversation's participant was first seen with.
    const unnamed = rows.flatMap((row) => {
      const found = correspondentOf(latestOf.get(row.id));
      return found && !found.name ? [found.address] : [];
    });
    const knownNames = new Map(
      unnamed.length
        ? (
            await tx
              .select({ conversationId: participants.conversationId, address: participants.address, name: participants.displayName })
              .from(participants)
              .where(and(eq(participants.workspaceId, actor.workspaceId), inArray(participants.conversationId, ids), inArray(participants.address, [...new Set(unnamed)])))
          ).map((row) => [`${row.conversationId}:${row.address}`, row.name])
        : [],
    );
    const value = rows.map((row): ConversationListItem => {
      const last = latestOf.get(row.id);
      const account = accountRows.get(row.channelAccountId);
      const found = correspondentOf(last);
      const correspondent = found ? { address: found.address, name: found.name ?? knownNames.get(`${row.id}:${found.address}`) ?? null } : null;
      return {
        id: row.id,
        subject: row.subject,
        status: row.status,
        matched: row.matched,
        lastMessageAt: iso(row.lastMessageAt),
        preview: last ? preview(last.text) : "",
        correspondent,
        inbox: row.inboxId ? { id: row.inboxId, name: inboxRows.get(row.inboxId) ?? "" } : null,
        account: { id: row.channelAccountId, address: account?.address ?? "", kind: account?.kind ?? "SHARED" },
        assignee: row.assigneeMembershipId ? { membershipId: row.assigneeMembershipId, name: "" } : null,
        links: (recordLinks.get(row.id) ?? []).flatMap((link) => (link.name === null ? [] : [{ recordType: link.recordType, recordId: link.recordId, name: link.name }])),
      };
    });
    return { value, memberIds: rows.flatMap((row) => row.assigneeMembershipId ?? []) };
  }

  /** One conversation as the thread shows it, before member names are filled in. */
  private async detail(tx: Transaction, actor: ActorContext, conversation: ScopedConversation): Promise<DetailLoaded> {
    const [row] = await tx.select(rowColumns).from(conversations).where(and(eq(conversations.workspaceId, actor.workspaceId), eq(conversations.id, conversation.id)));
    if (!row) throw new Error("A visible conversation exists.");
    const canWork = await worksOn(tx, actor, conversation);
    const people = await tx
      .select({ address: participants.address, name: participants.displayName, role: participants.role })
      .from(participants)
      .where(and(eq(participants.workspaceId, actor.workspaceId), eq(participants.conversationId, conversation.id)))
      .orderBy(sql`case ${participants.role} when 'FROM' then 0 when 'TO' then 1 else 2 end`, asc(participants.address));
    const linked = (await this.visibleLinks(tx, actor, [conversation.id])).get(conversation.id) ?? [];
    const addresses = people.map((person) => person.address);
    const suggestedCompanies = await suggestions(tx, actor, conversation, addresses);
    const suggestedPeople = await suggestPeople(tx, actor, conversation, addresses);
    const assignees = canWork ? await assignableMembers(tx, actor.workspaceId, conversation) : [];
    const history = await assignmentHistory(tx, actor.workspaceId, conversation.id, HISTORY);
    const page = await this.messagePage(tx, actor, conversation.id, null);
    const inboxName = row.inboxId ? ((await this.inboxNames(tx, actor.workspaceId, [row.inboxId])).get(row.inboxId) ?? "") : "";
    const memberIds = [
      ...(row.assigneeMembershipId ? [row.assigneeMembershipId] : []),
      ...assignees,
      ...history.flatMap((entry) => [entry.from, entry.to, entry.actorId].flatMap((id) => id ?? [])),
      ...page.memberIds,
    ];
    return {
      value: {
        id: row.id,
        subject: row.subject,
        status: row.status,
        matched: row.matched,
        lastMessageAt: iso(row.lastMessageAt),
        inbox: row.inboxId ? { id: row.inboxId, name: inboxName } : null,
        account: { id: row.channelAccountId, address: conversation.accountAddress, kind: conversation.kind },
        version: row.version,
        canWork,
        participants: people,
        links: linked.map(({ id, recordType, recordId, origin, name }) => ({ id, recordType, recordId, origin, name })),
        suggestedCompanies,
        suggestedPeople,
        messagesBefore: page.before,
        raw: { assignee: row.assigneeMembershipId, assignees, history, messages: page.rows, files: page.files },
      },
      memberIds,
    };
  }

  private async finish(actor: ActorContext, loaded: DetailLoaded): Promise<ConversationDetail> {
    const names = await this.members.describeMembers(actor, loaded.memberIds);
    const { raw, ...rest } = loaded.value;
    return {
      ...rest,
      assignee: named(names, raw.assignee),
      assignees: raw.assignees.flatMap((id) => named(names, id) ?? []),
      history: raw.history.map((entry) => ({ from: named(names, entry.from), to: named(names, entry.to), actor: named(names, entry.actorId), at: iso(entry.at) })),
      messages: raw.messages.map((message) => messageView(actor, message, names, raw.files)),
    };
  }

  /** Up to 50 messages and notes before `position` (the latest without one), returned oldest first. */
  private async messagePage(tx: Transaction, actor: ActorContext, conversationId: string, position: { at: string; id: string } | null) {
    const rows = await tx
      .select({ ...messageColumns, position: microseconds(messages.sentAt) })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, actor.workspaceId),
          eq(messages.conversationId, conversationId),
          position ? before(messages.sentAt, messages.id, position) : undefined,
        ),
      )
      .orderBy(desc(messages.sentAt), desc(messages.id))
      .limit(MESSAGES + 1);
    const shown = rows.slice(0, MESSAGES);
    const oldest = shown.at(-1);
    return {
      rows: shown.map(({ position: _position, ...row }) => row).reverse(),
      before: rows.length > MESSAGES && oldest ? encodeCursor(actor.workspaceId, `messages:${conversationId}`, { at: oldest.position, id: oldest.id }) : null,
      memberIds: shown.flatMap((row) => row.authorMembershipId ?? []),
      files: await this.attachments.ofMessages(tx, actor, shown.map((row) => row.id)),
    };
  }

  /** Each conversation's links, with the record's name, or null when the reader cannot see the record. */
  private async visibleLinks(tx: Transaction, actor: ActorContext, conversationIds: readonly string[]) {
    const rows = await tx
      .select()
      .from(links)
      .where(and(eq(links.workspaceId, actor.workspaceId), inArray(links.conversationId, [...conversationIds])))
      .orderBy(asc(links.createdAt), asc(links.id));
    const contactIds = rows.flatMap((row) => row.contactId ?? []);
    const companyIds = rows.flatMap((row) => row.companyId ?? []);
    const leadIds = rows.flatMap((row) => row.leadId ?? []);
    const customers = contactIds.length || companyIds.length ? await customerSummaries(tx, actor, { contactIds, companyIds }) : null;
    const people = leadIds.length ? await leadSummaries(tx, actor, leadIds) : null;
    const byConversation = new Map<string, Array<{ id: string; recordType: "CONTACT" | "LEAD" | "COMPANY"; recordId: string; origin: "AUTO" | "MANUAL"; name: string | null }>>();
    for (const row of rows) {
      const [recordType, recordId, summary] = row.contactId
        ? (["CONTACT", row.contactId, customers?.contacts.get(row.contactId)] as const)
        : row.leadId
          ? (["LEAD", row.leadId, people?.get(row.leadId)] as const)
          : (["COMPANY", row.companyId as string, customers?.companies.get(row.companyId as string)] as const);
      const entry = { id: row.id, recordType, recordId, origin: row.origin, name: summary && !summary.restricted ? summary.name : null };
      byConversation.set(row.conversationId, [...(byConversation.get(row.conversationId) ?? []), entry]);
    }
    return byConversation;
  }

  private async accountsOf(tx: Transaction, workspaceId: string, ids: readonly string[]) {
    const rows = await tx
      .select({ id: accounts.id, address: accounts.address, kind: accounts.kind })
      .from(accounts)
      .where(and(eq(accounts.workspaceId, workspaceId), inArray(accounts.id, [...new Set(ids)])));
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async inboxNames(tx: Transaction, workspaceId: string, ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await tx
      .select({ id: inboxes.id, name: inboxes.name })
      .from(inboxes)
      .where(and(eq(inboxes.workspaceId, workspaceId), inArray(inboxes.id, [...new Set(ids)])));
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}

type DetailLoaded = Loaded<Omit<ConversationDetail, "assignee" | "assignees" | "history" | "messages"> & { raw: RawDetail }>;

interface RawDetail {
  assignee: string | null;
  assignees: string[];
  history: Array<{ from: string | null; to: string | null; actorId: string | null; at: Date }>;
  messages: MessageRow[];
  files: Map<string, EmailAttachment[]>;
}

/**
 * Companies whose domain is exactly a participant's, other than the mailbox's own, among those the reader can see and
 * not yet linked (BR-COM-005). Only ever suggested: a member links one by hand.
 */
export async function suggestions(tx: Transaction, actor: ActorContext, conversation: ScopedConversation, addresses: readonly string[]) {
  const domains = addresses.flatMap((address) => (address === conversation.accountAddress ? [] : [address.slice(address.lastIndexOf("@") + 1)]));
  if (domains.length === 0) return [];
  const linked = await tx
    .select({ companyId: links.companyId })
    .from(links)
    .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversation.id)));
  const already = new Set(linked.flatMap((row) => row.companyId ?? []));
  const found = (await companyIdsByDomain(tx, actor.workspaceId, [...new Set(domains)].slice(0, 500))).filter((row) => !already.has(row.id));
  if (found.length === 0) return [];
  const visible = await customerSummaries(tx, actor, { companyIds: found.map((row) => row.id) });
  return found.flatMap((row) => {
    const summary = visible.companies.get(row.id);
    return summary && !summary.restricted ? [{ id: row.id, name: summary.name }] : [];
  });
}

/**
 * Contacts and leads with a participant's address, other than the mailbox's own, among those the reader can see and not
 * yet linked (BR-COM-005). Linking one opens the conversation to the record's readers, so someone who can already read
 * it decides.
 */
async function suggestPeople(tx: Transaction, actor: ActorContext, conversation: ScopedConversation, addresses: readonly string[]) {
  const found = await peopleSeenBy(tx, actor, addresses.filter((address) => address !== conversation.accountAddress));
  if (found.length === 0) return [];
  const linked = await tx
    .select({ contactId: links.contactId, leadId: links.leadId })
    .from(links)
    .where(and(eq(links.workspaceId, actor.workspaceId), eq(links.conversationId, conversation.id)));
  const already = new Set(linked.flatMap((row) => row.contactId ?? row.leadId ?? []));
  return found.filter((person) => !already.has(person.id));
}

/** A record filter must name a record the reader can see; anything else is 404. */
async function assertRecordVisible(tx: Transaction, actor: ActorContext, recordType: "CONTACT" | "LEAD" | "COMPANY", recordId: string) {
  if (recordType === "CONTACT") await assertCustomersVisible(tx, actor, { contactIds: [recordId] });
  else if (recordType === "COMPANY") await assertCustomersVisible(tx, actor, { companyIds: [recordId] });
  else await assertLeadsVisible(tx, actor, [recordId]);
}
