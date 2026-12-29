import type { OperatorAnnouncementAudience, OperatorAnnouncementFields, OperatorAnnouncementPage, OperatorAnnouncementPublish, OperatorAnnouncementReach, OperatorAnnouncementStatus, OperatorAnnouncementUpdate } from "@folio/contracts/operator-console";
import { announcements, operatorBusinesses as businesses, operatorPlans as plans, operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { OperatorDatabase, apiError, notFound, textMatch, type Transaction } from "../platform/public.js";
import type { OperatorAnnouncement, OperatorAnnouncementDetail, OperatorAnnouncementTarget } from "./announcements-types.js";
import { featureHistory } from "./feature-history.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

const now = sql`statement_timestamp()`;
const scheduled = sql`(${announcements.state} = 'PUBLISHED' and ${announcements.startsAt} > ${now})`;
const status = sql<OperatorAnnouncementStatus>`case when ${scheduled} then 'SCHEDULED' else ${announcements.state} end`;
const ended = sql<boolean>`(${announcements.state} = 'PUBLISHED' and ${announcements.endsAt} is not null and ${announcements.endsAt} <= ${now})`;
const columns = {
  id: announcements.id, title: announcements.title, message: announcements.message, priority: announcements.priority, audience: announcements.audience, audienceIds: announcements.audienceIds,
  startsAt: announcements.startsAt, endsAt: announcements.endsAt, version: announcements.version, createdBy: announcements.createdBy, createdAt: announcements.createdAt, updatedAt: announcements.updatedAt, status, ended,
};
type Row = Pick<typeof announcements.$inferSelect, "id" | "title" | "message" | "priority" | "audience" | "audienceIds" | "startsAt" | "endsAt" | "version" | "createdBy" | "createdAt" | "updatedAt"> & { status: OperatorAnnouncementStatus; ended: boolean };

const iso = (time: Date | null) => time?.toISOString() ?? null;
const summary = (row: Row): OperatorAnnouncement => ({
  id: row.id, title: row.title, message: row.message, priority: row.priority, audience: row.audience, chosen: row.audienceIds.length, status: row.status, ended: row.ended,
  startsAt: iso(row.startsAt), endsAt: iso(row.endsAt), version: row.version,
});

function order(sort: OperatorAnnouncementPage["sort"]): SQL[] {
  const direction = sort.startsWith("-") ? sql`desc` : sql`asc`;
  const orders = {
    title: sql`lower(${announcements.title})`,
    priority: sql`array_position(array['INFO', 'IMPORTANT', 'CRITICAL'], ${announcements.priority})`,
    status: sql`array_position(array['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'], ${status})`,
    start: sql`${announcements.startsAt}`,
    end: sql`${announcements.endsAt}`,
  };
  // Drafts without a start come first among the latest, where they are looked for.
  return [sql`${orders[sort.replace("-", "") as keyof typeof orders]} ${direction}`, sql`${announcements.createdAt} desc`, asc(announcements.id)];
}

interface Audience {
  audience: OperatorAnnouncementAudience;
  audienceIds: readonly string[];
}
/** The businesses whose members see it: those the policy on the table lets it through for, without the suspended ones. */
const reached = ({ audience, audienceIds }: Audience): SQL | undefined =>
  and(eq(businesses.status, "ACTIVE"), audience === "ALL" ? undefined : audience === "PLANS" ? inArray(businesses.planCode, [...audienceIds]) : inArray(businesses.id, [...audienceIds]));
async function reachOf(tx: Transaction, audience: Audience): Promise<number> {
  const [found] = await tx.select({ total: sql<number>`count(*)::int` }).from(businesses).where(reached(audience));
  return found?.total ?? 0;
}

/** Those that can be chosen; one that is gone or about to be erased is not among them. */
async function known(tx: Transaction, { audience, audienceIds }: Audience): Promise<Map<string, string>> {
  if (audience === "ALL" || audienceIds.length === 0) return new Map();
  const rows =
    audience === "PLANS"
      ? await tx.select({ id: plans.code, name: plans.name }).from(plans).where(and(inArray(plans.code, [...audienceIds]), ne(plans.status, "DRAFT")))
      : await tx.select({ id: businesses.id, name: businesses.name }).from(businesses).where(and(inArray(businesses.id, [...audienceIds]), ne(businesses.status, "ERASING")));
  return new Map(rows.map(({ id, name }) => [id, name]));
}
async function assertKnown(tx: Transaction, audience: Audience): Promise<void> {
  if ((await known(tx, audience)).size === audience.audienceIds.length) return;
  if (audience.audience === "PLANS") throw apiError(409, "PLAN_NOT_FOUND", "A chosen plan does not exist or was never published.", { audienceIds: "Choose other plans." });
  throw apiError(409, "BUSINESS_NOT_FOUND", "A chosen business is gone or about to be erased.", { audienceIds: "Remove the businesses that are gone." });
}

/** Reads the row for a change; `version` is what the caller saw. */
async function locked(tx: Transaction, id: string, version: number): Promise<Row> {
  const [row] = await tx.select(columns).from(announcements).where(eq(announcements.id, id)).for("update");
  if (!row) throw notFound();
  if (row.version !== version) throw apiError(409, "VERSION_CONFLICT", "This announcement was changed meanwhile. Reload the page and try again.");
  return row;
}
const isArchived = () => apiError(409, "ANNOUNCEMENT_ARCHIVED", "This announcement is archived.");
const isPublished = () => apiError(409, "ANNOUNCEMENT_PUBLISHED", "This announcement is published. It can only be archived.");

const loggedFields = ["title", "message", "priority", "audience", "audienceIds", "startsAt", "endsAt"] as const;
type Logged = Pick<OperatorAnnouncementFields, (typeof loggedFields)[number]>;
/** For the log: only what is different. */
function difference(from: Logged, to: Logged) {
  const [before, after]: [Record<string, unknown>, Record<string, unknown>] = [{}, {}];
  for (const field of loggedFields) {
    const [a, b] = field === "audienceIds" ? [[...from.audienceIds].sort(), [...to.audienceIds].sort()] : [from[field], to[field]];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    before[field] = a;
    after[field] = b;
  }
  return { before, after };
}

/**
 * Messages of Folio to the members of the CRM (BR-OPS-034). A published one appears and goes by its times: no job
 * switches it, and the policy on the table decides who sees it.
 */
@Injectable()
export class Announcements {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(filter: OperatorAnnouncementPage) {
    const { limit, offset } = pageOf(filter);
    return this.console.run(async (tx) => {
      const where = and(
        filter.search ? textMatch(filter.search, [sql`${announcements.title}`, sql`${announcements.message}`]).contains : undefined,
        filter.status ? inArray(status, filter.status) : undefined,
        filter.priority ? inArray(announcements.priority, filter.priority) : undefined,
      );
      const counted = await countRows(tx, announcements, where);
      const rows = await tx.select(columns).from(announcements).where(where).orderBy(...order(filter.sort)).limit(limit).offset(offset);
      return { data: rows.map(summary), ...counted };
    });
  }

  /** Every plan that customers have or could have had. */
  plans() {
    return this.console.run(async (tx) => ({ data: await tx.select({ code: plans.code, name: plans.name }).from(plans).where(ne(plans.status, "DRAFT")).orderBy(asc(plans.name), asc(plans.code)) }));
  }

  reach(audience: OperatorAnnouncementReach) {
    return this.console.run(async (tx) => ({ data: { businesses: await reachOf(tx, audience) } }));
  }

  get(id: string): Promise<{ data: OperatorAnnouncementDetail }> {
    return this.console.run(async (tx) => {
      const [row] = await tx.select(columns).from(announcements).where(eq(announcements.id, id));
      if (!row) throw notFound();
      const names = await known(tx, row);
      const targets: OperatorAnnouncementTarget[] = row.audienceIds
        .map((target) => ({ id: target, name: names.get(target) ?? null }))
        .sort((a, b) => (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.id.localeCompare(b.id));
      const [author] = await tx.select({ name: operators.name }).from(operators).where(eq(operators.id, row.createdBy));
      return {
        data: {
          ...summary(row), targets, reach: await reachOf(tx, row), createdBy: author?.name ?? "", createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
          history: await featureHistory(tx, "announcement", id),
        },
      };
    });
  }

  async create(fields: OperatorAnnouncementFields, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "announcement.create" };
    const { id } = await this.log.attempt({ ...entry, details: { title: fields.title } }, () =>
      this.console.run(async (tx) => {
        await assertKnown(tx, fields);
        const [row] = await tx.insert(announcements).values({ ...fields, createdBy: actor.id }).returning({ id: announcements.id });
        if (!row) throw new Error("The announcement was not stored.");
        await writeLog(tx, "SUCCESS", { ...entry, resource: { type: "announcement", id: row.id, label: fields.title }, after: { ...fields } });
        return row;
      }),
    );
    return this.get(id);
  }

  /** A scheduled one becomes a draft again, so that nothing goes out that nobody has looked at. */
  async update(id: string, { version, ...fields }: OperatorAnnouncementUpdate, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "announcement.update" }, async (tx, row) => {
      if (row.status === "ARCHIVED") throw isArchived();
      if (row.status === "PUBLISHED") throw isPublished();
      await assertKnown(tx, fields);
      await tx.update(announcements).set({ ...fields, state: "DRAFT", version: version + 1 }).where(eq(announcements.id, id));
      const { before, after } = difference(row, fields);
      return row.status === "SCHEDULED" ? { before: { ...before, status: "SCHEDULED" }, after: { ...after, status: "DRAFT" } } : { before, after };
    });
  }

  async publish(id: string, { version, timing }: OperatorAnnouncementPublish, actor: OperatorContext, source: Source) {
    const later = timing === "SCHEDULED";
    return this.change(id, version, { actor, source, action: later ? "announcement.schedule" : "announcement.publish" }, async (tx, row) => {
      if (row.status === "ARCHIVED") throw isArchived();
      if (row.status === "PUBLISHED") throw isPublished();
      if (later && row.status === "SCHEDULED") throw apiError(409, "NOTHING_CHANGED", "This announcement is already scheduled.");
      await assertKnown(tx, row);
      const { rows } = await tx.execute<{ startPassed: boolean; endPassed: boolean }>(sql`
        select coalesce(${iso(row.startsAt)}::timestamptz <= ${now}, true) as "startPassed", coalesce(${iso(row.endsAt)}::timestamptz <= ${now}, false) as "endPassed"`);
      if (later && rows[0]?.startPassed) throw apiError(409, "START_PASSED", "The start has passed. Choose a later one, or publish now.", { startsAt: "Choose a time in the future." });
      if (rows[0]?.endPassed) throw apiError(409, "END_PASSED", "The end has passed, so nobody would see it.", { endsAt: "Choose a time in the future." });
      await tx.update(announcements).set({ state: "PUBLISHED", ...(!later && { startsAt: now }), version: version + 1 }).where(eq(announcements.id, id));
      return { before: { status: row.status }, after: { status: later ? "SCHEDULED" : "PUBLISHED", businesses: await reachOf(tx, row), ...(later && { startsAt: iso(row.startsAt) }) } };
    });
  }

  async archive(id: string, version: number, actor: OperatorContext, source: Source) {
    return this.change(id, version, { actor, source, action: "announcement.archive" }, async (tx, row) => {
      if (row.status === "ARCHIVED") throw isArchived();
      await tx.update(announcements).set({ state: "ARCHIVED", version: version + 1 }).where(eq(announcements.id, id));
      return { before: { status: row.status }, after: { status: "ARCHIVED" } };
    });
  }

  /** Makes a change and its log entry together; what was refused or broke is logged as such. */
  private async change(id: string, version: number, facts: Pick<LogEntry, "actor" | "source" | "action">, work: (tx: Transaction, row: Row) => Promise<Required<Pick<LogEntry, "before" | "after">>>): Promise<{ data: OperatorAnnouncementDetail }> {
    const { data } = await this.get(id);
    const entry: LogEntry = { ...facts, resource: { type: "announcement", id, label: data.title } };
    await this.log.attempt(entry, () => this.console.run(async (tx) => writeLog(tx, "SUCCESS", { ...entry, ...(await work(tx, await locked(tx, id, version))) })));
    return this.get(id);
  }
}
