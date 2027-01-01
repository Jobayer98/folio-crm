import {
  ticketPriorities,
  type CreateConversationTicketInput,
  type CreateTicketInput,
  type ListTicketsQuery,
  type TicketPriority,
  type UpdateTicketInput,
} from "@folio/contracts/tickets";
import { ticketEvents, tickets } from "@folio/database/schema/support";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { conversationFacts, lockConversation, visibleConversationIds } from "../communication/public.js";
import { companyOfContact, contactAccess, summaries, type CustomerSummary } from "../customers/public.js";
import { assertOption } from "../customization/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, assertActiveMember, can, resolveActor, teamExists, teamNames, teamsOf, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint } from "./cursor.js";
import { clockView, clocksOf, type ClockRules } from "./clocks.js";
import { afterAssignment, closesAt, planChange, subjectFrom, ticketNumber } from "./rules.js";
import { ticketScope } from "./scope.js";
import { clockRules } from "./sla-rules.js";
import { changeTicket, insertTicket, latestOfConversation, type TicketRow } from "./store.js";
import type { Ticket, TicketEvent } from "./types.js";

const DEFAULT_PAGE = 25;
const HISTORY = 200;
const ranked = sql.raw(ticketPriorities.map((priority) => `'${priority}'`).join(", "));
const rank = sql<number>`array_position(array[${ranked}]::text[], ${tickets.priority}) - 1`;
const createdAtText = sql<string>`to_char(${tickets.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const invalidField = (field: string, message: string) => apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: message });
const refusals = {
  TICKET_CLOSED: () => apiError(409, "TICKET_CLOSED", "This ticket is closed and no longer changes."),
  INVALID_TRANSITION: () => apiError(409, "INVALID_TRANSITION", "The ticket cannot move to this status."),
};

/** Everything the views of a page of tickets show besides the rows, as this member may see it. */
interface Loaded {
  contacts: Map<string, CustomerSummary>;
  companies: Map<string, CustomerSummary>;
  teams: Map<string, string>;
  conversations: Set<string>;
  previous: Map<string, string>;
  /** Null when none of the tickets has a target. */
  rules: ClockRules | null;
}
type Names = Map<string, { name: string }>;
/** A ticket as stored, with IDs instead of names. */
export type StoredTicket = NonNullable<Awaited<ReturnType<Tickets["record"]>>>;

/**
 * Tickets (BR-SUP-001 to BR-SUP-008). Every query and change of a member goes through `ticketScope`; a ticket outside it
 * answers 404 as if it did not exist. Commands read the caller again in their own unit of work.
 */
@Injectable()
export class Tickets {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext, query: ListTicketsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "newest";
    const status = query.status ?? "ACTIVE";
    const { priority, assignee, teamId, conversationId } = query;
    const filter = fingerprint({ sort, status, priority, assignee, teamId, conversationId });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const { rows, total, loaded } = await this.run(actor, async (tx) => {
      const mine = eq(tickets.assigneeMembershipId, actor.membershipId);
      const assigned: Record<string, SQL | undefined> = { me: mine, unassigned: isNull(tickets.assigneeMembershipId), "mine-or-unassigned": or(mine, isNull(tickets.assigneeMembershipId)) };
      const teamIds = teamId === "mine" ? (await teamsOf(tx, actor)).map((team) => team.id) : teamId ? [teamId] : undefined;
      const matching = and(
        eq(tickets.workspaceId, actor.workspaceId),
        await ticketScope(tx, actor),
        status === "ALL" ? undefined : status === "ACTIVE" ? inArray(tickets.status, ["NEW", "OPEN", "PENDING"]) : eq(tickets.status, status),
        priority ? eq(tickets.priority, priority) : undefined,
        assignee ? (assigned[assignee] ?? eq(tickets.assigneeMembershipId, assignee)) : undefined,
        teamIds ? (teamIds.length ? inArray(tickets.teamId, teamIds) : sql`false`) : undefined,
        conversationId ? eq(tickets.conversationId, conversationId) : undefined,
      );
      const at = position && sql`${position.at}::timestamptz, ${position.id}::uuid`;
      const after = {
        newest: position && sql`(${tickets.createdAt}, ${tickets.id}) < (${at})`,
        oldest: position && sql`(${tickets.createdAt}, ${tickets.id}) > (${at})`,
        priority: position && sql`(${rank}, ${tickets.createdAt}, ${tickets.id}) < (${position.rank}::int, ${at})`,
      }[sort];
      const newest = [desc(tickets.createdAt), desc(tickets.id)];
      const order = { newest, oldest: [tickets.createdAt, tickets.id], priority: [sql`${rank} desc`, ...newest] }[sort];
      const rows = await tx
        .select({ ticket: tickets, at: createdAtText })
        .from(tickets)
        .where(and(matching, after))
        .orderBy(...order)
        .limit(limit + 1);
      const page = rows.slice(0, limit).map((row) => row.ticket);
      return { rows, total: await tx.$count(tickets, matching), loaded: await this.load(tx, actor, page) };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page.map((row) => row.ticket), loaded),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { rank: ticketPriorities.indexOf(last.ticket.priority), at: last.at, id: last.ticket.id }) : null,
      total,
    };
  }

  async get(actor: ActorContext, ticketId: string) {
    const { ticket, history, loaded, teams } = await this.run(actor, async (tx) => {
      const ticket = await this.visible(tx, actor, ticketId);
      const history = await tx
        .select()
        .from(ticketEvents)
        .where(and(eq(ticketEvents.workspaceId, actor.workspaceId), eq(ticketEvents.ticketId, ticketId)))
        .orderBy(desc(ticketEvents.position))
        .limit(HISTORY);
      const moved = history.filter((event) => event.type === "TEAM_CHANGED").flatMap((event) => [event.from, event.to]);
      return { ticket, history, loaded: await this.load(tx, actor, [ticket]), teams: await teamNames(tx, actor.workspaceId, present(moved)) };
    });
    const names = await this.members.describeMembers(
      actor,
      present([ticket.assigneeMembershipId, ...history.flatMap((event) => [event.actorMembershipId, ...(event.type === "ASSIGNED" ? [event.from, event.to] : [])])]),
    );
    const events = history.map((event): TicketEvent => {
      const nameOf = (value: string | null) => {
        if (value === null) return null;
        if (event.type === "ASSIGNED") return named(names, value);
        return event.type === "TEAM_CHANGED" ? (teams.get(value) ?? "Deleted team") : null;
      };
      const { id, type, from, to, actorKind, actorMembershipId } = event;
      return { id, type, from, to, fromName: nameOf(from), toName: nameOf(to), actorKind, actorName: actorMembershipId && named(names, actorMembershipId), at: event.at.toISOString() };
    });
    return { data: { ticket: view(ticket, loaded, names), events } };
  }

  async create(actor: ActorContext, input: CreateTicketInput) {
    const { row, loaded } = await this.run(actor, async (tx) => {
      const caller = await this.writer(tx, actor);
      const row = await this.insert(tx, caller, { ...input, conversationId: null, previousTicketId: null });
      return { row, loaded: await this.load(tx, caller, [row]) };
    });
    return { data: await this.one(actor, row, loaded) };
  }

  /** The ticket of a conversation: the one it has, or a new one. The conversation's lock makes two requests take turns. */
  async createFromConversation(actor: ActorContext, conversationId: string, input: CreateConversationTicketInput) {
    const { created, row, loaded } = await this.run(actor, async (tx) => {
      const caller = await this.writer(tx, actor);
      if (!can(caller, "conversations.read")) throw forbidden();
      await lockConversation(tx, caller, conversationId);
      const latest = await latestOfConversation(tx, caller.workspaceId, conversationId);
      if (latest && latest.status !== "CLOSED") {
        const [seen] = await tx.select({ id: tickets.id }).from(tickets).where(and(eq(tickets.workspaceId, caller.workspaceId), eq(tickets.id, latest.id), await ticketScope(tx, caller)));
        if (!seen) throw apiError(409, "CONVERSATION_HAS_TICKET", "This conversation already has a ticket that you cannot see. Ask an owner or admin.");
        return { created: false, row: latest, loaded: await this.load(tx, caller, [latest]) };
      }
      const facts = await conversationFacts(tx, caller.workspaceId, conversationId);
      const subject = input.subject ?? subjectFrom(facts?.subject ?? "");
      if (!subject) throw invalidField("subject", "Enter a subject.");
      const requesterContactId = input.requesterContactId ?? facts?.contactId;
      if (!requesterContactId) throw invalidField("requesterContactId", "Choose the contact who asked.");
      const row = await this.insert(tx, caller, { ...input, subject, requesterContactId, conversationId, previousTicketId: latest?.id ?? null }, input.requesterContactId === undefined);
      return { created: true, row, loaded: await this.load(tx, caller, [row]) };
    });
    return { created, body: { data: await this.one(actor, row, loaded) } };
  }

  /** The answer shows the ticket as it is now, also when the change takes it out of the caller's view. */
  async update(actor: ActorContext, ticketId: string, input: UpdateTicketInput) {
    const { row, loaded } = await this.run(actor, async (tx) => {
      const caller = await this.writer(tx, actor);
      const current = await this.visible(tx, caller, ticketId, true);
      if (current.version !== input.expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This ticket changed since you loaded it. Reload and try again.");
      const { expectedVersion: _checked, ...wanted } = input;
      const plan = planChange(current, wanted);
      if ("refused" in plan) throw refusals[plan.refused]();
      const { next } = plan;
      if (next.assigneeMembershipId !== current.assigneeMembershipId || next.teamId !== current.teamId) {
        await this.checkPlace(tx, caller, {
          assigneeMembershipId: next.assigneeMembershipId === current.assigneeMembershipId ? null : next.assigneeMembershipId,
          teamId: next.teamId === current.teamId ? null : next.teamId,
        });
      }
      await assertOption(tx, caller.workspaceId, "TICKET_CATEGORY", next.category, "category", current.category);
      const row = await changeTicket(tx, current, next, { kind: "MEMBER", membershipId: caller.membershipId });
      return { row, loaded: await this.load(tx, caller, [row]) };
    });
    return { data: await this.one(actor, row, loaded) };
  }

  /** One ticket as stored, for what the workspace itself sends out; null when it is gone. No visibility applies. */
  record(workspaceId: string, ticketId: string) {
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx.select().from(tickets).where(and(eq(tickets.workspaceId, workspaceId), eq(tickets.id, ticketId)));
      if (!row) return null;
      const { id, subject, status, priority, category, requesterContactId, companyId, assigneeMembershipId, teamId, version } = row;
      const dates = { createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
      return { id, number: ticketNumber(row.number), subject, status, priority, category, requesterContactId, companyId, assigneeMembershipId, teamId, version, ...dates };
    });
  }

  private async insert(
    tx: Transaction,
    caller: ActorContext,
    input: {
      subject: string;
      requesterContactId: string;
      priority?: TicketPriority | undefined;
      category?: string | null | undefined;
      assigneeMembershipId?: string | null | undefined;
      teamId?: string | null | undefined;
      conversationId: string | null;
      previousTicketId: string | null;
    },
    /** The requester is the conversation's own contact, which the member may use without seeing the record. */
    fromConversation = false,
  ) {
    if (!fromConversation) {
      const { archived } = await contactAccess(tx, caller, input.requesterContactId, true);
      if (archived) throw apiError(409, "CONTACT_ARCHIVED", "This contact is archived. Restore it or choose another one.", { requesterContactId: "Choose a contact that is not archived." });
    }
    const [category, assigneeMembershipId, teamId] = [input.category ?? null, input.assigneeMembershipId ?? null, input.teamId ?? null];
    await this.checkPlace(tx, caller, { assigneeMembershipId, teamId });
    await assertOption(tx, caller.workspaceId, "TICKET_CATEGORY", category, "category");
    const { subject, requesterContactId, conversationId, previousTicketId } = input;
    const companyId = await companyOfContact(tx, caller.workspaceId, requesterContactId);
    const status = afterAssignment("NEW", assigneeMembershipId);
    return insertTicket(
      tx,
      caller.workspaceId,
      { subject, requesterContactId, companyId, priority: input.priority ?? "NORMAL", category, assigneeMembershipId, teamId, conversationId, previousTicketId, status },
      { kind: "MEMBER", membershipId: caller.membershipId },
    );
  }

  /** BR-SUP-007: a new assignee is active, a new team exists. */
  private async checkPlace(tx: Transaction, caller: ActorContext, place: { assigneeMembershipId: string | null; teamId: string | null }) {
    if (place.assigneeMembershipId) await assertActiveMember(tx, caller, place.assigneeMembershipId);
    if (place.teamId && !(await teamExists(tx, caller.workspaceId, place.teamId))) throw invalidField("teamId", "Choose a team.");
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  /** The caller as they are now, so a member whose role changed since the request began acts with current rights. */
  private async writer(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "tickets.write")) throw forbidden();
    return caller;
  }

  private async visible(tx: Transaction, actor: ActorContext, ticketId: string, lock = false): Promise<TicketRow> {
    const query = tx
      .select()
      .from(tickets)
      .where(and(eq(tickets.workspaceId, actor.workspaceId), eq(tickets.id, ticketId), await ticketScope(tx, actor)));
    const [row] = lock ? await query.for("update") : await query;
    if (!row) throw notFound();
    return row;
  }

  private async load(tx: Transaction, actor: ActorContext, rows: readonly TicketRow[]): Promise<Loaded> {
    const customers = await summaries(tx, actor, { contactIds: rows.map((row) => row.requesterContactId), companyIds: present(rows.map((row) => row.companyId)) });
    const previousIds = present(rows.map((row) => row.previousTicketId));
    const previous = previousIds.length
      ? await tx
          .select({ id: tickets.id, number: tickets.number })
          .from(tickets)
          .where(and(eq(tickets.workspaceId, actor.workspaceId), inArray(tickets.id, previousIds), await ticketScope(tx, actor)))
      : [];
    return {
      ...customers,
      teams: await teamNames(tx, actor.workspaceId, present(rows.map((row) => row.teamId))),
      conversations: await visibleConversationIds(tx, actor, present(rows.map((row) => row.conversationId))),
      rules: rows.some((row) => row.firstResponseTargetMinutes !== null || row.resolutionTargetMinutes !== null) ? await clockRules(tx, actor.workspaceId, false) : null,
      previous: new Map(previous.map((row) => [row.id, ticketNumber(row.number)])),
    };
  }

  /** Names come from Identity, so they are read after the unit of work. */
  private async views(actor: ActorContext, rows: readonly TicketRow[], loaded: Loaded): Promise<Ticket[]> {
    const names = await this.members.describeMembers(actor, present(rows.map((row) => row.assigneeMembershipId)));
    return rows.map((row) => view(row, loaded, names));
  }

  private async one(actor: ActorContext, row: TicketRow, loaded: Loaded): Promise<Ticket> {
    const [shown] = await this.views(actor, [row], loaded);
    if (!shown) throw new Error("A ticket has a view.");
    return shown;
  }
}

const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const present = (ids: ReadonlyArray<string | null>) => [...new Set(ids.flatMap((id) => id ?? []))];
const named = (names: Names, id: string) => names.get(id)?.name ?? "Unknown member";
const person = (id: string, summary: CustomerSummary | undefined) => (summary && !summary.restricted ? { id, name: summary.name, restricted: false } : { id, name: null, restricted: true });

function view(row: TicketRow, loaded: Loaded, names: Names): Ticket {
  const { id, subject, status, priority, category, version, assigneeMembershipId, teamId, conversationId, previousTicketId, companyId } = row;
  const previousNumber = previousTicketId ? loaded.previous.get(previousTicketId) : undefined;
  const seesConversation = conversationId !== null && loaded.conversations.has(conversationId);
  const { rules } = loaded;
  const clocks = clocksOf(row);
  return {
    id, number: ticketNumber(row.number), subject, status, priority, category,
    requester: person(row.requesterContactId, loaded.contacts.get(row.requesterContactId)),
    company: companyId ? person(companyId, loaded.companies.get(companyId)) : null,
    assignee: assigneeMembershipId ? { membershipId: assigneeMembershipId, name: named(names, assigneeMembershipId) } : null,
    team: teamId ? { id: teamId, name: loaded.teams.get(teamId) ?? "Deleted team" } : null,
    conversation: conversationId ? { id: seesConversation ? conversationId : null, restricted: !seesConversation } : null,
    previousTicket: previousTicketId && previousNumber ? { id: previousTicketId, number: previousNumber } : null,
    firstResponse: rules && clockView("FIRST_RESPONSE", clocks.FIRST_RESPONSE, status, rules),
    resolution: rules && clockView("RESOLUTION", clocks.RESOLUTION, status, rules),
    firstRespondedAt: row.firstRespondedAt?.toISOString() ?? null,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    closesAt: status === "RESOLVED" && row.resolvedAt ? closesAt(row.resolvedAt).toISOString() : null,
    closedAt: row.closedAt?.toISOString() ?? null,
    version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
