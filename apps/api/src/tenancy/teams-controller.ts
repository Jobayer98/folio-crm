import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { teamMemberInput, teamNameInput } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "./pipeline.js";
import { Teams } from "./teams.js";
import { TeamListResponse, TeamMemberInput, TeamMemberResponse, TeamNameInput, TeamResponse } from "./types.js";

/** Teams and team members. Every route runs the workspace pipeline first. */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/teams")
export class TeamsController {
  constructor(@Inject(Teams) private readonly teams: Teams) {}

  @Get()
  @RequirePermission("teams.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTeams", summary: "List the workspace's teams and their members" })
  @ApiOkResponse({ type: TeamListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request) {
    noQuery(req);
    return this.teams.list(actorOf(req));
  }

  @Post()
  @RequirePermission("teams.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTeam", summary: "Create a team" })
  @ApiBody({ type: TeamNameInput })
  @ApiCreatedResponse({ type: TeamResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = teamNameInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.teams.create(actorOf(req), input.data.name);
  }

  @Patch(":teamId")
  @RequirePermission("teams.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("teamId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "renameTeam", summary: "Rename a team" })
  @ApiBody({ type: TeamNameInput })
  @ApiOkResponse({ type: TeamResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  rename(@Req() req: Request) {
    const teamId = pathId(req, "teamId", "team");
    noQuery(req);
    const input = teamNameInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.teams.rename(actorOf(req), teamId, input.data.name);
  }

  @Delete(":teamId")
  @RequirePermission("teams.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("teamId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteTeam", summary: "Delete a team" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 429, 503)
  async delete(@Req() req: Request) {
    const teamId = pathId(req, "teamId", "team");
    noQuery(req);
    noBody(req);
    await this.teams.delete(actorOf(req), teamId);
  }

  @Put(":teamId/members/:membershipId")
  @RequirePermission("teams.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("membershipId")
  @uuidParam("teamId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "putTeamMember", summary: "Add a member to a team or set their team-manager flag" })
  @ApiBody({ type: TeamMemberInput })
  @ApiOkResponse({ type: TeamMemberResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  putMember(@Req() req: Request) {
    const teamId = pathId(req, "teamId", "team");
    const membershipId = pathId(req, "membershipId", "membership");
    noQuery(req);
    const input = teamMemberInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.teams.putMember(actorOf(req), teamId, membershipId, input.data.isManager);
  }

  @Delete(":teamId/members/:membershipId")
  @RequirePermission("teams.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("membershipId")
  @uuidParam("teamId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "removeTeamMember", summary: "Remove a member from a team" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 429, 503)
  async removeMember(@Req() req: Request) {
    const teamId = pathId(req, "teamId", "team");
    const membershipId = pathId(req, "membershipId", "membership");
    noQuery(req);
    noBody(req);
    await this.teams.removeMember(actorOf(req), teamId, membershipId);
  }
}
