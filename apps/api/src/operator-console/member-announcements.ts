import { announcementDismissals as dismissals, announcements } from "@folio/database/schema/operator-console";
import { Controller, Get, HttpCode, Inject, Injectable, type OnModuleInit, Post, Req } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { and, eq, notExists, sql } from "drizzle-orm";
import type { Request } from "express";
import { Database, Entitlements, ErasurePurgers, Participants, apiError, commandOperation, deleteWorkspaceRows, errors, noQuery, notFound, pathId, readOperation, uuidParam, type Transaction } from "../platform/public.js";
import { RequirePermission, actorOf, resolveActor, type ActorContext } from "../tenancy/public.js";
import { type Announcement, AnnouncementListResponse } from "./announcements-types.js";

/**
 * What a member of a workspace sees of Folio's announcements. The policy on the table lets through only what is shown
 * to this workspace now, so nothing here repeats who it is for (BR-OPS-034).
 */
@Injectable()
export class MemberAnnouncements implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  onModuleInit() {
    const name = "operator-console.announcement-dismissals";
    this.participants.register(ErasurePurgers, { name, impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [dismissals], workspaceId, limit) } });
  }

  list(actor: ActorContext) {
    return this.run(actor, async (tx, reader) => ({ data: await this.open(tx, reader) }));
  }

  /** Closes it for good for this member. Closing it again changes nothing. */
  dismiss(actor: ActorContext, id: string) {
    return this.run(actor, async (tx, { workspaceId, membershipId }) => {
      const [found] = await tx.select({ priority: announcements.priority }).from(announcements).where(eq(announcements.id, id));
      if (!found) throw notFound();
      if (found.priority !== "INFO") throw apiError(409, "ANNOUNCEMENT_STAYS", "This message can't be closed.");
      await tx.insert(dismissals).values({ workspaceId, membershipId, announcementId: id }).onConflictDoNothing();
      return { data: await this.open(tx, { workspaceId, membershipId }) };
    });
  }

  /** The most important first, then the latest. A read-only workspace refuses every write, so nothing can be closed there (BR-BIL-004). */
  private async open(tx: Transaction, { workspaceId, membershipId }: Pick<ActorContext, "workspaceId" | "membershipId">): Promise<Announcement[]> {
    const closed = tx
      .select({ one: sql`1` })
      .from(dismissals)
      .where(and(eq(dismissals.workspaceId, workspaceId), eq(dismissals.membershipId, membershipId), eq(dismissals.announcementId, announcements.id)));
    const rows = await tx
      .select({ id: announcements.id, title: announcements.title, message: announcements.message, priority: announcements.priority })
      .from(announcements)
      .where(notExists(closed))
      .orderBy(sql`array_position(array['CRITICAL', 'IMPORTANT', 'INFO'], ${announcements.priority})`, sql`${announcements.startsAt} desc`, announcements.id)
      .limit(MOST);
    const locked = await this.entitlements.isLocked(workspaceId, tx);
    return rows.map((row) => ({ ...row, dismissible: row.priority === "INFO" && !locked }));
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction, reader: ActorContext) => Promise<T>) {
    return this.database.run({ workspaceId: actor.workspaceId, userId: actor.userId }, async (tx) => work(tx, await resolveActor(tx, actor)));
  }
}
/** Only one is on screen at a time. */
const MOST = 20;

/** Folio's announcements for the caller. Every member holds `members.read`. */
@ApiTags("operator-console")
@Controller("api/v1/workspaces/:workspaceId/me/announcements")
export class MemberAnnouncementsController {
  constructor(@Inject(MemberAnnouncements) private readonly announcements: MemberAnnouncements) {}

  @Get()
  @RequirePermission("members.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listMyAnnouncements", summary: "List Folio's messages the caller has not closed" })
  @ApiOkResponse({ type: AnnouncementListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<AnnouncementListResponse> {
    noQuery(req);
    return this.announcements.list(actorOf(req));
  }

  @Post(":announcementId/dismiss")
  @HttpCode(200)
  @RequirePermission("members.read")
  @commandOperation()
  @uuidParam("announcementId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "dismissAnnouncement", summary: "Close one of Folio's messages for good" })
  @ApiOkResponse({ type: AnnouncementListResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  dismiss(@Req() req: Request): Promise<AnnouncementListResponse> {
    noQuery(req);
    return this.announcements.dismiss(actorOf(req), pathId(req, "announcementId", "announcement"));
  }
}
