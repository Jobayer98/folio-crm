import { Controller, Get, HttpCode, Inject, Post, Put, Req, Res } from "@nestjs/common";
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiHeader,
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { pipeline } from "node:stream/promises";
import { createExportInput, importVersionInput, listExportsQuery, listImportRowsQuery, listImportsQuery, saveImportMappingInput } from "@folio/contracts/data-transfer";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request, Response } from "express";
import { apiError, commandOperation, errors, failureCode, idempotencyKeyRequired, invalid, log, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsMultipart, RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf } from "../tenancy/public.js";
import { Exports } from "./exports.js";
import { Imports } from "./imports.js";
import {
  CreateExportInput,
  CreateImportForm,
  ExportJobResponse,
  ExportListResponse,
  ImportJobResponse,
  ImportListResponse,
  ImportRowListResponse,
  ImportVersionInput,
  SaveImportMappingInput,
} from "./types.js";
import { readUpload } from "./upload.js";

/**
 * CSV imports (Data transfer BR-DAT-001 to BR-DAT-005). `data.import` is held by Owners, Admins and Managers; the
 * service limits each job to its creator, and its reads also to Owners and Admins.
 */
@ApiTags("data-transfer")
@Controller("api/v1/workspaces/:workspaceId/imports")
export class ImportsController {
  constructor(@Inject(Imports) private readonly imports: Imports) {}

  @Post()
  @RequirePermission("data.import")
  @AcceptsMultipart()
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createImport", summary: "Upload a CSV file and stage its rows for import" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: CreateImportForm })
  @ApiCreatedResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ImportJobResponse> {
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const upload = await readUpload(req);
    const result = await this.imports.create(actorOf(req), key, upload);
    res.status(result.status);
    return result.body;
  }

