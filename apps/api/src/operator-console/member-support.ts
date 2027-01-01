import { randomUUID } from "node:crypto";
import { type CreateSupportRequestInput as NewRequest, type ListSupportRequestsQuery, type SupportState, createSupportRequestInput, listSupportRequestsQuery, replyToSupportRequestInput, supportNumber } from "@folio/contracts/support";
import { supportAccessRequests as accessRequests, supportAccessViews as accessViews, supportMessages as messages, supportRequests as requests } from "@folio/database/schema/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Injectable, type OnModuleInit, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { Database, ErasurePurgers, Participants, RateLimiter, commandOperation, deleteWorkspaceRows, errors, noQuery, notFound, pathId, readOperation, uuidParam, type Transaction } from "../platform/public.js";
import { MemberDirectory, RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf, isAdministrator, resolveActor, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { parse } from "./requests.js";
import { CreateSupportRequestInput, ReplyToSupportRequestInput, type SupportRequest, SupportRequestListResponse, SupportRequestResponse, type SupportRequestSummary } from "./tickets-types.js";

/** What the CRM's role may read of a request. */
const columns = {
  id: requests.id, number: requests.number, requesterId: requests.requesterMembershipId, category: requests.category, subject: requests.subject, status: requests.status,
  lastMessageAt: requests.lastMessageAt, lastMembershipId: requests.lastMembershipId, lastSupportName: requests.lastSupportName, createdAt: requests.createdAt,
};
type Row = Pick<typeof requests.$inferSelect, "id" | "number" | "category" | "subject" | "status" | "lastMessageAt" | "lastMembershipId" | "lastSupportName" | "createdAt"> & { requesterId: string };
const states: Record<Row["status"], SupportState> = { OPEN: "WAITING", ON_HOLD: "WAITING", PENDING: "ANSWERED", SOLVED: "SOLVED", CLOSED: "SOLVED" };

/**
 * A member's questions to Folio's support (BR-OPS-039). Members see their own, Owners and Admins all of the workspace;
 * the table's policy says the same. Notes, priority and assignee never leave the console.
 */
@Injectable()
export class MemberSupport implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    const name = "operator-console.support-requests";
    this.participants.register(ErasurePurgers, { name, impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [accessViews, accessRequests, messages, requests], workspaceId, limit) } });
  }

  async list(actor: ActorContext, query: ListSupportRequestsQuery): Promise<SupportRequestListResponse> {
    const limit = query.limit ?? 25;
    const { rows, reader } = await this.run(actor, async (tx, reader) => {
      const filter = `support:${reader.membershipId}`;
      const position = query.cursor ? decodeCursor(query.cursor, reader.workspaceId, filter) : undefined;
      const rows = await tx
        .select({ ...columns, position: microseconds(requests.lastMessageAt) })
        .from(requests)
        .where(and(visible(reader), position ? sql`(${requests.lastMessageAt}, ${requests.id}) < (${position.at}::timestamptz, ${position.id}::uuid)` : undefined))
        .orderBy(desc(requests.lastMessageAt), desc(requests.id))
        .limit(limit + 1);
      return { rows, reader };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nameOf = await this.names(reader, page.flatMap((row) => [row.requesterId, row.lastMembershipId]));
    return {
      data: page.map((row) => summary(row, reader, nameOf)),
      nextCursor: rows.length > limit && last ? encodeCursor(reader.workspaceId, `support:${reader.membershipId}`, { at: last.position, id: last.id }) : null,
    };
  }

  async get(actor: ActorContext, id: string): Promise<{ data: SupportRequest }> {
    const { row, thread, reader } = await this.run(actor, async (tx, reader) => {
      const [row] = await tx.select(columns).from(requests).where(and(visible(reader), eq(requests.id, id)));
      if (!row) throw notFound();
      const thread = await tx
        .select({ id: messages.id, membershipId: messages.membershipId, supportName: messages.supportName, text: messages.text, createdAt: messages.createdAt })
        .from(messages)
        .where(and(eq(messages.workspaceId, reader.workspaceId), eq(messages.requestId, id)))
        .orderBy(asc(messages.createdAt), asc(messages.id));
      return { row, thread, reader };
    });
    const nameOf = await this.names(reader, [row.requesterId, row.lastMembershipId, ...thread.map(({ membershipId }) => membershipId)]);
    return {
      data: {
        ...summary(row, reader, nameOf),
        messages: thread.map((message) => ({ id: message.id, ...author(message.membershipId, message.supportName, reader, nameOf), text: message.text, createdAt: message.createdAt.toISOString() })),
      },
    };
  }

  async create(actor: ActorContext, { category, subject, message }: NewRequest) {
    const id = randomUUID();
    await this.run(actor, async (tx, { workspaceId, membershipId }) => {
      await tx.insert(requests).values({ id, workspaceId, requesterMembershipId: membershipId, category, subject, lastMembershipId: membershipId });
      await tx.insert(messages).values({ workspaceId, requestId: id, membershipId, text: message });
    });
    return this.get(actor, id);
  }

  /** Any answer of the customer opens the request again, whatever had become of it. */
  async reply(actor: ActorContext, id: string, text: string) {
    await this.change(actor, id, async (tx, { workspaceId, membershipId }) => {
      const [message] = await tx.insert(messages).values({ workspaceId, requestId: id, membershipId, text, createdAt: sql`clock_timestamp()` }).returning({ at: messages.createdAt });
      return { status: "OPEN", lastMessageAt: message?.at ?? new Date(), lastMembershipId: membershipId, lastSupportName: null };
    });
    return this.get(actor, id);
  }

  /** Doing it again changes nothing. */
  async solve(actor: ActorContext, id: string) {
    await this.change(actor, id, async (_tx, _reader, status) => (states[status] === "SOLVED" ? undefined : { status: "SOLVED" }));
    return this.get(actor, id);
  }

  private change(actor: ActorContext, id: string, work: (tx: Transaction, reader: ActorContext, status: Row["status"]) => Promise<Partial<typeof requests.$inferInsert> | undefined>) {
    return this.run(actor, async (tx, reader) => {
      const [row] = await tx.select({ status: requests.status }).from(requests).where(and(visible(reader), eq(requests.id, id))).for("update");
      if (!row) throw notFound();
      const values = await work(tx, reader, row.status);
      if (values) await tx.update(requests).set({ ...values, version: sql`${requests.version} + 1` }).where(and(eq(requests.workspaceId, reader.workspaceId), eq(requests.id, id)));
    });
  }

  private async names(reader: ActorContext, ids: ReadonlyArray<string | null>) {
    const found = await this.members.describeMembers(reader, ids.filter((id) => id !== null));
    return (id: string) => found.get(id)?.name ?? "Unknown member";
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction, reader: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId, userId: actor.userId }, async (tx) => work(tx, await resolveActor(tx, actor)));
  }
}

