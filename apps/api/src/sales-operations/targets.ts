import { targetCountMessage, type SetTargetInput, type TargetMetric, type UpdateTargetInput } from "@folio/contracts/sales-operations";
import { salesTargets } from "@folio/database/schema/sales-operations";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { wonByOwner } from "../sales/public.js";
import { MemberDirectory, assertActiveMember, can, ledTeams, memberScope, membersOfTeam, resolveActor, teamExists, teamNames, type ActorContext } from "../tenancy/public.js";
import { workspaceDay } from "./calendar.js";
import { decimal, scaled } from "./money.js";
import type { SalesTarget, SalesTargetPeriod } from "./types.js";

type Row = typeof salesTargets.$inferSelect;
type Subject = Pick<Row, "subjectMembershipId" | "subjectTeamId">;
interface Measured {
  row: Row;
  attained: string;
  manageable: boolean;
  teamName: string | null;
}

const outOfReach = () => apiError(403, "FORBIDDEN", "You can only set targets for the teams you manage and their members.");
const refusedField = (field: string, message: string) => apiError(400, "INVALID_INPUT", message, { [field]: message });
const targetExists = () => {
  const message = "There is already a target for this. Change that one instead.";
  return apiError(409, "TARGET_EXISTS", message, { subjectId: message });
};

/** The unique indexes decide, also between two requests at once: the loser hears 409. */
async function guardTarget<T>(write: PromiseLike<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    const { code, constraint } = (error as { cause?: { code?: string; constraint?: string } }).cause ?? {};
    if (code === "23505" && (constraint === "sales_targets_member" || constraint === "sales_targets_team")) throw targetExists();
    throw error;
  }
}

