import { pipeline } from "node:stream/promises";
import { deleteFileQuery, fileParentPath, fileParentPaths, listFilesQuery, renameFileInput } from "@folio/contracts/files";
import { idempotencyKey } from "@folio/contracts/tenancy";
import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiConsumes, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { apiError, commandOperation, errors, failureCode, idempotencyKeyRequired, invalid, log, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, AcceptsCommandQuery, AcceptsMultipart, RequirePermission, actorOf } from "../tenancy/public.js";
import { Files } from "./files.js";
import { FileIntake } from "./intake.js";
import type { FileParentRef } from "./parents.js";
import { FileListResponse, FileResponse, RenameFileInput, StorageUsageResponse, UploadFileForm } from "./types.js";
import { expectedBytes, receiveFile } from "./upload.js";

const parentParam = () => ApiParam({ name: "parentType", required: true, schema: { type: "string", enum: Object.keys(fileParentPaths) } });

function parentOf(req: Request): FileParentRef {
  const path = fileParentPath.safeParse(req.params.parentType);
  if (!path.success) throw apiError(400, "INVALID_INPUT", "Files belong to leads, contacts, companies and deals.");
  return { type: fileParentPaths[path.data], id: pathId(req, "parentId", "record") };
}

/** RFC 6266: a plain name for old readers and the real one, percent-encoded, for all others. */
const attachment = (name: string) => {
  const encoded = encodeURIComponent(name).replace(/['()*!]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${name.replace(/[^A-Za-z0-9 ._-]/g, "_")}"; filename*=UTF-8''${encoded}`;
};

/**
 * Files of records. The routes admit whoever holds the permission for any kind of record; which record it is, and whether
 * this member may see or change it, the service asks the record's owner (BR-FIL-008).
 */
@ApiTags("files")
@Controller("api/v1/workspaces/:workspaceId")
export class FilesController {
  constructor(
    @Inject(Files) private readonly files: Files,
    @Inject(FileIntake) private readonly intake: FileIntake,
  ) {}

  @Get("files/usage")
  @PartOf("files")
  @RequirePermission("workspace.settings.update")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getStorageUsage", summary: "See how much of its file storage the workspace uses" })
  @ApiOkResponse({ type: StorageUsageResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async usage(@Req() req: Request): Promise<StorageUsageResponse> {
    noQuery(req);
    return { data: await this.files.usage(actorOf(req)) };
  }

  @Get(":parentType/:parentId/files")
  @PartOf("files")
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read")
  @readOperation()
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", minLength: 1, maxLength: 512 } })
  @uuidParam("parentId")
  @parentParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listFiles", summary: "List a record's files" })
  @ApiOkResponse({ type: FileListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<FileListResponse> {
    const parent = parentOf(req);
    const query = listFilesQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.files.list(actorOf(req), parent, query.data);
  }

  @Post(":parentType/:parentId/files")
  @PartOf("files")
  @RequirePermission("leads.update", "contacts.update", "companies.update", "deals.update")
  @AcceptsMultipart()
  @commandOperation()
  @ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } })
  @uuidParam("parentId")
  @parentParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "uploadFile", summary: "Attach a file to a record" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: UploadFileForm })
  @ApiCreatedResponse({ type: FileResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async upload(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<FileResponse> {
    const parent = parentOf(req);
    noQuery(req);
    const key = req.get("idempotency-key");
    if (key === undefined) throw idempotencyKeyRequired();
    if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
    const result = await this.files.upload(actorOf(req), parent, key, {
      expectedBytes: expectedBytes(req),
      receive: (store, discard) => receiveFile(req, this.intake.limits.fileBytes, store, discard),
    });
    res.status(result.status);
    return result.body;
  }

  @Get("files/:fileId/content")
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read", "conversations.read")
  @readOperation()
  @uuidParam("fileId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "downloadFile", summary: "Download a file that passed the malware check" })
  @ApiOkResponse({ description: "The file, always as a download.", content: { "*/*": { schema: { type: "string", format: "binary" } } } })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async download(@Req() req: Request, @Res() res: Response): Promise<void> {
    noQuery(req);
    const file = await this.files.download(actorOf(req), pathId(req, "fileId", "file"));
    res.status(200);
    res.setHeader("Content-Type", file.type);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Content-Disposition", attachment(file.name));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    await pipeline(file.body, res).catch((error: unknown) => {
      log.error("A file download stopped.", { errorCode: failureCode(error) });
      res.destroy();
    });
  }

  @Patch("files/:fileId")
  @PartOf("files")
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("fileId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "renameFile", summary: "Rename a file" })
  @ApiBody({ type: RenameFileInput })
  @ApiOkResponse({ type: FileResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async rename(@Req() req: Request): Promise<FileResponse> {
    const fileId = pathId(req, "fileId", "file");
    noQuery(req);
    const input = renameFileInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.files.rename(actorOf(req), fileId, input.data) };
  }

  @Delete("files/:fileId")
  @PartOf("files")
  @RequirePermission("leads.read", "contacts.read", "companies.read", "deals.read")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("fileId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteFile", summary: "Delete a file" })
  @ApiNoContentResponse({ description: "Deleted." })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async delete(@Req() req: Request): Promise<void> {
    const fileId = pathId(req, "fileId", "file");
    noBody(req);
    const query = deleteFileQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    await this.files.delete(actorOf(req), fileId, query.data.expectedVersion);
  }

  @Post("files/:fileId/rescan")
  @PartOf("files")
  @RequirePermission("leads.update", "contacts.update", "companies.update", "deals.update")
  @HttpCode(202)
  @commandOperation()
  @uuidParam("fileId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "retryFileScan", summary: "Check a file again after its malware check failed" })
  @ApiAcceptedResponse({ type: FileResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async rescan(@Req() req: Request): Promise<FileResponse> {
    const fileId = pathId(req, "fileId", "file");
    noQuery(req);
    noBody(req);
    return { data: await this.files.rescan(actorOf(req), fileId) };
  }
}