  @Get()
  @RequirePermission("data.import")
  @readOperation()
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listImports", summary: "List imports, newest first: your own, or all for an Owner or Admin" })
  @ApiOkResponse({ type: ImportListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<ImportListResponse> {
    const query = listImportsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.imports.list(actorOf(req), query.data);
  }

  @Get(":jobId")
  @RequirePermission("data.import")
  @readOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getImport", summary: "Read an import with its columns, sample rows and mapping" })
  @ApiOkResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<ImportJobResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    return { data: await this.imports.get(actorOf(req), jobId) };
  }

  @Put(":jobId/mapping")
  @RequirePermission("data.import")
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveImportMapping", summary: "Map the file's columns to fields" })
  @ApiBody({ type: SaveImportMappingInput })
  @ApiOkResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async saveMapping(@Req() req: Request): Promise<ImportJobResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    const input = saveImportMappingInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.imports.saveMapping(actorOf(req), jobId, input.data) };
  }

  @Post(":jobId/cancel")
  @RequirePermission("data.import")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "cancelImport", summary: "Cancel an import that is not validating or committing" })
  @ApiBody({ type: ImportVersionInput })
  @ApiOkResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async cancel(@Req() req: Request): Promise<ImportJobResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    const input = importVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.imports.cancel(actorOf(req), jobId, input.data.expectedVersion) };
  }

  @Post(":jobId/validate")
  @RequirePermission("data.import")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "validateImport", summary: "Check every row without creating anything" })
  @ApiBody({ type: ImportVersionInput })
  @ApiAcceptedResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async validate(@Req() req: Request): Promise<ImportJobResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    const input = importVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.imports.validate(actorOf(req), jobId, input.data.expectedVersion) };
  }

  @Post(":jobId/commit")
  @RequirePermission("data.import")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "commitImport", summary: "Create the ready rows, or resume a failed import" })
  @ApiBody({ type: ImportVersionInput })
  @ApiAcceptedResponse({ type: ImportJobResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async commit(@Req() req: Request): Promise<ImportJobResponse> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    const input = importVersionInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.imports.commit(actorOf(req), jobId, input.data.expectedVersion) };
  }

  @Get(":jobId/rows")
  @RequirePermission("data.import")
  @readOperation()
  @ApiQuery({ name: "verdict", required: false, schema: { type: "string", enum: ["READY", "DUPLICATE", "ERROR"] } })
  @ApiQuery({ name: "result", required: false, schema: { type: "string", enum: ["CREATED", "SKIPPED", "ERROR"] } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 200 } })
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listImportRows", summary: "List an import's rows in file order, with verdicts and results" })
  @ApiOkResponse({ type: ImportRowListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async rows(@Req() req: Request): Promise<ImportRowListResponse> {
    const jobId = pathId(req, "jobId", "import");
    const query = listImportRowsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.imports.rows(actorOf(req), jobId, query.data);
  }

  @Get(":jobId/issues.csv")
  @RequirePermission("data.import")
  @readOperation()
  @uuidParam("jobId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "downloadImportIssues", summary: "Download the rows not imported, with their reasons, as CSV" })
  @ApiOkResponse({
    description: "UTF-8 CSV with a byte-order mark: Row, the file's columns, Reason.",
    content: { "text/csv": { schema: { type: "string" } } },
  })
  @errors(400, 401, 402, 403, 404, 410, 429, 503)
  async issues(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    noQuery(req);
    const jobId = pathId(req, "jobId", "import");
    const file = await this.imports.issues(actorOf(req), jobId);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`);
    return file.body;
  }
}

/**
 * CSV exports of lists (Data transfer BR-DAT-011 to BR-DAT-014). `data.export` is held by Owners, Admins and Managers;
 * a stored file is downloaded only by its creator, through this authorized call.
 */
@ApiTags("data-transfer")
@Controller("api/v1/workspaces/:workspaceId/exports")
export class ExportsController {
  constructor(@Inject(Exports) private readonly exports: Exports) {}

  @Post()
  @WorksWhenLocked()
  @WorksWhileSuspended("OWNER")
  @RequirePermission("data.export")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createExport", summary: "Export a list as CSV: up to 5,000 rows in the response, more as a stored file" })
  @ApiBody({ type: CreateExportInput })
  @ApiOkResponse({
    description: "UTF-8 CSV with a byte-order mark: the chosen columns' labels, then one line per row.",
    content: { "text/csv": { schema: { type: "string" } } },
  })
  @ApiAcceptedResponse({ type: ExportJobResponse, description: "More than 5,000 rows: the file is prepared in the background." })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  async create(@Req() req: Request, @Res() res: Response): Promise<void> {
    noQuery(req);
    const input = createExportInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    const created = await this.exports.create(actorOf(req), input.data, res);
    if (created.kind === "job") {
      res.status(202).json({ data: created.job });
      return;
    }
    res.status(200);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", attachment(created.fileName));
    // Headers are sent with the first line; a failure after that can only cut the file short.
    try {
      for await (const line of created.lines) if (!res.write(line)) await new Promise((resolve) => res.once("drain", resolve));
      res.end();
    } catch (error) {
      log.error("Streamed export stopped.", { errorCode: failureCode(error) });
      res.destroy();
    }
  }

  @Get()
  @WorksWhileSuspended("OWNER")
  @RequirePermission("data.export")
  @readOperation()
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 1024 } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listExports", summary: "List your exports, newest first" })
  @ApiOkResponse({ type: ExportListResponse })
  @errors(400, 401, 403, 404, 429, 503)
  async list(@Req() req: Request): Promise<ExportListResponse> {
    const query = listExportsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.exports.list(actorOf(req), query.data);
  }

  @Get(":exportId/file")
  @WorksWhileSuspended("OWNER")
  @RequirePermission("data.export")
  @readOperation()
  @uuidParam("exportId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "downloadExport", summary: "Download a stored export you created" })
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  @errors(400, 401, 403, 404, 429, 503)
  async download(@Req() req: Request, @Res() res: Response): Promise<void> {
    noQuery(req);
    const exportId = pathId(req, "exportId", "export");
    const file = await this.exports.download(actorOf(req), exportId);
    res.status(200);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", attachment(file.fileName));
    await pipeline(file.body, res).catch((error: unknown) => {
      log.error("Export download stopped.", { errorCode: failureCode(error) });
      res.destroy();
    });
  }
}

const attachment = (fileName: string) => `attachment; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`;
