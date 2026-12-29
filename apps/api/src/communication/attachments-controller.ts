import { copyFileToAttachmentInput } from "@folio/contracts/communication";
import { Controller, Delete, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiConsumes, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { UploadFileForm, expectedBytes, receiveFile } from "../files/public.js";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { AcceptsMultipart, RequirePermission, actorOf } from "../tenancy/public.js";
import { Attachments } from "./attachments.js";
import { CopyFileToAttachmentInput, EmailAttachmentResponse } from "./types.js";

/** Files of emails (BR-COM-015): added while writing, followed until they are checked, and fetched again or deleted. */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId/email-attachments")
export class AttachmentsController {
  constructor(@Inject(Attachments) private readonly attachments: Attachments) {}

  @Post()
  @RequirePermission("conversations.reply")
  @AcceptsMultipart()
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "uploadEmailAttachment", summary: "Add a file to an email that is being written" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({ type: UploadFileForm })
  @ApiCreatedResponse({ type: EmailAttachmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async upload(@Req() req: Request): Promise<EmailAttachmentResponse> {
    noQuery(req);
    return { data: await this.attachments.upload(actorOf(req), expectedBytes(req), (store, discard) => receiveFile(req, this.attachments.fileBytes, store, discard)) };
  }

  @Post("from-file")
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "copyFileToAttachment", summary: "Add a copy of a record's file to an email that is being written" })
  @ApiBody({ type: CopyFileToAttachmentInput })
  @ApiCreatedResponse({ type: EmailAttachmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async copy(@Req() req: Request): Promise<EmailAttachmentResponse> {
    noQuery(req);
    const input = copyFileToAttachmentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.attachments.copy(actorOf(req), input.data.fileId) };
  }

  @Get(":attachmentId")
  @RequirePermission("conversations.reply")
  @readOperation()
  @uuidParam("attachmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getEmailAttachment", summary: "Follow the check of an email's file" })
  @ApiOkResponse({ type: EmailAttachmentResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async get(@Req() req: Request): Promise<EmailAttachmentResponse> {
    const id = pathId(req, "attachmentId", "attachment");
    noQuery(req);
    return { data: await this.attachments.get(actorOf(req), id) };
  }

  @Delete(":attachmentId")
  @HttpCode(204)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("attachmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteEmailAttachment", summary: "Remove a file from a draft, or delete the content of an email's file" })
  @ApiNoContentResponse({ description: "Deleted." })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async delete(@Req() req: Request): Promise<void> {
    const id = pathId(req, "attachmentId", "attachment");
    noQuery(req);
    noBody(req);
    await this.attachments.delete(actorOf(req), id);
  }

  @Post(":attachmentId/retry")
  @HttpCode(202)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("attachmentId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "retryEmailAttachment", summary: "Fetch a received file again" })
  @ApiAcceptedResponse({ type: EmailAttachmentResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async retry(@Req() req: Request): Promise<EmailAttachmentResponse> {
    const id = pathId(req, "attachmentId", "attachment");
    noQuery(req);
    noBody(req);
    return { data: await this.attachments.retry(actorOf(req), id) };
  }
}
