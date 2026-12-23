import { quoteNumberSequences as sequences } from "@folio/database/schema/sales-operations";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import { workspaceDay } from "./calendar.js";

const DEFAULT_PREFIX = "Q-";
const format = (prefix: string, year: number, value: number) => `${prefix}${year}-${String(value).padStart(4, "0")}`;

/** The prefix in force: that of the latest year with a row, which a new year takes over. */
async function currentPrefix(tx: Transaction, workspaceId: string): Promise<string> {
  const [row] = await tx.select({ prefix: sequences.prefix }).from(sequences).where(eq(sequences.workspaceId, workspaceId)).orderBy(desc(sequences.year)).limit(1);
  return row?.prefix ?? DEFAULT_PREFIX;
}

/**
 * The next number of the workspace for the current year (BR-SOP-006). The sequence row stays locked until the caller's
 * unit of work ends, so quotes created at once wait for each other.
 */
export async function takeNumber(tx: Transaction, workspaceId: string, today: string): Promise<string> {
  const year = Number(today.slice(0, 4));
  const [row] = await tx
    .insert(sequences)
    .values({ workspaceId, year, nextValue: 2, prefix: await currentPrefix(tx, workspaceId) })
    .onConflictDoUpdate({ target: [sequences.workspaceId, sequences.year], set: { nextValue: sql`${sequences.nextValue} + 1` } })
    .returning({ next: sequences.nextValue, prefix: sequences.prefix });
  if (!row) throw new Error("A sequence upsert returns its row.");
  return format(row.prefix, year, row.next - 1);
}

/** How a workspace's quotes are numbered. */
@Injectable()
export class QuoteSettings {
  constructor(@Inject(Database) private readonly database: Database) {}

  get(actor: ActorContext) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => ({ data: await this.read(tx, actor.workspaceId) }));
  }

  /** A new prefix applies to numbers given from now on; existing quotes keep theirs. */
  update(actor: ActorContext, prefix: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      if (!can(caller, "workspace.settings.update")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
      const old = await currentPrefix(tx, actor.workspaceId);
      if (old !== prefix) {
        const year = Number((await workspaceDay(tx, actor.workspaceId)).today.slice(0, 4));
        await tx
          .insert(sequences)
          .values({ workspaceId: actor.workspaceId, year, prefix })
          .onConflictDoUpdate({ target: [sequences.workspaceId, sequences.year], set: { prefix } });
        await append(
          tx,
          { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId },
          { action: "workspace.quote-numbers-changed", entityType: "workspace", entityId: actor.workspaceId, changes: { quotePrefix: { old, new: prefix } } },
        );
      }
      return { data: await this.read(tx, actor.workspaceId) };
    });
  }

  private async read(tx: Transaction, workspaceId: string) {
    const year = Number((await workspaceDay(tx, workspaceId)).today.slice(0, 4));
    const prefix = await currentPrefix(tx, workspaceId);
    const [row] = await tx.select({ next: sequences.nextValue }).from(sequences).where(and(eq(sequences.workspaceId, workspaceId), eq(sequences.year, year)));
    return { prefix, nextNumber: format(prefix, year, row?.next ?? 1) };
  }
}
