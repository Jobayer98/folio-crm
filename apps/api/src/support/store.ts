import type { TicketStatus, TicketTarget } from "@folio/contracts/tickets";
import { ticketEvents, ticketNumberSequences as sequences, tickets } from "@folio/database/schema/support";
import { and, desc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import type { Transaction } from "../platform/public.js";
import { clocksOf, columnsOf, moveClocks, startClocks } from "./clocks.js";
import { ticketCreated, ticketStatusChanged } from "./events.js";
import { changesBetween, ticketNumber, type TicketChange, type TicketFields } from "./rules.js";
import { clockRules } from "./sla-rules.js";

export type TicketRow = typeof tickets.$inferSelect;
/** Who changes a ticket. The customer's own email reopens one. */
export type TicketActor = { kind: "MEMBER"; membershipId: string } | { kind: "CUSTOMER" } | { kind: "SYSTEM" };

const memberOf = (actor: TicketActor) => (actor.kind === "MEMBER" ? actor.membershipId : null);
/** The audit log knows members and the system; the ticket's own history says when it was the customer. */
const auditActor = (workspaceId: string, actor: TicketActor) =>
  actor.kind === "MEMBER" ? { type: "MEMBER" as const, workspaceId, membershipId: actor.membershipId } : { type: "SYSTEM" as const, workspaceId };

/** The next number (BR-SUP-001). The row stays locked until the unit of work ends, so tickets made at once wait for each other. */
async function takeNumber(tx: Transaction, workspaceId: string): Promise<number> {
  const [row] = await tx
    .insert(sequences)
    .values({ workspaceId, nextValue: 2 })
    .onConflictDoUpdate({ target: sequences.workspaceId, set: { nextValue: sql`${sequences.nextValue} + 1` } })
    .returning({ next: sequences.nextValue });
  if (!row) throw new Error("A sequence upsert returns its row.");
  return row.next - 1;
}

/** Adds to the history. The caller holds the ticket's lock, so positions never meet. */
async function record(tx: Transaction, ticket: Pick<TicketRow, "id" | "workspaceId">, actor: TicketActor, changes: readonly TicketChange[]) {
  if (changes.length === 0) return;
  const [last] = await tx
    .select({ position: ticketEvents.position })
    .from(ticketEvents)
    .where(and(eq(ticketEvents.workspaceId, ticket.workspaceId), eq(ticketEvents.ticketId, ticket.id)))
    .orderBy(desc(ticketEvents.position))
    .limit(1);
  const start = (last?.position ?? 0) + 1;
  await tx.insert(ticketEvents).values(
    changes.map((change, index) => ({
      ...change,
      workspaceId: ticket.workspaceId,
      ticketId: ticket.id,
      position: start + index,
      actorKind: actor.kind,
      actorMembershipId: memberOf(actor),
      at: sql`statement_timestamp()`,
    })),
  );
}

export interface NewTicket extends TicketFields {
  requesterContactId: string;
  companyId: string | null;
  conversationId: string | null;
  previousTicketId: string | null;
}

/** A missed target in the history. Folio records it, whoever's change brought it to light. */
export const recordMissed = (tx: Transaction, ticket: Pick<TicketRow, "id" | "workspaceId">, missed: readonly TicketTarget[]) =>
  record(tx, ticket, { kind: "SYSTEM" }, missed.map((target) => ({ type: "TARGET_MISSED", from: null, to: target })));

/** Stores a ticket with its first history entries, audit entry and event. The caller has checked every reference. */
export async function insertTicket(tx: Transaction, workspaceId: string, values: NewTicket, actor: TicketActor): Promise<TicketRow> {
  const number = await takeNumber(tx, workspaceId);
  const clocks = startClocks({ status: values.status, priority: values.priority, answered: false }, await clockRules(tx, workspaceId));
  const [ticket] = await tx
    .insert(tickets)
    .values({ ...values, ...columnsOf(clocks), workspaceId, number })
    .returning();
  if (!ticket) throw new Error("A ticket insert returns its row.");
  const { status, priority, category, assigneeMembershipId, teamId, requesterContactId, conversationId, previousTicketId } = ticket;
  const assigned: TicketChange[] = assigneeMembershipId ? [{ type: "ASSIGNED", from: null, to: assigneeMembershipId }] : [];
  await record(tx, ticket, actor, [{ type: "CREATED", from: null, to: status }, ...assigned]);
  await append(tx, auditActor(workspaceId, actor), {
    action: "ticket.created",
    entityType: "ticket",
    entityId: ticket.id,
    changes: { number: ticketNumber(ticket.number), status, priority, category, requesterContactId, assigneeMembershipId, teamId, conversationId, previousTicketId },
  });
  await ticketCreated(tx, { ticketId: ticket.id }, memberOf(actor));
  return ticket;
}

/** Audited by value; the subject is free text, so only that it changed. */
const AUDITED = { PRIORITY_CHANGED: "priority", CATEGORY_CHANGED: "category", TEAM_CHANGED: "teamId" } as const;

/**
 * Stores a ticket's new state with its history, audit entries and event; an equal state changes nothing. The caller
 * holds the ticket's lock and has checked the change. `answered` says that a member has now replied to the customer.
 */
export async function changeTicket(tx: Transaction, ticket: TicketRow, next: TicketFields, actor: TicketActor, { answered = false } = {}): Promise<TicketRow> {
  const changes = changesBetween(ticket, next);
  const firstAnswer = answered && ticket.firstRespondedAt === null;
  const timing = firstAnswer || ticket.status !== next.status || ticket.priority !== next.priority ? await moved(tx, ticket, next, firstAnswer) : null;
  const chosen = and(eq(tickets.workspaceId, ticket.workspaceId), eq(tickets.id, ticket.id));
  if (changes.length === 0) {
    // A reply alone is no change of the ticket's fields, so the version a member loaded stays good.
    if (!timing) return ticket;
    const [timed] = await tx.update(tickets).set(timing.columns).where(chosen).returning();
    if (!timed) throw new Error("A locked ticket can be updated.");
    await recordMissed(tx, ticket, timing.missed);
    return timed;
  }
  const { subject, status, priority, category, assigneeMembershipId, teamId } = next;
  const now = sql`statement_timestamp()`;
  const resolved = status === "RESOLVED" || status === "CLOSED";
  const [saved] = await tx
    .update(tickets)
    .set({
      ...timing?.columns,
      subject, status, priority, category, assigneeMembershipId, teamId,
      resolvedAt: resolved ? (ticket.resolvedAt ?? now) : null,
      closedAt: status === "CLOSED" ? (ticket.closedAt ?? now) : null,
      version: ticket.version + 1,
      updatedAt: now,
    })
    .where(chosen)
    .returning();
  if (!saved) throw new Error("A locked ticket can be updated.");
  if (timing) await recordMissed(tx, ticket, timing.missed);
  await record(tx, ticket, actor, changes);

  const write = (action: string, fields: Record<string, unknown>) =>
    append(tx, auditActor(ticket.workspaceId, actor), { action, entityType: "ticket", entityId: ticket.id, changes: { number: ticketNumber(ticket.number), ...fields } });
  const fields: Record<string, unknown> = {};
  for (const { type, from, to } of changes) {
    if (type === "SUBJECT_CHANGED") fields.subject = { changed: true };
    if (type in AUDITED) fields[AUDITED[type as keyof typeof AUDITED]] = { old: from, new: to };
  }
  if (Object.keys(fields).length) await write("ticket.updated", fields);
  for (const { type, from, to } of changes) {
    if (type === "ASSIGNED") await write("ticket.assigned", { assigneeMembershipId: { old: from, new: to } });
    if (type === "STATUS_CHANGED") {
      await write("ticket.status-changed", { status: { old: from, new: to } });
      await ticketStatusChanged(tx, { ticketId: ticket.id, from: from as TicketStatus, to: to as TicketStatus }, memberOf(actor));
    }
  }
  return saved;
}

/** What a change does to the two clocks, as columns. */
async function moved(tx: Transaction, ticket: TicketRow, next: TicketFields, firstAnswer: boolean) {
  const rules = await clockRules(tx, ticket.workspaceId);
  const before = { status: ticket.status, priority: ticket.priority, answered: ticket.firstRespondedAt !== null };
  const { clocks, missed } = moveClocks(clocksOf(ticket), before, { status: next.status, priority: next.priority, answered: before.answered || firstAnswer }, rules);
  return { columns: { ...columnsOf(clocks), ...(firstAnswer ? { firstRespondedAt: rules.now } : {}) }, missed };
}

/** The conversation's newest ticket, locked. At most that one is not closed (BR-SUP-001). */
export async function latestOfConversation(tx: Transaction, workspaceId: string, conversationId: string): Promise<TicketRow | undefined> {
  const [row] = await tx
    .select()
    .from(tickets)
    .where(and(eq(tickets.workspaceId, workspaceId), eq(tickets.conversationId, conversationId)))
    .orderBy(desc(tickets.number))
    .limit(1)
    .for("update");
  return row;
}
