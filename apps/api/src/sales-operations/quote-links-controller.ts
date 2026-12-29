import { pipeline } from "node:stream/promises";
import { Controller, Delete, Get, Header, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { createQuoteLinkInput, listQuoteDocumentsQuery } from "@folio/contracts/sales-operations";
import type { Request, Response } from "express";
import { PublicEndpoint, commandOperation, errors, failureCode, invalid, log, noBody, noQuery, pathId, readOperation, uuidParam, type PublicRequest } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { LINK_PDF_ENDPOINT, LINK_VIEW_ENDPOINT, QuoteLinks } from "./quote-links.js";
import { CreateQuoteLinkInput, CreatedQuoteLinkResponse, QuoteDocumentListResponse, SharedQuoteResponse } from "./types.js";

const recordQuery = (name: string) => ApiQuery({ name, required: false, schema: { type: "string", format: "uuid" } });

/** Links to quotes, and the PDFs an email can carry. Which quotes a member may share, the service decides. */
@ApiTags("sales-operations")
@Controller("api/v1/workspaces/:workspaceId")
@PartOf("sales_operations")
export class QuoteLinksController {
  constructor(@Inject(QuoteLinks) private readonly links: QuoteLinks) {}

  @Post("quotes/:quoteId/links")
  @RequirePermission("deals.update")
  @commandOperation()
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createQuoteLink", summary: "Create a view-only link to a quote" })
  @ApiBody({ type: CreateQuoteLinkInput })
  @ApiCreatedResponse({ type: CreatedQuoteLinkResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  async create(@Req() req: Request): Promise<CreatedQuoteLinkResponse> {
    const quoteId = pathId(req, "quoteId", "quote");
    noQuery(req);
    const input = createQuoteLinkInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return { data: await this.links.create(actorOf(req), quoteId, input.data.expiresOn) };
  }

  @Delete("quotes/:quoteId/links/:linkId")
  @RequirePermission("deals.update")
  @HttpCode(204)
  @commandOperation()
  @uuidParam("linkId")
  @uuidParam("quoteId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "revokeQuoteLink", summary: "Stop a link to a quote" })
  @ApiNoContentResponse({ description: "Revoked." })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async revoke(@Req() req: Request): Promise<void> {
    const [quoteId, linkId] = [pathId(req, "quoteId", "quote"), pathId(req, "linkId", "link")];
    noQuery(req);
    noBody(req);
    await this.links.revoke(actorOf(req), quoteId, linkId);
  }

  @Get("quote-documents")
  @RequirePermission("deals.read")
  @readOperation()
  @recordQuery("companyId")
  @recordQuery("contactId")
  @recordQuery("dealId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listQuoteDocuments", summary: "List the quote PDFs of a contact's, company's or deal's deals" })
  @ApiOkResponse({ type: QuoteDocumentListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  async documents(@Req() req: Request): Promise<QuoteDocumentListResponse> {
    const query = listQuoteDocumentsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return { data: await this.links.documents(actorOf(req), query.data) };
  }
}

const tokenParam = () => ApiParam({ name: "token", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } });
const NO_INDEX = "noindex, nofollow";

/** What a link opens. No session, no cookie; an unknown, expired or revoked link is one uniform 404. */
@ApiTags("sales-operations")
@Controller("public/quotes")
export class SharedQuotesController {
  constructor(@Inject(QuoteLinks) private readonly links: QuoteLinks) {}

  @Get(":token")
  // The page's server names the visitor it reads for, so this is each visitor's own share.
  @PublicEndpoint({ name: LINK_VIEW_ENDPOINT, module: "sales_operations", target: "token", maxBodyBytes: 0, contentTypes: [], perAddress: 600, perTarget: 120 })
  @Header("X-Robots-Tag", NO_INDEX)
  @tokenParam()
  @ApiOperation({ operationId: "viewSharedQuote", summary: "What a shared quote's page shows" })
  @ApiOkResponse({ type: SharedQuoteResponse })
  @errors(404, 429, 503)
  async show(@Req() req: PublicRequest): Promise<SharedQuoteResponse> {
    return { data: await this.links.show(req.publicTarget) };
  }

  @Get(":token/pdf")
  @PublicEndpoint({ name: LINK_PDF_ENDPOINT, module: "sales_operations", target: "token", maxBodyBytes: 0, contentTypes: [], perAddress: 120, perTarget: 60 })
  @tokenParam()
  @ApiOperation({ operationId: "downloadSharedQuotePdf", summary: "Download a shared quote's PDF" })
  @ApiOkResponse({ description: "The PDF, always as a download.", content: { "application/pdf": { schema: { type: "string", format: "binary" } } } })
  @errors(404, 429, 503)
  async pdf(@Req() req: PublicRequest, @Res() res: Response): Promise<void> {
    const file = await this.links.download(req.publicTarget);
    res.status(200);
    res.setHeader("Content-Type", file.type);
    res.setHeader("Content-Length", String(file.size));
    // The name comes from the quote's number, which has only letters, digits, dots, dashes and underscores left in it.
    res.setHeader("Content-Disposition", `attachment; filename="${file.name}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Robots-Tag", NO_INDEX);
    await pipeline(file.body, res).catch((error: unknown) => {
      log.error("A file download stopped.", { errorCode: failureCode(error) });
      res.destroy();
    });
  }
}
