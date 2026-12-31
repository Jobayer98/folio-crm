import { type DenySupportAccessInput as Denial, type ListSupportAccessQuery, accessNumber, denySupportAccessInput, listSupportAccessQuery, supportNumber } from "@folio/contracts/support";
import { supportAccessRequests as requests, supportAccessViews as views, supportRequests as tickets } from "@folio/database/schema/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Injectable, Post, Req, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { type SQL, and, desc, eq, gt, inArray, not, sql } from "drizzle-orm";
import type { Request } from "express";
import { append } from "../audit/public.js";
import { Database, apiError, commandOperation, errors, noQuery, notFound, outbox, pathId, readOperation, uuidParam, type Transaction } from "../platform/public.js";
import { MemberDirectory, RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf, can, reconfirmActor, resolveActor, type ActorContext } from "../tenancy/public.js";
import { type AccessStep, endOf, openUntil, stateAt } from "./access-rules.js";
import { DenySupportAccessInput, type SupportAccess, SupportAccessListResponse, SupportAccessResponse } from "./access-types.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { parse } from "./requests.js";
import { VIEWS_SHOWN, accessDecided, assertStep } from "./support-access.js";

/** What the CRM's role may read of a request. Which account asked is not among it. */
const columns = {
  id: requests.id, workspaceId: requests.workspaceId, number: requests.number, supportRequestId: requests.supportRequestId, operatorName: requests.operatorName, scopes: requests.scopes,
  hours: requests.hours, reason: requests.reason, state: requests.state, expiresAt: requests.expiresAt, decidedBy: requests.decidedBy, decidedAt: requests.decidedAt, denialNote: requests.denialNote,
  endedAt: requests.endedAt, endedByMembershipId: requests.endedByMembershipId, createdAt: requests.createdAt,
};
type Row = { [Key in keyof typeof columns]: (typeof requests.$inferSelect)[Key] };
const PAGE = 25;
const FILTER = "support-access";
const audited = { approve: "support-access.approved", deny: "support-access.denied", end: "support-access.ended" } as const;

/**
 * The Owner's side of support access (BR-OPS-040): who at Folio asks, why, for what and how long; the decision; the end;
 * and what was opened. Only Owners see or decide it, and the table's policy says the same.
 */
@Injectable()
export class MemberAccess {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
  ) {}

  async list(actor: ActorContext, query: ListSupportAccessQuery): Promise<SupportAccessListResponse> {
    const limit = query.limit ?? PAGE;
    const now = new Date();
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, FILTER) : undefined;
    const isOpen = and(inArray(requests.state, ["PENDING_APPROVAL", "ACTIVE"]), gt(requests.expiresAt, now)) as SQL;
    return this.run(actor, async (tx, reader) => {
      const own = eq(requests.workspaceId, reader.workspaceId);
      const open = await tx.select(columns).from(requests).where(and(own, isOpen)).orderBy(desc(requests.createdAt), desc(requests.id));
      const rows = await tx
        .select({ ...columns, position: microseconds(requests.createdAt) })
        .from(requests)
        .where(and(own, not(isOpen), position ? sql`(${requests.createdAt}, ${requests.id}) < (${position.at}::timestamptz, ${position.id}::uuid)` : undefined))
        .orderBy(desc(requests.createdAt), desc(requests.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const show = await this.shown(tx, reader, [...open, ...page], now);
      return { open: open.map(show), data: page.map(show), nextCursor: rows.length > limit && last ? encodeCursor(reader.workspaceId, FILTER, { at: last.position, id: last.id }) : null };
    });
  }

  /** The time that was asked for starts now. */
  approve(actor: ActorContext, id: string) {
    return this.decide(actor, id, "approve", (row, { membershipId }, now) => ({ state: "ACTIVE", decidedBy: membershipId, decidedAt: now, expiresAt: openUntil(now, row.hours) }));
  }

  deny(actor: ActorContext, id: string, { note }: Denial) {
    return this.decide(actor, id, "deny", (_row, { membershipId }, now) => ({ state: "DENIED", decidedBy: membershipId, decidedAt: now, denialNote: note ?? null }));
  }

  /** The operator's next request is refused. */
  end(actor: ActorContext, id: string) {
    return this.decide(actor, id, "end", (_row, { membershipId }, now) => ({ state: "REVOKED", endedAt: now, endedByMembershipId: membershipId }));
  }

  private async decide(
    actor: ActorContext,
    id: string,
    step: Exclude<AccessStep, "withdraw">,
    change: (row: Row, owner: ActorContext, now: Date) => Partial<typeof requests.$inferInsert>,
  ): Promise<SupportAccessResponse> {
    return this.run(actor, async (tx, reader) => {
      const which = and(eq(requests.workspaceId, reader.workspaceId), eq(requests.id, id));
      const [row] = await tx.select(columns).from(requests).where(which).for("update");
      if (!row) throw notFound();
      // The role was read before the lock; whoever lost it meanwhile decides nothing.
      const owner = await reconfirmActor(tx, reader);
      if (!can(owner, "support.access.decide")) throw apiError(403, "FORBIDDEN", "Only an Owner can decide this.");
      const now = new Date();
      assertStep(step, row, now);
      const values = change(row, owner, now);
      // The table's policy looks at the role once more. Without a row nothing was decided, so nothing may say that it was.
      const [stored] = await tx.update(requests).set({ ...values, version: sql`${requests.version} + 1` }).where(which).returning({ id: requests.id });
      if (!stored) throw notFound();
      await append(tx, { type: "MEMBER", workspaceId: owner.workspaceId, membershipId: owner.membershipId }, {
        action: audited[step],
        entityType: "support-access",
        entityId: id,
        changes: { number: accessNumber(row.number), operatorName: row.operatorName, scopes: row.scopes, hours: row.hours },
      });
      if (step !== "end") await outbox.add(tx, { ...accessDecided, payload: { requestId: id, decision: step === "approve" ? "ACTIVE" : "DENIED" }, actorMembershipId: owner.membershipId });
      const show = await this.shown(tx, owner, [{ ...row, ...(values as Partial<Row>) }], now);
      return { data: show({ ...row, ...(values as Partial<Row>) }) };
    });
  }

  /** What the rows need besides themselves: names of members, numbers of tickets and what was opened. */
  private async shown(tx: Transaction, reader: ActorContext, rows: readonly Row[], now: Date): Promise<(row: Row) => SupportAccess> {
    const ids = rows.map(({ id }) => id);
    const linked = rows.flatMap(({ supportRequestId }) => supportRequestId ?? []);
    const names = await this.members.describeMembers(reader, rows.flatMap(({ decidedBy, endedByMembershipId }) => [decidedBy, endedByMembershipId]).filter((id) => id !== null));
    const numbers = new Map(linked.length ? (await tx.select({ id: tickets.id, number: tickets.number }).from(tickets).where(and(eq(tickets.workspaceId, reader.workspaceId), inArray(tickets.id, linked)))).map(({ id, number }) => [id, number]) : []);
    // Counted for each part by itself, so that opening one part often cannot hide that another was opened.
    const place = sql<number>`row_number() over (partition by ${views.requestId}, ${views.scope} order by ${views.viewedAt} desc, ${views.id} desc)`.as("place");
    const counted = tx
      .select({ requestId: views.requestId, scope: views.scope, viewedAt: views.viewedAt, place, total: sql<number>`(count(*) over (partition by ${views.requestId}))::int`.as("total") })
      .from(views)
      .where(and(eq(views.workspaceId, reader.workspaceId), inArray(views.requestId, ids)))
      .as("counted");
    const seen = ids.length ? await tx.select().from(counted).where(sql`${counted.place} <= ${VIEWS_SHOWN}`).orderBy(desc(counted.viewedAt), counted.scope, counted.place) : [];
    const nameOf = (id: string | null) => (id ? (names.get(id)?.name ?? "Unknown member") : null);
    return (row) => {
      const own = seen.filter(({ requestId }) => requestId === row.id);
      const ticket = row.supportRequestId ? numbers.get(row.supportRequestId) : undefined;
      return {
        id: row.id, number: accessNumber(row.number), operatorName: row.operatorName, reason: row.reason, scopes: row.scopes, hours: row.hours, state: stateAt(row, now),
        ticket: row.supportRequestId && ticket !== undefined ? { id: row.supportRequestId, number: supportNumber(ticket) } : null,
        createdAt: row.createdAt.toISOString(), endsAt: endOf(row).toISOString(),
        decidedBy: nameOf(row.decidedBy), decidedAt: row.decidedAt?.toISOString() ?? null, denialNote: row.denialNote,
        endedBy: nameOf(row.endedByMembershipId), endedAt: row.endedAt?.toISOString() ?? null,
        views: own.map(({ scope, viewedAt }) => ({ scope, viewedAt: viewedAt.toISOString() })), viewCount: own[0]?.total ?? 0,
      };
    };
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction, reader: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId, userId: actor.userId }, async (tx) => work(tx, await resolveActor(tx, actor)));
  }
}

