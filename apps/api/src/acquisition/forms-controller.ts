import { Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { captureSourceVersionInput } from "@folio/contracts/acquisition";
import { createCaptureFormInput, listCaptureFormsQuery, saveCaptureFormEnvelope } from "@folio/contracts/capture-forms";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import {
  PublicEndpoint,
  apiError,
  commandOperation,
  errors,
  idempotencyKeyRequired,
  invalid,
  noQuery,
  pathId,
  readOperation,
  uuidParam,
  type PublicRequest,
} from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { FORM_READ_ENDPOINT, FORM_SUBMIT_ENDPOINT, FormIntake } from "./form-intake.js";
import { CaptureForms } from "./forms.js";
import {
  CaptureFormListResponse,
  CaptureFormResponse,
  CaptureSourceVersionInput,
  CreateCaptureFormInput,
  PublicFormResponse,
  SaveCaptureFormInput,
  SubmitPublicFormInput,
  SubmittedFormResponse,
} from "./types.js";

/** Web forms (Acquisition §G). A form's status, name, lead source and owner change through its capture source. */
@ApiTags("acquisition")
@Controller("api/v1/workspaces/:workspaceId/capture-forms")
@PartOf("lead_capture")
export class CaptureFormsController {
  constructor(@Inject(CaptureForms) private readonly forms: CaptureForms) {}

  @Get()
  @RequirePermission("integrations.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 1024 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listCaptureForms", summary: "List web forms, newest first" })
  @ApiOkResponse({ type: CaptureFormListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<CaptureFormListResponse> {
    const query = listCaptureFormsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.forms.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("integrations.manage")
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCaptureForm", summary: "Create a web form with a first version" })
  @ApiBody({ type: CreateCaptureFormInput })
  @ApiCreatedResponse({ type: CaptureFormResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CaptureFormResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const input = createCaptureFormInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const result = await this.forms.create(actorOf(req), input.data, key);
    res.status(result.status);
    return result.body;
  }

  @Get(":sourceId")
  @RequirePermission("integrations.read")
  @readOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getCaptureForm", summary: "Get a web form with its current version, link and embed code" })
  @ApiOkResponse({ type: CaptureFormResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<CaptureFormResponse> {
    return this.forms.get(actorOf(req), pathId(req, "sourceId", "form"));
  }

  @Post(":sourceId/versions")
  @RequirePermission("integrations.manage")
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveCaptureFormVersion", summary: "Save the next version of a form; visitors see it at once" })
  @ApiBody({ type: SaveCaptureFormInput })
  @ApiCreatedResponse({ type: CaptureFormResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  save(@Req() req: Request): Promise<CaptureFormResponse> {
    const sourceId = pathId(req, "sourceId", "form");
    noQuery(req);
    const input = saveCaptureFormEnvelope.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const { expectedVersion, ...definition } = input.data;
    return this.forms.save(actorOf(req), sourceId, expectedVersion, definition);
  }

  @Post(":sourceId/rotate-address")
  @RequirePermission("integrations.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("sourceId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "rotateCaptureFormAddress", summary: "Give the form a new public address; the old one stops at once" })
  @ApiBody({ type: CaptureSourceVersionInput })
  @ApiOkResponse({ type: CaptureFormResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  rotate(@Req() req: Request): Promise<CaptureFormResponse> {
    const sourceId = pathId(req, "sourceId", "form");
    noQuery(req);
    const input = captureSourceVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.forms.rotate(actorOf(req), sourceId, input.data.expectedVersion);
  }
}

const publicIdParam = () => ApiParam({ name: "publicId", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{22}$" } });

/** The hosted page's two calls. No session, no cookie; an unknown or inactive address is one uniform 404. */
@ApiTags("acquisition")
@Controller("public/forms")
export class PublicFormsController {
  constructor(@Inject(FormIntake) private readonly intake: FormIntake) {}

  @Get(":publicId")
  // The page's server names the visitor it reads for, so this is each visitor's own share.
  @PublicEndpoint({ name: FORM_READ_ENDPOINT, module: "lead_capture", maxBodyBytes: 0, contentTypes: [], perAddress: 600, perTarget: 3000 })
  @publicIdParam()
  @ApiOperation({ operationId: "getPublicForm", summary: "What a form's hosted page shows" })
  @ApiOkResponse({ type: PublicFormResponse })
  @errors(404, 429, 503)
  show(@Req() req: PublicRequest): Promise<PublicFormResponse> {
    return this.intake.show(req.publicTarget);
  }

  @Post(":publicId/submissions")
  @HttpCode(202)
  @PublicEndpoint({ name: FORM_SUBMIT_ENDPOINT, module: "lead_capture", maxBodyBytes: 64 * 1024, contentTypes: ["application/json"], perAddress: 10, perTarget: 600 })
  @publicIdParam()
  @ApiOperation({ operationId: "submitPublicForm", summary: "Send a visitor's answers" })
  @ApiBody({ type: SubmitPublicFormInput })
  @ApiAcceptedResponse({ type: SubmittedFormResponse })
  @errors(400, 404, 413, 415, 429, 503)
  submit(@Req() req: PublicRequest): Promise<SubmittedFormResponse> {
    return this.intake.submit(req.publicTarget, req, req.rawBody);
  }
}