/** The first and last day of `2026-Q4` or `2026-12`. */
function periodDays(period: string): { kind: "MONTH" | "QUARTER"; from: string; to: string } {
  const year = Number(period.slice(0, 4));
  const quarter = period[5] === "Q";
  const month = quarter ? (Number(period[6]) - 1) * 3 : Number(period.slice(5)) - 1;
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  // Day 0 is the last day of the month before.
  return { kind: quarter ? "QUARTER" : "MONTH", from: day(Date.UTC(year, month, 1)), to: day(Date.UTC(year, month + (quarter ? 3 : 1), 0)) };
}
const quarterOf = (day: string) => `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
const periodOf = (row: Row) => (row.periodKind === "QUARTER" ? quarterOf(row.periodStart) : row.periodStart.slice(0, 7));

/** A stored goal: money with 2 decimals, deals as a whole number. */
const shown = (metric: TargetMetric, amount: string) => (metric === "WON_COUNT" ? (amount.split(".")[0] ?? amount) : amount);
/** For the audit log, under a name that says whether it is money or a number of deals. */
const goal = (metric: TargetMetric, value: unknown) => (metric === "WON_COUNT" ? { targetDeals: value } : { targetAmount: value });

/**
 * Sales targets and how far along they are (BR-SOP-011). What was won is computed from the deals at every read, by who
 * owns them and who is in the team at that moment. Every change writes its audit entry in the same transaction.
 */
@Injectable()
export class Targets {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  /** The targets of one period the caller may see: their own, a Manager's teams and members, all for an Owner or Admin. */
  async list(actor: ActorContext, wanted: string | undefined): Promise<{ data: SalesTargetPeriod }> {
    const { period, days, measured } = await this.run(actor, async (tx) => {
      const period = wanted ?? quarterOf((await workspaceDay(tx, actor.workspaceId)).today);
      const days = periodDays(period);
      const rows = await tx
        .select()
        .from(salesTargets)
        .where(and(eq(salesTargets.workspaceId, actor.workspaceId), eq(salesTargets.periodKind, days.kind), eq(salesTargets.periodStart, days.from)));
      const reach = await this.reach(tx, actor);
      return { period, days, measured: await this.measure(tx, actor, rows.filter(reach.sees), reach.manages) };
    });
    return { data: { period, from: days.from, to: days.to, targets: await this.views(actor, measured) } };
  }

  async set(actor: ActorContext, input: SetTargetInput) {
    const measured = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const { manages } = await this.reach(tx, caller);
      const subject: Subject = {
        subjectMembershipId: input.subjectType === "MEMBER" ? input.subjectId : null,
        subjectTeamId: input.subjectType === "TEAM" ? input.subjectId : null,
      };
      if (!manages(subject)) throw outOfReach();
      if (input.subjectType === "MEMBER") await assertActiveMember(tx, caller, input.subjectId);
      else if (!(await teamExists(tx, caller.workspaceId, input.subjectId))) throw refusedField("subjectId", "Choose a team of this workspace.");
      const { kind, from } = periodDays(input.period);
      const [row] = await guardTarget(
        tx
          .insert(salesTargets)
          .values({
            workspaceId: caller.workspaceId,
            ...subject,
            periodKind: kind,
            periodStart: from,
            metric: input.metric,
            amount: input.amount,
            createdByMembershipId: caller.membershipId,
          })
          .returning(),
      );
      if (!row) throw new Error("Insert returned no row.");
      await this.audit(tx, caller, "target.set", row, shown(row.metric, row.amount));
      return this.measure(tx, caller, [row], manages);
    });
    return this.single(actor, measured);
  }

  async update(actor: ActorContext, targetId: string, input: UpdateTargetInput) {
    const measured = await this.run(actor, async (tx) => {
      const { caller, row, manages } = await this.lock(tx, actor, targetId, input.expectedVersion);
      if (row.metric === "WON_COUNT" && input.amount.includes(".")) throw refusedField("amount", targetCountMessage);
      const amount = decimal(scaled(input.amount, 2), 2);
      if (amount === row.amount) return this.measure(tx, caller, [row], manages);
      const [saved] = await tx
        .update(salesTargets)
        .set({ amount, version: row.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(salesTargets.workspaceId, row.workspaceId), eq(salesTargets.id, row.id)))
        .returning();
      if (!saved) throw new Error("A locked target can be updated.");
      await this.audit(tx, caller, "target.set", saved, { old: shown(row.metric, row.amount), new: shown(row.metric, saved.amount) });
      return this.measure(tx, caller, [saved], manages);
    });
    return this.single(actor, measured);
  }

  async remove(actor: ActorContext, targetId: string, expectedVersion: number) {
    await this.run(actor, async (tx) => {
      const { caller, row } = await this.lock(tx, actor, targetId, expectedVersion);
      await tx.delete(salesTargets).where(and(eq(salesTargets.workspaceId, row.workspaceId), eq(salesTargets.id, row.id)));
      await this.audit(tx, caller, "target.removed", row, shown(row.metric, row.amount));
    });
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  /** Re-reads the caller in this transaction, so a member demoted since the request began acts with current rights. */
  private async manager(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "targets.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
    return caller;
  }

  /** Whose targets the actor sees and whose they set. A Manager who manages no team sets nobody's, not even their own. */
  private async reach(tx: Transaction, actor: ActorContext) {
    const teams = await ledTeams(tx, actor, "targets.manage");
    const people = await memberScope(tx, actor, "targets.manage");
    const manages = ({ subjectMembershipId: member, subjectTeamId: team }: Subject) =>
      teams.all || (team !== null && teams.ids.has(team)) || (member !== null && teams.ids.size > 0 && people.allows(member));
    return { manages, sees: (subject: Subject) => subject.subjectMembershipId === actor.membershipId || manages(subject) };
  }

  /** The target, locked: 404 when the caller cannot see it, 403 when it is not theirs to set, 409 when it changed. */
  private async lock(tx: Transaction, actor: ActorContext, targetId: string, expectedVersion: number) {
    const caller = await this.manager(tx, actor);
    const { sees, manages } = await this.reach(tx, caller);
    const [row] = await tx
      .select()
      .from(salesTargets)
      .where(and(eq(salesTargets.workspaceId, caller.workspaceId), eq(salesTargets.id, targetId)))
      .for("update");
    if (!row || !sees(row)) throw notFound();
    if (!manages(row)) throw outOfReach();
    if (row.version !== expectedVersion) throw apiError(409, "VERSION_CONFLICT", "This target changed since you loaded it. Reload and try again.");
    return { caller, row, manages };
  }

  /** Adds what was won so far. All rows are of one period. */
  private async measure(tx: Transaction, actor: ActorContext, rows: readonly Row[], manages: (row: Row) => boolean): Promise<Measured[]> {
    const [first] = rows;
    if (!first) return [];
    const teamIds = [...new Set(rows.flatMap((row) => row.subjectTeamId ?? []))];
    const names = await teamNames(tx, actor.workspaceId, teamIds);
    const membersOf = new Map<string, string[]>();
    for (const teamId of teamIds) membersOf.set(teamId, await membersOfTeam(tx, actor.workspaceId, teamId));
    const people = (row: Row) => (row.subjectTeamId ? (membersOf.get(row.subjectTeamId) ?? []) : [row.subjectMembershipId ?? []].flat());
    const won = await wonByOwner(tx, actor.workspaceId, [...new Set(rows.flatMap(people))], periodDays(periodOf(first)));
    return rows.map((row) => {
      const parts = people(row).flatMap((member) => won.get(member) ?? []);
      const attained =
        row.metric === "WON_COUNT"
          ? String(parts.reduce((sum, part) => sum + part.count, 0))
          : decimal(parts.reduce((sum, part) => sum + scaled(part.value, 2), 0n), 2);
      return { row, attained, manageable: manages(row), teamName: row.subjectTeamId ? (names.get(row.subjectTeamId) ?? null) : null };
    });
  }

  /** Members by name, then teams by name; won value before the number of deals. */
  private async views(actor: ActorContext, measured: readonly Measured[]): Promise<SalesTarget[]> {
    const people = await this.members.describeMembers(actor, measured.flatMap(({ row }) => row.subjectMembershipId ?? []));
    const views = measured.map(({ row, attained, manageable, teamName }): SalesTarget => ({
      id: row.id,
      subjectType: row.subjectTeamId ? "TEAM" : "MEMBER",
      subjectId: row.subjectTeamId ?? row.subjectMembershipId ?? "",
      subjectName: (row.subjectMembershipId ? people.get(row.subjectMembershipId)?.name : teamName) ?? "Unknown",
      period: periodOf(row),
      metric: row.metric,
      amount: shown(row.metric, row.amount),
      attained,
      manageable,
      version: row.version,
    }));
    const compare = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
    return views.sort(
      (a, b) => compare(a.subjectType, b.subjectType) || compare(a.subjectName, b.subjectName) || compare(a.subjectId, b.subjectId) || compare(b.metric, a.metric),
    );
  }

  private async single(actor: ActorContext, measured: readonly Measured[]) {
    const [data] = await this.views(actor, measured);
    if (!data) throw new Error("A target that was saved can be shown.");
    return { data };
  }

  private audit(tx: Transaction, caller: ActorContext, action: string, row: Row, value: unknown) {
    const subject = row.subjectTeamId ? { teamId: row.subjectTeamId } : { membershipId: row.subjectMembershipId };
    return append(
      tx,
      { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId },
      { action, entityType: "target", entityId: row.id, changes: { ...subject, period: periodOf(row), ...goal(row.metric, value) } },
    );
  }
}
