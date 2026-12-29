import type { OperatorTicketPage, OperatorTicketUpdate } from "@folio/contracts/operator-console";
import { supportNumber } from "@folio/contracts/support";
import { operatorBusinessMembers as members, operatorBusinesses as businesses, operatorRoles, operators, supportMessages as messages, supportRequests as tickets } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { OperatorDatabase, type SystemEmails, apiError, defineSystemEmail, notFound, outbox, textMatch, type MailMessage, type Transaction } from "../platform/public.js";
import { webOrigin } from "../auth/public.js";
import { featureHistory } from "./feature-history.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";
import type { OperatorTicketDetail, OperatorTicketMessage, OperatorTicketOverview, OperatorTicketSummary } from "./tickets-types.js";

export const ticketReplied = { type: "operator-console.ticket-replied", version: 1 } as const;
export const supportAnswerEmail = defineSystemEmail({
  key: "support-answer", name: "Support answer", category: "SUPPORT", description: "To the member who asked, when Folio's support answers.",
  variables: {
    "agent.name": { about: "The first name of who answered.", sample: "Devon" },
    "request.number": { about: "The request's number.", sample: "FS-1053" },
    "request.subject": { about: "What the member wrote as the subject.", sample: "Quote PDF shows the old address" },
    "answer.text": { about: "The answer.", sample: "Thanks for writing.\n\nAn issued quote keeps its address. Create a new version and it shows the new one.", required: true, lines: true },
    "action.url": { about: "The page where the member reads the request and answers.", sample: "", required: true },
  },
  subject: "Re: {{request.subject}} ({{request.number}})",
  body: `{{agent.name}} from Folio answered your request {{request.number}}:

{{answer.text}}

[Open the request]({{action.url}})

To answer, use that page. Replies to this email do not reach us.`,
});

const OTHERS = 5;
const done = ["SOLVED", "CLOSED"] as const;
const numbered = /^(?:fs-?)?([0-9]{1,9})$/i;
const unsolved = notInArray(tickets.status, [...done]);
export const unassigned = and(isNull(tickets.assigneeId), unsolved);

function matching({ search, status, priority, category, assignee, business }: OperatorTicketPage): SQL | undefined {
  const number = search && numbered.exec(search)?.[1];
  const people = assignee?.filter((id) => id !== "none") ?? [];
  return and(
    search ? or(textMatch(search, [sql`${tickets.subject}`, sql`${businesses.name}`, sql`${members.name}`, sql`${members.email}`]).contains, number ? eq(tickets.number, Number(number)) : undefined) : undefined,
    status ? inArray(tickets.status, status) : undefined,
    priority ? inArray(tickets.priority, priority) : undefined,
    category ? inArray(tickets.category, category) : undefined,
    assignee ? or(assignee.includes("none") ? isNull(tickets.assigneeId) : undefined, people.length > 0 ? inArray(tickets.assigneeId, people) : undefined) : undefined,
    business ? eq(tickets.workspaceId, business) : undefined,
  );
}
const orders = {
  number: sql`${tickets.number}`,
  subject: sql`lower(${tickets.subject})`,
  business: sql`lower(${businesses.name})`,
  priority: sql`array_position(array['LOW', 'NORMAL', 'HIGH', 'URGENT'], ${tickets.priority})`,
  status: sql`array_position(array['OPEN', 'PENDING', 'ON_HOLD', 'SOLVED', 'CLOSED'], ${tickets.status})`,
  assignee: sql`lower(${operators.name})`,
  updated: sql`${tickets.updatedAt}`,
};
const order = (sort: OperatorTicketPage["sort"]): SQL[] => {
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  return [sort.startsWith("-") ? sql`${by} desc nulls last` : sql`${by} asc nulls last`, desc(tickets.updatedAt), desc(tickets.id)];
};

/** Who can have a ticket: whoever may answer it. */
const answering = and(eq(operators.status, "ACTIVE"), sql`'support.manage' = any(${operatorRoles.permissions})`);
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const said = (text: string) => ({ characters: text.length });

