import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { Database, SignalHub, errors, noQuery, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf, resolveActor } from "./pipeline.js";

/**
 * The member's signal stream (Platform §20, BR-PLT-015 to 017): Server-Sent Events with topics and IDs only, opened
 * through the workspace pipeline like any read. Every check re-reads the session and the membership; a member who left
 * or signed out, or whose workspace was suspended, loses the stream at the next check.
 */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/signals")
export class SignalsController {
  constructor(
    @Inject(SignalHub) private readonly hub: SignalHub,
    @Inject(Database) private readonly database: Database,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
  ) {}

  @Get()
  @RequirePermission("members.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "openSignalStream", summary: "Open the member's live signal stream" })
  @ApiOkResponse({
    description: "Server-Sent Events: `signal` frames with a topic and IDs, `resync`, and heartbeat comments.",
    content: { "text/event-stream": { schema: { type: "string" } } },
  })
  @errors(400, 401, 403, 404, 429, 503)
  open(@Req() req: Request, @Res() res: Response) {
    noQuery(req);
    const actor = actorOf(req);
    const stillAllowed = async () => {
      try {
        await this.auth.sessionKey(req);
        const current = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => resolveActor(tx, actor.userId, actor.workspaceId));
        return current.membershipId === actor.membershipId;
      } catch (error) {
        // A refused session or membership ends the stream; an outage does not.
        const status = (error as { getStatus?: () => number }).getStatus?.();
        if (status === 401 || status === 403 || status === 404) return false;
        throw error;
      }
    };
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    // "no-transform" keeps compressing proxies from buffering frames; X-Accel-Buffering does the same for nginx.
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    // The hub's first frame sends these headers. When the hub refuses (503), they are taken back for the error body.
    let close: () => void;
    try {
      close = this.hub.open({
        workspaceId: actor.workspaceId,
        membershipId: actor.membershipId,
        resumed: typeof req.headers["last-event-id"] === "string",
        stillAllowed,
        sink: { write: (chunk) => res.write(chunk), end: () => res.end() },
      });
    } catch (error) {
      for (const name of ["Content-Type", "X-Accel-Buffering"]) res.removeHeader(name);
      res.setHeader("Cache-Control", "no-store");
      throw error;
    }
    res.on("close", close);
  }
}
