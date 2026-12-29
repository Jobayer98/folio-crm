import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBody, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createTemplateInput, renderTemplateInput, sendNewEmailInput, sendReplyInput, updateTemplateInput } from "@folio/contracts/communication";
import { idempotencyKey } from "@folio/contracts/tenancy";
import type { Request } from "express";
import { apiError, commandOperation, errors, idempotencyKeyRequired, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, actorOf } from "../tenancy/public.js";
import { Sending } from "./sending.js";
import { MessageTemplates } from "./templates.js";
import {
  CreateTemplateInput,
  MessageTemplateListResponse,
  MessageTemplateResponse,
  QueuedEmailResponse,
  RenderTemplateInput,
  RenderedTemplateResponse,
  SendNewEmailInput,
  SendReplyInput,
  SendingAccountListResponse,
  UpdateTemplateInput,
} from "./types.js";

const keyHeader = () => ApiHeader({ name: "Idempotency-Key", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } });
function keyOf(req: Request) {
  const key = req.get("idempotency-key");
  if (key === undefined) throw idempotencyKeyRequired();
  if (!idempotencyKey.safeParse(key).success) throw apiError(400, "INVALID_INPUT", "Invalid Idempotency-Key header.");
  return key;
}

/** Sending email (BR-COM-008). Every role holds `conversations.reply`; which mailbox a member may use, the service decides. */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId")
export class SendingController {
  constructor(@Inject(Sending) private readonly sending: Sending) {}

  @Get("channel-accounts/sending")
  @RequirePermission("conversations.reply")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listSendingAccounts", summary: "List the mailboxes the caller may send from" })
  @ApiOkResponse({ type: SendingAccountListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  accounts(@Req() req: Request): Promise<SendingAccountListResponse> {
    noQuery(req);
    return this.sending.accounts(actorOf(req));
  }

  @Post("conversations")
  @HttpCode(202)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @keyHeader()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "sendNewEmail", summary: "Send an email that starts a conversation" })
  @ApiBody({ type: SendNewEmailInput })
  @ApiAcceptedResponse({ type: QueuedEmailResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  start(@Req() req: Request): Promise<QueuedEmailResponse> {
    noQuery(req);
    const key = keyOf(req);
    const input = sendNewEmailInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sending.start(actorOf(req), input.data, key);
  }

  @Post("conversations/:conversationId/messages")
  @HttpCode(202)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @keyHeader()
  @uuidParam("conversationId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "sendReply", summary: "Send an email in a conversation" })
  @ApiBody({ type: SendReplyInput })
  @ApiAcceptedResponse({ type: QueuedEmailResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  reply(@Req() req: Request): Promise<QueuedEmailResponse> {
    const conversationId = pathId(req, "conversationId", "conversation");
    noQuery(req);
    const key = keyOf(req);
    const input = sendReplyInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.sending.reply(actorOf(req), conversationId, input.data, key);
  }

  @Post("messages/:messageId/retry")
  @HttpCode(202)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("messageId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "retryMessage", summary: "Send a failed email again" })
  @ApiAcceptedResponse({ type: QueuedEmailResponse })
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  retry(@Req() req: Request): Promise<QueuedEmailResponse> {
    const messageId = pathId(req, "messageId", "message");
    noQuery(req);
    noBody(req);
    return this.sending.retry(actorOf(req), messageId);
  }
}

/** Email templates (BR-COM-010): each member's own, and shared ones that need `templates.manage` to change. */
@ApiTags("communication")
@Controller("api/v1/workspaces/:workspaceId/message-templates")
export class TemplatesController {
  constructor(@Inject(MessageTemplates) private readonly templates: MessageTemplates) {}

  @Get()
  @RequirePermission("conversations.reply")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listTemplates", summary: "List the shared email templates and the caller's own" })
  @ApiOkResponse({ type: MessageTemplateListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<MessageTemplateListResponse> {
    noQuery(req);
    return this.templates.list(actorOf(req));
  }

  @Post()
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createTemplate", summary: "Create an email template" })
  @ApiBody({ type: CreateTemplateInput })
  @ApiCreatedResponse({ type: MessageTemplateResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  create(@Req() req: Request): Promise<MessageTemplateResponse> {
    noQuery(req);
    const input = createTemplateInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.templates.create(actorOf(req), input.data);
  }

  @Patch(":templateId")
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("templateId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateTemplate", summary: "Change an email template" })
  @ApiBody({ type: UpdateTemplateInput })
  @ApiOkResponse({ type: MessageTemplateResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request): Promise<MessageTemplateResponse> {
    const templateId = pathId(req, "templateId", "template");
    noQuery(req);
    const input = updateTemplateInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.templates.update(actorOf(req), templateId, input.data);
  }

  @Delete(":templateId")
  @HttpCode(204)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("templateId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "deleteTemplate", summary: "Delete an email template" })
  @ApiNoContentResponse({ description: "Deleted." })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async delete(@Req() req: Request): Promise<void> {
    const templateId = pathId(req, "templateId", "template");
    noQuery(req);
    noBody(req);
    await this.templates.delete(actorOf(req), templateId);
  }

  @Post(":templateId/render")
  @WorksWhenLocked()
  @HttpCode(200)
  @RequirePermission("conversations.reply")
  @commandOperation()
  @uuidParam("templateId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "renderTemplate", summary: "Fill a template's fields from records the caller can see" })
  @ApiBody({ type: RenderTemplateInput })
  @ApiOkResponse({ type: RenderedTemplateResponse })
  @errors(400, 401, 402, 403, 404, 413, 429, 503)
  render(@Req() req: Request): Promise<RenderedTemplateResponse> {
    const templateId = pathId(req, "templateId", "template");
    noQuery(req);
    const input = renderTemplateInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.templates.render(actorOf(req), templateId, input.data);
  }
}