/** Questions of members to Folio's support (BR-OPS-039): the console's side. */
@Injectable()
export class Tickets {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorTicketPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = matching(filter);
      const from = sql`${tickets} join ${businesses} on ${businesses.id} = ${tickets.workspaceId} join ${members} on ${members.id} = ${tickets.requesterMembershipId}`;
      const counted = await countRows(tx, from, where);
      const rows = await tx
        .select({ ticket: tickets, businessName: businesses.name, requesterName: members.name, assigneeName: operators.name })
        .from(tickets)
        .innerJoin(businesses, eq(businesses.id, tickets.workspaceId))
        .innerJoin(members, eq(members.id, tickets.requesterMembershipId))
        .leftJoin(operators, eq(operators.id, tickets.assigneeId))
        .where(where)
        .orderBy(...order(filter.sort))
        .limit(limit)
        .offset(offset);
      return {
        data: rows.map(({ ticket, businessName, requesterName, assigneeName }): OperatorTicketSummary => ({
          id: ticket.id, number: supportNumber(ticket.number), subject: ticket.subject, category: ticket.category, status: ticket.status, priority: ticket.priority,
          business: { id: ticket.workspaceId, name: businessName }, requesterName, assignee: ticket.assigneeId ? { id: ticket.assigneeId, name: assigneeName ?? "" } : null,
          createdAt: ticket.createdAt.toISOString(), updatedAt: ticket.updatedAt.toISOString(), version: ticket.version,
        })),
        ...counted,
      };
    });
  }

  overview(): Promise<{ data: OperatorTicketOverview }> {
    return this.console.run(async (tx) => {
      const count = (condition: SQL | undefined) => sql<number>`count(*) filter (where ${condition})::int`;
      const [found] = await tx
        .select({ open: count(eq(tickets.status, "OPEN")), pending: count(eq(tickets.status, "PENDING")), unassigned: count(unassigned), urgent: count(and(eq(tickets.priority, "URGENT"), unsolved)) })
        .from(tickets);
      const assignees = await tx.select({ id: operators.id, name: operators.name }).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(answering).orderBy(sql`lower(${operators.name})`, asc(operators.id));
      if (!found) throw notFound();
      return { data: { ...found, assignees } };
    });
  }

  /** How many wait for somebody to take them. */
  async waiting(): Promise<number> {
    return this.console.run((tx) => tx.$count(tickets, unassigned));
  }

  get(id: string): Promise<{ data: OperatorTicketDetail }> {
    return this.console.run(async (tx) => {
      const [row] = await tx
        .select({ ticket: tickets, business: { id: businesses.id, name: businesses.name, status: businesses.status, planName: businesses.planName, subscriptionState: businesses.subscriptionState }, requester: { id: members.userId, name: members.name, email: members.email, role: members.role, status: members.status }, assigneeName: operators.name })
        .from(tickets)
        .innerJoin(businesses, eq(businesses.id, tickets.workspaceId))
        .innerJoin(members, eq(members.id, tickets.requesterMembershipId))
        .leftJoin(operators, eq(operators.id, tickets.assigneeId))
        .where(eq(tickets.id, id));
      if (!row) throw notFound();
      const { ticket, business, requester, assigneeName } = row;
      const thread = await tx
        .select({ id: messages.id, internal: messages.internal, text: messages.text, createdAt: messages.createdAt, member: members.name, operator: operators.name })
        .from(messages)
        .leftJoin(members, eq(members.id, messages.membershipId))
        .leftJoin(operators, eq(operators.id, messages.operatorId))
        .where(eq(messages.requestId, id))
        .orderBy(asc(messages.createdAt), asc(messages.id));
      const others = await tx
        .select({ id: tickets.id, number: tickets.number, subject: tickets.subject, status: tickets.status })
        .from(tickets)
        .where(and(eq(tickets.workspaceId, ticket.workspaceId), ne(tickets.id, id)))
        .orderBy(desc(tickets.updatedAt), desc(tickets.id))
        .limit(OTHERS);
      return {
        data: {
          id, number: supportNumber(ticket.number), subject: ticket.subject, category: ticket.category, status: ticket.status, priority: ticket.priority,
          business,
          requester: { id: requester.id, name: requester.name, email: requester.email, role: requester.role, active: requester.status === "ACTIVE" },
          assignee: ticket.assigneeId ? { id: ticket.assigneeId, name: assigneeName ?? "" } : null,
          messages: thread.map(({ internal, member, operator, createdAt, ...rest }): OperatorTicketMessage => ({ ...rest, kind: internal ? "NOTE" : operator === null ? "CUSTOMER" : "SUPPORT", authorName: operator ?? member ?? "", createdAt: createdAt.toISOString() })),
          others: others.map((other) => ({ ...other, number: supportNumber(other.number) })),
          history: await featureHistory(tx, "ticket", id),
          createdAt: ticket.createdAt.toISOString(), updatedAt: ticket.updatedAt.toISOString(), version: ticket.version,
        },
      };
    });
  }

  /** The member gets it by email. The ticket then waits for them, and belongs to whoever answered if nobody had it. */
  async reply(id: string, text: string, actor: OperatorContext, source: Source) {
    return this.change(id, { actor, source, action: "ticket.reply" }, async (tx, ticket) => {
      const [business] = await tx.select({ status: businesses.status }).from(businesses).where(eq(businesses.id, ticket.workspaceId));
      if (business?.status === "ERASING") throw apiError(409, "BUSINESS_NOT_FOUND", "This business is gone or about to be erased. Nobody there can read an answer.");
      const supportName = firstName(actor.name);
      const [message] = await tx.insert(messages).values({ workspaceId: ticket.workspaceId, requestId: id, operatorId: actor.id, supportName, text, createdAt: sql`clock_timestamp()` }).returning({ id: messages.id, at: messages.createdAt });
      if (!message) throw new Error("The reply was not stored.");
      await tx
        .update(tickets)
        .set({ status: "PENDING", assigneeId: ticket.assigneeId ?? actor.id, lastMessageAt: message.at, lastMembershipId: null, lastSupportName: supportName, version: sql`${tickets.version} + 1` })
        .where(eq(tickets.id, id));
      await outbox.add(tx, { ...ticketReplied, payload: { messageId: message.id }, actorMembershipId: null });
      const taken = !ticket.assigneeId;
      return {
        before: { ...(ticket.status !== "PENDING" && { status: ticket.status }), ...(taken && { assignee: null }) },
        after: { ...(ticket.status !== "PENDING" && { status: "PENDING" }), ...(taken && { assignee: actor.name }) },
        details: said(text),
      };
    });
  }

  /** For Folio's staff only. The CRM's database role cannot read it. */
  async note(id: string, text: string, actor: OperatorContext, source: Source) {
    return this.change(id, { actor, source, action: "ticket.note" }, async (tx, ticket) => {
      await tx.insert(messages).values({ workspaceId: ticket.workspaceId, requestId: id, operatorId: actor.id, supportName: firstName(actor.name), internal: true, text, createdAt: sql`clock_timestamp()` });
      await tx.update(tickets).set({ version: sql`${tickets.version} + 1` }).where(eq(tickets.id, id));
      return { details: said(text) };
    });
  }

  async update(id: string, { version, status, priority, assigneeId }: OperatorTicketUpdate, actor: OperatorContext, source: Source) {
    return this.change(id, { actor, source, action: "ticket.update" }, async (tx, ticket) => {
      if (ticket.version !== version) throw apiError(409, "VERSION_CONFLICT", "This ticket was changed meanwhile. Reload the page and try again.");
      const [before, after]: [Record<string, unknown>, Record<string, unknown>] = [{}, {}];
      if (status && status !== ticket.status) [before.status, after.status] = [ticket.status, status];
      if (priority && priority !== ticket.priority) [before.priority, after.priority] = [ticket.priority, priority];
      if (assigneeId !== undefined && assigneeId !== ticket.assigneeId) {
        [before.assignee, after.assignee] = [await nameOf(tx, ticket.assigneeId), assigneeId && (await assertAnswering(tx, assigneeId))];
      }
      if (Object.keys(after).length === 0) throw apiError(409, "NOTHING_CHANGED", "The ticket is already like this.");
      await tx.update(tickets).set({ ...(status && { status }), ...(priority && { priority }), ...(assigneeId !== undefined && { assigneeId }), version: version + 1 }).where(eq(tickets.id, id));
      return { before, after };
    });
  }

  /** Makes a change and its log entry together. What was written stays out of the log. */
  private async change(
    id: string,
    facts: Pick<LogEntry, "actor" | "source" | "action">,
    work: (tx: Transaction, ticket: typeof tickets.$inferSelect) => Promise<Pick<LogEntry, "before" | "after" | "details">>,
  ): Promise<{ data: OperatorTicketDetail }> {
    const { data } = await this.get(id);
    const entry: LogEntry = { ...facts, resource: { type: "ticket", id, label: `${data.number} ${data.subject}` }, businessId: data.business.id };
    await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, id)).for("update");
        if (!ticket) throw notFound();
        await writeLog(tx, "SUCCESS", { ...entry, ...(await work(tx, ticket)) });
      }),
    );
    return this.get(id);
  }
}

