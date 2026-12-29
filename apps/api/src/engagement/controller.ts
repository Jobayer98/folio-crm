import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  activityTargetTypes,
  archiveActivityQuery,
  cancelReminderQuery,
  createTaskInput,
  listTasksQuery,
  logActivityInput,
  reminderInput,
  taskPriorities,
  taskStatuses,
  taskTransitionInput,
  timelineQuery,
  updateActivityInput,
  updateTaskInput,
} from "@folio/contracts/engagement";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Activities } from "./activities.js";
import { Tasks } from "./tasks.js";
import {
  ActivityResponse,
  CreateTaskInput,
  LogActivityInput,
  ReminderInput,
  TaskListResponse,
  TaskResponse,
  TaskTransitionInput,
  TimelineResponse,
  UpdateActivityInput,
  UpdateTaskInput,
} from "./types.js";

/**
 * Activities, record timelines, tasks and reminders. Every route runs the workspace pipeline first (authentication, active
 * membership, role permission); the services recheck rights under their transaction and enforce target visibility,
 * authorship, task visibility and the assignee policy.
 */
@ApiTags("engagement")
@Controller("api/v1/workspaces/:workspaceId")
export class EngagementController {
  constructor(
    @Inject(Activities) private readonly activities: Activities,
    @Inject(Tasks) private readonly tasks: Tasks,
  ) {}

  @Get("timeline")
  @RequirePermission("activities.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiQuery({ name: "targetId", required: true, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "targetType", required: true, schema: { type: "string", enum: [...activityTargetTypes] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getTimeline", summary: "Read a record's timeline" })
  @ApiOkResponse({ type: TimelineResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  timeline(@Req() req: Request) {
    const query = timelineQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.activities.timeline(actorOf(req), query.data);
  }

  @Post("activities")
  @RequirePermission("activities.log")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "logActivity", summary: "Log an activity" })
  @ApiBody({ type: LogActivityInput })
  @ApiCreatedResponse({ type: ActivityResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  log(@Req() req: Request) {
    noQuery(req);
    const input = logActivityInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.activities.log(actorOf(req), input.data);
  }

  @Patch("activities/:activityId")
  @RequirePermission("activities.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("activityId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateActivity", summary: "Edit an activity" })
  @ApiBody({ type: UpdateActivityInput })
  @ApiOkResponse({ type: ActivityResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const activityId = pathId(req, "activityId", "activity");
    noQuery(req);
    const input = updateActivityInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.activities.update(actorOf(req), activityId, input.data);
  }

  @Delete("activities/:activityId")
  @RequirePermission("activities.archive")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("activityId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveActivity", summary: "Archive an activity" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const activityId = pathId(req, "activityId", "activity");
    const query = archiveActivityQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.activities.archive(actorOf(req), activityId, query.data.expectedVersion);
  }

  @Get("tasks")
  @RequirePermission("tasks.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @ApiQuery({ name: "targetId", required: false, schema: { type: "string", format: "uuid" } })
  @ApiQuery({ name: "targetType", required: false, schema: { type: "string", enum: [...activityTargetTypes] } })
  @ApiQuery({ name: "dueTo", required: false, schema: { type: "string", format: "date-time" } })
  @ApiQuery({ name: "dueFrom", required: false, schema: { type: "string", format: "date-time" } })
  @ApiQuery({ name: "priority", required: false, schema: { type: "string", enum: [...taskPriorities] } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: [...taskStatuses] } })
  @ApiQuery({ name: "unassigned", required: false, schema: { type: "string", enum: ["true"] } })
  @ApiQuery({ name: "assignee", required: false, schema: { type: "string", maxLength: 36 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTasks", summary: "List tasks" })
  @ApiOkResponse({ type: TaskListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  listTasks(@Req() req: Request) {
    const query = listTasksQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.tasks.list(actorOf(req), query.data);
  }

  @Post("tasks")
  @RequirePermission("tasks.create")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTask", summary: "Create a task" })
  @ApiBody({ type: CreateTaskInput })
  @ApiCreatedResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  createTask(@Req() req: Request) {
    noQuery(req);
    const input = createTaskInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tasks.create(actorOf(req), input.data);
  }

  @Get("tasks/:taskId")
  @RequirePermission("tasks.read")
  @readOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getTask", summary: "Read a task" })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  getTask(@Req() req: Request) {
    const taskId = pathId(req, "taskId", "task");
    noQuery(req);
    return this.tasks.get(actorOf(req), taskId);
  }

  @Patch("tasks/:taskId")
  @RequirePermission("tasks.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateTask", summary: "Edit or reassign a task" })
  @ApiBody({ type: UpdateTaskInput })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  updateTask(@Req() req: Request) {
    const taskId = pathId(req, "taskId", "task");
    noQuery(req);
    const input = updateTaskInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tasks.update(actorOf(req), taskId, input.data);
  }

  @Post("tasks/:taskId/complete")
  @RequirePermission("tasks.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "completeTask", summary: "Complete a task" })
  @ApiBody({ type: TaskTransitionInput })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  completeTask(@Req() req: Request) {
    return this.transition(req, "complete");
  }

  @Post("tasks/:taskId/cancel")
  @RequirePermission("tasks.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "cancelTask", summary: "Cancel a task" })
  @ApiBody({ type: TaskTransitionInput })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  cancelTask(@Req() req: Request) {
    return this.transition(req, "cancel");
  }

  @Post("tasks/:taskId/reopen")
  @RequirePermission("tasks.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reopenTask", summary: "Reopen a task" })
  @ApiBody({ type: TaskTransitionInput })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  reopenTask(@Req() req: Request) {
    return this.transition(req, "reopen");
  }

  @Post("tasks/:taskId/reminders")
  @RequirePermission("tasks.update")
  @commandOperation()
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "addReminder", summary: "Add a reminder to a task" })
  @ApiBody({ type: ReminderInput })
  @ApiCreatedResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  addReminder(@Req() req: Request) {
    const taskId = pathId(req, "taskId", "task");
    noQuery(req);
    const input = reminderInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tasks.addReminder(actorOf(req), taskId, input.data);
  }

  @Patch("tasks/:taskId/reminders/:reminderId")
  @RequirePermission("tasks.update")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("reminderId")
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "rescheduleReminder", summary: "Move a reminder to another time" })
  @ApiBody({ type: ReminderInput })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  rescheduleReminder(@Req() req: Request) {
    const taskId = pathId(req, "taskId", "task");
    const reminderId = pathId(req, "reminderId", "reminder");
    noQuery(req);
    const input = reminderInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tasks.rescheduleReminder(actorOf(req), taskId, reminderId, input.data);
  }

  @Delete("tasks/:taskId/reminders/:reminderId")
  @RequirePermission("tasks.update")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(200)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("reminderId")
  @uuidParam("taskId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "cancelReminder", summary: "Cancel a reminder" })
  @ApiOkResponse({ type: TaskResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  cancelReminder(@Req() req: Request) {
    const taskId = pathId(req, "taskId", "task");
    const reminderId = pathId(req, "reminderId", "reminder");
    const query = cancelReminderQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    return this.tasks.cancelReminder(actorOf(req), taskId, reminderId, query.data.expectedVersion);
  }

  private transition(req: Request, kind: "complete" | "cancel" | "reopen") {
    const taskId = pathId(req, "taskId", "task");
    noQuery(req);
    const input = taskTransitionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.tasks.transition(actorOf(req), taskId, input.data.expectedVersion, kind);
  }
}
