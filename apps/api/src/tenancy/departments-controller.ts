import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createDepartmentInput, updateDepartmentInput } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { Departments } from "./departments.js";
import { RequirePermission, actorOf } from "./pipeline.js";
import { CreateDepartmentInput, DepartmentListResponse, DepartmentResponse, UpdateDepartmentInput } from "./types.js";

/** Departments (BR-TEN-034). Every route runs the workspace pipeline first. */
@ApiTags("tenancy")
@Controller("api/v1/workspaces/:workspaceId/departments")
export class DepartmentsController {
  constructor(@Inject(Departments) private readonly departments: Departments) {}

  @Get()
  @RequirePermission("teams.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listDepartments", summary: "List the workspace's departments" })
  @ApiOkResponse({ type: DepartmentListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  list(@Req() req: Request) {
    noQuery(req);
    return this.departments.list(actorOf(req));
  }

  @Post()
  @RequirePermission("departments.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createDepartment", summary: "Create a department" })
  @ApiBody({ type: CreateDepartmentInput })
  @ApiCreatedResponse({ type: DepartmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createDepartmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.departments.create(actorOf(req), input.data);
  }

  @Patch(":departmentId")
  @RequirePermission("departments.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("departmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateDepartment", summary: "Rename a department, set its head or its teams" })
  @ApiBody({ type: UpdateDepartmentInput })
  @ApiOkResponse({ type: DepartmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const departmentId = pathId(req, "departmentId", "department");
    noQuery(req);
    const input = updateDepartmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.departments.update(actorOf(req), departmentId, input.data);
  }

  @Delete(":departmentId")
  @RequirePermission("departments.manage")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("departmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteDepartment", summary: "Delete a department without teams" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request) {
    const departmentId = pathId(req, "departmentId", "department");
    noQuery(req);
    noBody(req);
    await this.departments.delete(actorOf(req), departmentId);
  }
}