/** An Owner can always end access, so none of this closes with a workspace that is read-only or suspended. */
const forOwners = () => applyDecorators(RequirePermission("support.access.decide"), WorksWhenLocked(), WorksWhileSuspended("OWNER"));
const idOf = (req: Request) => pathId(req, "accessRequestId", "access request");

/** Folio's access to the workspace, for its Owners. */
@ApiTags("operator-console")
@Controller("api/v1/workspaces/:workspaceId/support-access")
export class MemberAccessController {
  constructor(@Inject(MemberAccess) private readonly access: MemberAccess) {}

  @Get()
  @forOwners()
  @readOperation()
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSupportAccess", summary: "List Folio's requests for access to the workspace" })
  @ApiOkResponse({ type: SupportAccessListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<SupportAccessListResponse> {
    return this.access.list(actorOf(req), parse(listSupportAccessQuery, req.query));
  }

  @Post(":accessRequestId/approve")
  @HttpCode(200)
  @forOwners()
  @commandOperation()
  @uuidParam("accessRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "approveSupportAccess", summary: "Let the operator who asked read the named scopes" })
  @ApiOkResponse({ type: SupportAccessResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  approve(@Req() req: Request): Promise<SupportAccessResponse> {
    noQuery(req);
    return this.access.approve(actorOf(req), idOf(req));
  }

  @Post(":accessRequestId/deny")
  @HttpCode(200)
  @forOwners()
  @commandOperation()
  @uuidParam("accessRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "denySupportAccess", summary: "Refuse a request for access" })
  @ApiBody({ type: DenySupportAccessInput })
  @ApiOkResponse({ type: SupportAccessResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  deny(@Req() req: Request, @Body() body: unknown): Promise<SupportAccessResponse> {
    noQuery(req);
    return this.access.deny(actorOf(req), idOf(req), parse(denySupportAccessInput, body));
  }

  @Post(":accessRequestId/end")
  @HttpCode(200)
  @forOwners()
  @commandOperation()
  @uuidParam("accessRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "endSupportAccess", summary: "End Folio's access now" })
  @ApiOkResponse({ type: SupportAccessResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  end(@Req() req: Request): Promise<SupportAccessResponse> {
    noQuery(req);
    return this.access.end(actorOf(req), idOf(req));
  }
}