async function nameOf(tx: Transaction, id: string | null): Promise<string | null> {
  if (!id) return null;
  const [found] = await tx.select({ name: operators.name }).from(operators).where(eq(operators.id, id));
  return found?.name ?? null;
}
async function assertAnswering(tx: Transaction, id: string): Promise<string> {
  const [found] = await tx.select({ name: operators.name }).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(and(eq(operators.id, id), answering));
  if (!found) throw apiError(409, "ASSIGNEE_NOT_AVAILABLE", "This administrator can’t answer tickets.", { assigneeId: "Choose somebody else." });
  return found.name;
}

/** The email for an answer, to the member who asked. None to someone who left, nor when the business is being erased. */
export async function answerMail(tx: Transaction, emails: SystemEmails, messageId: string): Promise<MailMessage | null> {
  const [found] = await tx
    .select({ text: messages.text, agent: messages.supportName, id: tickets.id, workspaceId: tickets.workspaceId, number: tickets.number, subject: tickets.subject, to: members.email })
    .from(messages)
    .innerJoin(tickets, eq(tickets.id, messages.requestId))
    .innerJoin(members, eq(members.id, tickets.requesterMembershipId))
    .innerJoin(businesses, eq(businesses.id, tickets.workspaceId))
    .where(and(eq(messages.id, messageId), eq(messages.internal, false), eq(members.status, "ACTIVE"), ne(businesses.status, "ERASING")));
  if (!found) return null;
  const values = {
    "agent.name": found.agent ?? "Support", "request.number": supportNumber(found.number), "request.subject": found.subject, "answer.text": found.text,
    "action.url": `${webOrigin()}/w/${found.workspaceId}/support/${found.id}`,
  };
  return { to: found.to, ...(await emails.compose(tx, supportAnswerEmail, values)) };
}
