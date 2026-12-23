import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createRoleInput, updateRoleInput } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "./pipeline.js";
import { Roles } from "./roles.js";
import { CreateRoleInput, RoleListResponse, RoleResponse, UpdateRoleInput } from "./types.js";

/** Custom roles (BR-TEN-035, BR-TEN-036). Every route runs the workspace pipeline first. */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/roles")
export class RolesController {
  constructor(@Inject(Roles) private readonly roles: Roles) {}

  @Get()
  @RequirePermission("members.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listRoles", summary: "List the built-in and custom roles" })
  @ApiOkResponse({ type: RoleListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request) {
    noQuery(req);
    return this.roles.list(actorOf(req));
  }

  @Get(":roleId")
  @RequirePermission("members.read")
  @readOperation()
  @uuidParam("roleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getRole", summary: "Get a custom role and its grants" })
  @ApiOkResponse({ type: RoleResponse })
  @errors(400, 401, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const roleId = pathId(req, "roleId", "role");
    noQuery(req);
    return this.roles.get(actorOf(req), roleId);
  }

  @Post()
  @RequirePermission("roles.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createRole", summary: "Create a custom role" })
  @ApiBody({ type: CreateRoleInput })
  @ApiCreatedResponse({ type: RoleResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createRoleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.roles.create(actorOf(req), input.data);
  }

  @Patch(":roleId")
  @RequirePermission("roles.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("roleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateRole", summary: "Rename a custom role or replace its grants" })
  @ApiBody({ type: UpdateRoleInput })
  @ApiOkResponse({ type: RoleResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const roleId = pathId(req, "roleId", "role");
    noQuery(req);
    const input = updateRoleInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.roles.update(actorOf(req), roleId, input.data);
  }

  @Delete(":roleId")
  @RequirePermission("roles.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("roleId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteRole", summary: "Delete a custom role no active member holds" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request) {
    const roleId = pathId(req, "roleId", "role");
    noQuery(req);
    noBody(req);
    await this.roles.delete(actorOf(req), roleId);
  }
}
