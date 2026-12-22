import {
  channelAccounts as accounts,
  conversationAssignments as assignments,
  conversations,
  inboxMembers,
  inboxes,
} from "@folio/database/schema/communication";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import { activeMembershipIds } from "../tenancy/public.js";
import { conversationAssigned } from "./events.js";

/**
 * Who may be assigned a conversation (BR-COM-007): the active members of its inbox, and its personal mailbox's owner
 * while active. A shared mailbox outside any inbox has nobody to assign.
 */
export async function assignableMembers(tx: Transaction, workspaceId: string, conversation: { inboxId: string | null; owner: string | null }) {
  const candidates = conversation.inboxId
    ? (
        await tx
          .select({ id: inboxMembers.membershipId })
          .from(inboxMembers)
          .where(and(eq(inboxMembers.workspaceId, workspaceId), eq(inboxMembers.inboxId, conversation.inboxId)))
      ).map((row) => row.id)
    : [];
  if (conversation.owner) candidates.push(conversation.owner);
  const active = await activeMembershipIds(tx, workspaceId, [...new Set(candidates)]);
  return [...active].sort();
}

/**
 * Sets the assignee and records the change: one history row and one `conversation-assigned` event, in the caller's unit
 * of work. Nothing happens when the assignee stays the same. The caller has checked who may be assigned.
 */
export async function recordAssignment(
  tx: Transaction,
  workspaceId: string,
  change: { conversationId: string; from: string | null; to: string | null; actorMembershipId: string | null },
) {
  if (change.from === change.to) return;
  await tx
    .update(conversations)
    .set({ assigneeMembershipId: change.to, version: sql`${conversations.version} + 1`, updatedAt: sql`statement_timestamp()` })
    .where(and(eq(conversations.workspaceId, workspaceId), eq(conversations.id, change.conversationId)));
  await tx.insert(assignments).values({
    workspaceId,
    conversationId: change.conversationId,
    fromMembershipId: change.from,
    toMembershipId: change.to,
    actorKind: change.actorMembershipId ? "MEMBER" : "SYSTEM",
    actorId: change.actorMembershipId,
  });
  await conversationAssigned(tx, { conversationId: change.conversationId, fromMembershipId: change.from, toMembershipId: change.to }, change.actorMembershipId);
}

/**
 * The inbox's default strategy for a new conversation (BR-COM-002, 007). Round robin gives it to the active member after
 * the one who got the last, in a fixed order. The inbox row stays locked until the caller's unit of work ends, so
 * conversations arriving together go to different members in turn. Returns the assignee, or null.
 */
export async function assignNew(tx: Transaction, workspaceId: string, conversationId: string, inboxId: string | null): Promise<string | null> {
  if (!inboxId) return null;
  const [inbox] = await tx
    .select({ strategy: inboxes.assignmentStrategy, cursor: inboxes.roundRobinCursor })
    .from(inboxes)
    .where(and(eq(inboxes.workspaceId, workspaceId), eq(inboxes.id, inboxId)))
    .for("update");
  if (inbox?.strategy !== "ROUND_ROBIN") return null;
  const members = await assignableMembers(tx, workspaceId, { inboxId, owner: null });
  if (members.length === 0) return null;
  const next = members.find((id) => inbox.cursor !== null && id > inbox.cursor) ?? (members[0] as string);
  await tx.update(inboxes).set({ roundRobinCursor: next }).where(and(eq(inboxes.workspaceId, workspaceId), eq(inboxes.id, inboxId)));
  await recordAssignment(tx, workspaceId, { conversationId, from: null, to: next, actorMembershipId: null });
  return next;
}

/** A conversation's latest assignment changes, newest first. */
export function assignmentHistory(tx: Transaction, workspaceId: string, conversationId: string, limit: number) {
  return tx
    .select({ from: assignments.fromMembershipId, to: assignments.toMembershipId, actorKind: assignments.actorKind, actorId: assignments.actorId, at: assignments.at })
    .from(assignments)
    .where(and(eq(assignments.workspaceId, workspaceId), eq(assignments.conversationId, conversationId)))
    .orderBy(sql`${assignments.at} desc`, asc(assignments.id))
    .limit(limit);
}

/** The owner of the mailbox a conversation came through, if it is a personal one. */
export async function mailboxOwner(tx: Transaction, workspaceId: string, accountId: string) {
  const [row] = await tx
    .select({ owner: accounts.ownerMembershipId })
    .from(accounts)
    .where(and(eq(accounts.workspaceId, workspaceId), eq(accounts.id, accountId)));
  return row?.owner ?? null;
}