const visible = (reader: ActorContext) => and(eq(requests.workspaceId, reader.workspaceId), isAdministrator(reader) ? undefined : eq(requests.requesterMembershipId, reader.membershipId));

type NameOf = (membershipId: string) => string;
function author(membershipId: string | null, supportName: string | null, reader: ActorContext, nameOf: NameOf) {
  if (!membershipId) return { from: "SUPPORT" as const, authorName: supportName ?? "Support" };
  return { from: membershipId === reader.membershipId ? ("YOU" as const) : ("MEMBER" as const), authorName: nameOf(membershipId) };
}
function summary(row: Row, reader: ActorContext, nameOf: NameOf): SupportRequestSummary {
  const last = author(row.lastMembershipId, row.lastSupportName, reader, nameOf);
  return {
    id: row.id, number: supportNumber(row.number), subject: row.subject, category: row.category, state: states[row.status], requesterName: nameOf(row.requesterId),
    lastMessageAt: row.lastMessageAt.toISOString(), lastMessageBy: last.authorName, lastMessageFrom: last.from, createdAt: row.createdAt.toISOString(),
  };
}

const HOUR = 3600;
const REQUESTS_PER_HOUR = 10;
const ANSWERS_PER_HOUR = 60;
/**
 * Help has to be in reach when a workspace is read-only or suspended, since that is what the question may be about. A
 * suspended workspace is open to its Owners only.
 */
const always = () => applyDecorators(RequirePermission("members.read"), WorksWhenLocked(), WorksWhileSuspended("OWNER"));
const idOf = (req: Request) => pathId(req, "supportRequestId", "support request");

/** Contact support. Every member holds `members.read`. */
@ApiTags("operator-console")
@Controller("api/v1/workspaces/:workspaceId/support-requests")
export class MemberSupportController {
  constructor(
    @Inject(MemberSupport) private readonly support: MemberSupport,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get()
  @always()
  @readOperation()
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSupportRequests", summary: "List your requests to Folio's support, or all of the workspace for Owners and Admins" })
  @ApiOkResponse({ type: SupportRequestListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<SupportRequestListResponse> {
    return this.support.list(actorOf(req), parse(listSupportRequestsQuery, req.query));
  }

  @Post()
  @always()
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createSupportRequest", summary: "Ask Folio's support" })
  @ApiBody({ type: CreateSupportRequestInput })
  @ApiCreatedResponse({ type: SupportRequestResponse })
  @errors(400, 401, 403, 404, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SupportRequestResponse> {
    noQuery(req);
    const input = parse(createSupportRequestInput, body);
    const actor = actorOf(req);
    await this.limiter.limit(res, { name: "support-request", key: `support:request:${actor.userId}`, max: REQUESTS_PER_HOUR, windowSeconds: HOUR, failClosed: true });
    return this.support.create(actor, input);
  }

  @Get(":supportRequestId")
  @always()
  @readOperation()
  @uuidParam("supportRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getSupportRequest", summary: "Read a request with its messages" })
  @ApiOkResponse({ type: SupportRequestResponse })
  @errors(400, 401, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<SupportRequestResponse> {
    noQuery(req);
    return this.support.get(actorOf(req), idOf(req));
  }

  @Post(":supportRequestId/messages")
  @HttpCode(200)
  @always()
  @commandOperation()
  @uuidParam("supportRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "replyToSupportRequest", summary: "Write again in a request; this opens it" })
  @ApiBody({ type: ReplyToSupportRequestInput })
  @ApiOkResponse({ type: SupportRequestResponse })
  @errors(400, 401, 403, 404, 413, 429, 503)
  async reply(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SupportRequestResponse> {
    noQuery(req);
    const id = idOf(req);
    const { message } = parse(replyToSupportRequestInput, body);
    const actor = actorOf(req);
    await this.limiter.limit(res, { name: "support-answer", key: `support:answer:${actor.userId}`, max: ANSWERS_PER_HOUR, windowSeconds: HOUR, failClosed: true });
    return this.support.reply(actor, id, message);
  }

  @Post(":supportRequestId/solve")
  @HttpCode(200)
  @always()
  @commandOperation()
  @uuidParam("supportRequestId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "solveSupportRequest", summary: "Say that a request is solved" })
  @ApiOkResponse({ type: SupportRequestResponse })
  @errors(400, 401, 403, 404, 429, 503)
  solve(@Req() req: Request): Promise<SupportRequestResponse> {
    noQuery(req);
    return this.support.solve(actorOf(req), idOf(req));
  }
}
