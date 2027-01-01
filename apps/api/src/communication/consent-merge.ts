import type { ConsentChannel, ConsentSource, ConsentStatus } from "@folio/contracts/communication";
import { channelConsentEvents as events, channelConsents as consents } from "@folio/database/schema/communication";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { MergeParticipants, type MergeMove, type MergeParticipant, type MergeTarget } from "../customers/public.js";
import { Participants, type Transaction } from "../platform/public.js";
import { takesOver } from "./consent-rules.js";

/** A merged contact's consent and its history go to the survivor (Customers BR-CUS-024); where both answered, a "no" wins. */
@Injectable()
export class ConsentMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    for (const impl of [history, states]) this.participants.register(MergeParticipants, { name: impl.name, impl });
  }
}

/** A survivor's own state at the merge, for undo. Without `before`, the merge left it as it was. */
interface Compared {
  rowId: string;
  version: number;
  before: { status: ConsentStatus; source: ConsentSource; changedByMembershipId: string | null; changedAt: string } | null;
}
const comparedOf = (move: MergeMove) => (move.detail?.compared ?? null) as Compared | null;
const one = (target: MergeTarget, id: string) => and(eq(consents.workspaceId, target.workspaceId), eq(consents.id, id));
const now = sql`date_trunc('milliseconds', clock_timestamp())`;

/** The survivor's state changes because of a merge or its undo; the history says so, since it is only ever added to. */
const record = (tx: Transaction, target: MergeTarget, { channel, status }: Pick<typeof consents.$inferSelect, "channel" | "status">) =>
  tx.insert(events).values({ workspaceId: target.workspaceId, contactId: target.survivorId, channel, status, source: "MERGE", changedAt: now });

async function ownOf(tx: Transaction, target: MergeTarget, channel: ConsentChannel) {
  const [own] = await tx
    .select()
    .from(consents)
    .where(and(eq(consents.workspaceId, target.workspaceId), eq(consents.contactId, target.survivorId), eq(consents.channel, channel)))
    .for("update");
  return own;
}

/** Gives the survivor the other contact's state. False when the survivor's own first answer came at the same moment. */
async function move(tx: Transaction, target: MergeTarget, row: typeof consents.$inferSelect): Promise<boolean> {
  try {
    // A savepoint: the refused update would otherwise end the merge's transaction as well.
    await tx.transaction((step) => step.update(consents).set({ contactId: target.survivorId, version: row.version + 1 }).where(one(target, row.id)));
    return true;
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") return false;
    throw error;
  }
}

const states: MergeParticipant = {
  name: "communication.contact-consents",
  entity: "CONTACT",
  records: "CONSENTS",
  async count(tx, target) {
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(consents)
      .where(and(eq(consents.workspaceId, target.workspaceId), eq(consents.contactId, target.loserId)));
    return row?.count ?? 0;
  },
  async repoint(tx, target, cursor, limit) {
    const rows = await tx
      .select()
      .from(consents)
      .where(and(eq(consents.workspaceId, target.workspaceId), eq(consents.contactId, target.loserId), cursor ? gt(consents.id, cursor) : undefined))
      .orderBy(asc(consents.id))
      .limit(limit)
      .for("update");
    const moved: MergeMove[] = [];
    for (const row of rows) {
      let own = await ownOf(tx, target, row.channel);
      if (!own) {
        if (await move(tx, target, row)) {
          moved.push({ rowId: row.id, version: row.version + 1, detail: null });
          continue;
        }
        own = await ownOf(tx, target, row.channel);
        // A consent is never deleted, so the one that was in the way is there.
        if (!own) throw new Error("The survivor's consent is missing.");
      }
      // Both have one: the survivor's stays and may take the stricter state; the other keeps its place for undo.
      let compared: Compared = { rowId: own.id, version: own.version, before: null };
      if (takesOver(row.status, own.status)) {
        const { status, source, changedByMembershipId } = own;
        compared = { rowId: own.id, version: own.version + 1, before: { status, source, changedByMembershipId, changedAt: own.changedAt.toISOString() } };
        await tx.update(consents).set({ status: row.status, source: "MERGE", changedByMembershipId: null, changedAt: now, version: compared.version }).where(one(target, own.id));
        await record(tx, target, row);
      }
      moved.push({ rowId: row.id, version: row.version, detail: { compared } });
    }
    return { moved, next: rows.length < limit ? null : (rows.at(-1)?.id ?? null) };
  },
  /** Also when the merge changed nothing: what the person said since was said to the survivor, and undo would lose it. */
  async unchanged(tx, target, moves) {
    for (const move of moves) {
      const compared = comparedOf(move);
      const [row] = await tx.select({ version: consents.version, contactId: consents.contactId }).from(consents).where(one(target, compared?.rowId ?? move.rowId)).for("update");
      if (row?.contactId !== target.survivorId || row.version !== (compared?.version ?? move.version)) return false;
    }
    return true;
  },
  async restore(tx, target, moves) {
    for (const move of moves) {
      const compared = comparedOf(move);
      if (!compared) {
        await tx.update(consents).set({ contactId: target.loserId, version: sql`${consents.version} + 1` }).where(one(target, move.rowId));
      } else if (compared.before) {
        const { changedAt, ...before } = compared.before;
        const [own] = await tx
          .update(consents)
          .set({ ...before, changedAt: new Date(changedAt), version: compared.version + 1 })
          .where(one(target, compared.rowId))
          .returning({ channel: consents.channel, status: consents.status });
        if (own) await record(tx, target, own);
      }
    }
  },
};

const pointing = (target: MergeTarget, contactId: string) => and(eq(events.workspaceId, target.workspaceId), eq(events.contactId, contactId));
/** How many entries undo moves at once. */
const CHUNK = 1000;

const history: MergeParticipant = {
  name: "communication.contact-consent-history",
  entity: "CONTACT",
  records: "CONSENTS",
  async count(tx, target) {
    const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(events).where(pointing(target, target.loserId));
    return row?.count ?? 0;
  },
  async repoint(tx, target, cursor, limit) {
    const rows = await tx
      .select({ id: events.id })
      .from(events)
      .where(and(pointing(target, target.loserId), cursor ? gt(events.id, cursor) : undefined))
      .orderBy(asc(events.id))
      .limit(limit);
    const ids = rows.map((row) => row.id);
    if (ids.length) await tx.update(events).set({ contactId: target.survivorId }).where(and(pointing(target, target.loserId), inArray(events.id, ids)));
    return { moved: ids.map((rowId) => ({ rowId, version: null })), next: ids.length < limit ? null : (ids.at(-1) ?? null) };
  },
  /** An entry never changes, and only another merge could move it, which changes the survivor itself. */
  unchanged: async () => true,
  async restore(tx, target, moves) {
    for (let from = 0; from < moves.length; from += CHUNK) {
      const ids = moves.slice(from, from + CHUNK).map((move) => move.rowId);
      await tx.update(events).set({ contactId: target.loserId }).where(and(pointing(target, target.survivorId), inArray(events.id, ids)));
    }
  },
};
