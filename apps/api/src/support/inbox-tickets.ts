import type { SaveInboxTicketSettingsInput } from "@folio/contracts/tickets";
import { ticketInboxes } from "@folio/database/schema/support";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { inboxExists } from "../communication/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, teamExists, type ActorContext } from "../tenancy/public.js";

type Row = typeof ticketInboxes.$inferSelect;

/** The setting "Create a ticket for each new conversation" of an inbox (BR-SUP-006). */
@Injectable()
export class InboxTickets {
  constructor(@Inject(Database) private readonly database: Database) {}

  get(actor: ActorContext, inboxId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      if (!(await inboxExists(tx, actor.workspaceId, inboxId))) throw notFound();
      return { data: view(await inboxSetting(tx, actor.workspaceId, inboxId)) };
    });
  }

  save(actor: ActorContext, inboxId: string, input: SaveInboxTicketSettingsInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      if (!can(caller, "inboxes.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
      const { workspaceId } = caller;
      if (!(await inboxExists(tx, workspaceId, inboxId))) throw notFound();
      const conflict = () => apiError(409, "VERSION_CONFLICT", "This setting changed since you loaded it. Reload and try again.");
      const current = await inboxSetting(tx, workspaceId, inboxId, true);
      if ((current?.version ?? 0) !== input.expectedVersion) throw conflict();
      const { enabled, defaultPriority, teamId } = input;
      const before = view(current);
      if (before.enabled === enabled && before.defaultPriority === defaultPriority && before.teamId === teamId) return { data: before };
      if (teamId && teamId !== before.teamId && !(await teamExists(tx, workspaceId, teamId))) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { teamId: "Choose a team." });
      }
      // Only turning it on sets the time: what came in while it was off gets no ticket.
      const values = { enabled, defaultPriority, teamId, enabledAt: enabled ? (current?.enabledAt ?? sql`statement_timestamp()`) : null };
      const [saved] = current
        ? await tx
            .update(ticketInboxes)
            .set({ ...values, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
            .where(and(eq(ticketInboxes.workspaceId, workspaceId), eq(ticketInboxes.inboxId, inboxId)))
            .returning()
        : await tx.insert(ticketInboxes).values({ ...values, workspaceId, inboxId }).onConflictDoNothing().returning();
      if (!saved) throw conflict();
      const after = view(saved);
      const changes = Object.fromEntries((["enabled", "defaultPriority", "teamId"] as const).filter((key) => before[key] !== after[key]).map((key) => [key, { old: before[key], new: after[key] }]));
      await append(tx, { type: "MEMBER", workspaceId, membershipId: caller.membershipId }, { action: "inbox.ticket-settings-changed", entityType: "inbox", entityId: inboxId, changes });
      return { data: after };
    });
  }
}

/** The stored setting, or nothing for an inbox nobody set up. With `lock` it stays until the unit of work ends. */
export async function inboxSetting(tx: Transaction, workspaceId: string, inboxId: string, lock = false): Promise<Row | undefined> {
  const query = tx.select().from(ticketInboxes).where(and(eq(ticketInboxes.workspaceId, workspaceId), eq(ticketInboxes.inboxId, inboxId)));
  const [row] = lock ? await query.for("update") : await query;
  return row;
}

const view = (row: Row | undefined) => ({ enabled: row?.enabled ?? false, defaultPriority: row?.defaultPriority ?? ("NORMAL" as const), teamId: row?.teamId ?? null, version: row?.version ?? 0 });
