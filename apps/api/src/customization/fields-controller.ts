import { Controller, Get, HttpCode, Inject, Patch, Post, Put, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import {
  createCustomFieldInput,
  immutableFieldProperties,
  listCustomFieldsQuery,
  optionVersionInput,
  reorderCustomFieldsInput,
  updateCustomFieldInput,
} from "@folio/contracts/customization";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { apiError, commandOperation, errors, idempotencyKeyRequired, invalid, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, actorOf } from "../tenancy/public.js";
import { CustomFields } from "./custom-fields.js";
import {
  CreateCustomFieldInput,
  CustomFieldListResponse,
  CustomFieldResponse,
  OptionVersionInput,
  ReorderCustomFieldsInput,
  UpdateCustomFieldInput,
} from "./types.js";

/** Custom field definitions (Customization §G). Any member reads them; changing them needs `customization.manage`. */
@ApiTags("customization")
@Controller("api/v1/workspaces/:workspaceId/custom-fields")
export class CustomFieldsController {
  constructor(@Inject(CustomFields) private readonly fields: CustomFields) {}

  @Get()
  // Every role holds this: any member reads the fields that forms and record pages show.
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @ApiQuery({ name: "entity", required: true, schema: { type: "string", enum: ["LEAD", "CONTACT", "COMPANY", "DEAL"] } })
  @ApiQuery({ name: "includeArchived", required: false, schema: { type: "string", enum: ["true", "false"] } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listCustomFields", summary: "List one record type's custom fields in form order" })
  @ApiOkResponse({ type: CustomFieldListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<CustomFieldListResponse> {
    const query = listCustomFieldsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.fields.list(actorOf(req), query.data) };
  }

  @Post()
  @RequirePermission("customization.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCustomField", summary: "Create a custom field at the end of a record type's form" })
  @ApiBody({ type: CreateCustomFieldInput })
  @ApiCreatedResponse({ type: CustomFieldResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CustomFieldResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createCustomFieldInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.fields.create(actorOf(req), input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Put("order")
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "reorderCustomFields", summary: "Put a record type's active custom fields in a new order" })
  @ApiBody({ type: ReorderCustomFieldsInput })
  @ApiOkResponse({ type: CustomFieldListResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async reorder(@Req() req: Request): Promise<CustomFieldListResponse> {
    noQuery(req);
    const input = reorderCustomFieldsInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.fields.reorder(actorOf(req), input.data.entity, input.data.fieldIds) };
  }

  @Patch(":fieldId")
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("fieldId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateCustomField", summary: "Change a custom field's label, help text or required flag" })
  @ApiBody({ type: UpdateCustomFieldInput })
  @ApiOkResponse({ type: CustomFieldResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async update(@Req() req: Request): Promise<CustomFieldResponse> {
    noQuery(req);
    const fieldId = pathId(req, "fieldId", "field");
    // BR-CFG-004: a saved field's identity never changes; say so rather than a generic unknown-property error.
    const body: unknown = req.body;
    if (body && typeof body === "object" && !Array.isArray(body)) {
      const fixed = immutableFieldProperties.filter((name) => name in body);
      if (fixed.length) {
        throw apiError(400, "FIELD_IMMUTABLE", "A field's record type, key, type, decimals and option list are fixed once saved.",
          Object.fromEntries(fixed.map((name) => [name, "This cannot change once the field is saved."])));
      }
    }
    const input = updateCustomFieldInput.safeParse(body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.fields.update(actorOf(req), fieldId, input.data) };
  }

  @Post(":fieldId/archive")
  @HttpCode(200)
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("fieldId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveCustomField", summary: "Archive a custom field: values kept, read-only" })
  @ApiBody({ type: OptionVersionInput })
  @ApiOkResponse({ type: CustomFieldResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async archive(@Req() req: Request): Promise<CustomFieldResponse> {
    return { data: await this.move(req, "archive") };
  }

  @Post(":fieldId/restore")
  @HttpCode(200)
  @RequirePermission("customization.manage")
  @commandOperation()
  @uuidParam("fieldId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreCustomField", summary: "Restore an archived custom field" })
  @ApiBody({ type: OptionVersionInput })
  @ApiOkResponse({ type: CustomFieldResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async restore(@Req() req: Request): Promise<CustomFieldResponse> {
    return { data: await this.move(req, "restore") };
  }

  private move(req: Request, action: "archive" | "restore") {
    noQuery(req);
    const fieldId = pathId(req, "fieldId", "field");
    const input = optionVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.fields.move(actorOf(req), fieldId, action, input.data.expectedVersion);
  }
}
