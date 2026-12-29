import { operatorEmailDraft, operatorEmailKey, operatorEmailPreview, operatorEmailPublish, operatorEmailRestore, operatorEmailSeen } from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, notFound } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import {
  OperatorEmailDraftInput, OperatorEmailListResponse, OperatorEmailPreviewInput, OperatorEmailPreviewResponse, OperatorEmailPublishInput, OperatorEmailResponse, OperatorEmailRestoreInput, OperatorEmailSeenInput, OperatorEmailTestResponse,
} from "./email-templates-types.js";
import { EmailTemplates } from "./email-templates.js";
import { sourceOf } from "./http.js";
import { parse } from "./requests.js";

const keyParam = () => ApiParam({ name: "emailKey", schema: { type: "string", maxLength: 50 } });
function keyOf(req: Request): string {
  const key = operatorEmailKey.safeParse(req.params.emailKey);
  if (!key.success) throw notFound();
  return key.data;
}

/** The emails Folio sends to customers on its own behalf. */
@ApiTags("operator-console")
@Controller("api/v1/operator/system-emails")
export class EmailTemplatesController {
  constructor(@Inject(EmailTemplates) private readonly emails: EmailTemplates) {}

  @Get()
  @Requires("content.view", "read")
  @ApiOperation({ operationId: "listSystemEmails", summary: "List the system emails" })
  @ApiOkResponse({ type: OperatorEmailListResponse })
  list(@Req() req: Request) {
    noQuery(req);
    return this.emails.list();
  }

  @Get(":emailKey")
  @Requires("content.view", "read")
  @ApiOperation({ operationId: "getSystemEmail", summary: "Read a system email with its draft and versions" })
  @keyParam()
  @ApiOkResponse({ type: OperatorEmailResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.emails.get(keyOf(req));
  }

  @Post(":emailKey/preview")
  @HttpCode(200)
  @Requires("content.view", "change")
  @ApiOperation({ operationId: "previewSystemEmail", summary: "Show a text with sample values and what is wrong with it" })
  @keyParam()
  @ApiBody({ type: OperatorEmailPreviewInput })
  @ApiOkResponse({ type: OperatorEmailPreviewResponse })
  preview(@Req() req: Request, @Body() body: unknown) {
    return this.emails.preview(keyOf(req), parse(operatorEmailPreview, body));
  }

  @Put(":emailKey/draft")
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "saveSystemEmailDraft", summary: "Write the draft of a system email" })
  @keyParam()
  @ApiBody({ type: OperatorEmailDraftInput })
  @ApiOkResponse({ type: OperatorEmailResponse })
  @errors(409)
  save(@Req() req: Request, @Body() body: unknown) {
    return this.emails.saveDraft(keyOf(req), parse(operatorEmailDraft, body), currentOperator(req), sourceOf(req));
  }

  @Post(":emailKey/discard-draft")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "discardSystemEmailDraft", summary: "Discard the draft of a system email" })
  @keyParam()
  @ApiBody({ type: OperatorEmailSeenInput })
  @ApiOkResponse({ type: OperatorEmailResponse })
  @errors(409)
  discard(@Req() req: Request, @Body() body: unknown) {
    return this.emails.discardDraft(keyOf(req), parse(operatorEmailSeen, body).version, currentOperator(req), sourceOf(req));
  }

  @Post(":emailKey/publish")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "publishSystemEmail", summary: "Publish the draft: the next email says it" })
  @keyParam()
  @ApiBody({ type: OperatorEmailPublishInput })
  @ApiOkResponse({ type: OperatorEmailResponse })
  @errors(409)
  publish(@Req() req: Request, @Body() body: unknown) {
    return this.emails.publish(keyOf(req), parse(operatorEmailPublish, body), currentOperator(req), sourceOf(req));
  }

  @Post(":emailKey/restore")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "restoreSystemEmailVersion", summary: "Put an earlier version into the draft" })
  @keyParam()
  @ApiBody({ type: OperatorEmailRestoreInput })
  @ApiOkResponse({ type: OperatorEmailResponse })
  @errors(409)
  restore(@Req() req: Request, @Body() body: unknown) {
    return this.emails.restore(keyOf(req), parse(operatorEmailRestore, body), currentOperator(req), sourceOf(req));
  }

  @Post(":emailKey/test")
  @HttpCode(200)
  @Requires("content.manage", "change")
  @ApiOperation({ operationId: "sendTestSystemEmail", summary: "Send the draft, or the published text, to the operator's own address" })
  @keyParam()
  @ApiBody({ type: OperatorEmailSeenInput })
  @ApiOkResponse({ type: OperatorEmailTestResponse })
  @errors(409)
  test(@Req() req: Request, @Body() body: unknown) {
    return this.emails.sendTest(keyOf(req), parse(operatorEmailSeen, body).version, currentOperator(req), sourceOf(req));
  }
}
