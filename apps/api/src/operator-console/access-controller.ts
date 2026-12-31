import { operatorAccessQuery, operatorAccessRequest, operatorAccessSorts, operatorAccessView } from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { OperatorAccessRequestInput, OperatorAccessRequestListResponse, OperatorAccessRequestResponse, OperatorAccessViewInput, OperatorAccessViewResponse } from "./access-types.js";
import { sourceOf } from "./http.js";
import { enumQuery, pageQueries, parse, textQuery } from "./requests.js";
import { SupportAccessRequests } from "./support-access.js";

const filters = () => applyDecorators(textQuery("search", 100), textQuery("state"), ApiQuery({ name: "business", required: false, schema: { type: "string", format: "uuid" } }), enumQuery("sort", [...operatorAccessSorts], "-number"));
const idOf = (req: Request) => pathId(req, "accessRequestId", "access request");

/** Access to a business, which one of its Owners approves. */
@ApiTags("operator-console")
@Controller("api/v1/operator/access-requests")
export class AccessRequestsController {
  constructor(@Inject(SupportAccessRequests) private readonly requests: SupportAccessRequests) {}

  @Get()
  @Requires("support.view", "read")
  @ApiOperation({ operationId: "listAccessRequests", summary: "List requests for access to a business" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorAccessRequestListResponse })
  list(@Req() req: Request) {
    return this.requests.list(parse(operatorAccessQuery, req.query));
  }

  @Post()
  @Requires("support.access", "change")
  @ApiOperation({ operationId: "requestAccess", summary: "Ask the Owners of a business for access" })
  @ApiBody({ type: OperatorAccessRequestInput })
  @ApiCreatedResponse({ type: OperatorAccessRequestResponse })
  @errors(409)
  request(@Req() req: Request, @Body() body: unknown) {
    noQuery(req);
    return this.requests.request(parse(operatorAccessRequest, body), currentOperator(req), sourceOf(req));
  }

  @Get(":accessRequestId")
  @Requires("support.view", "read")
  @ApiOperation({ operationId: "getAccessRequest", summary: "Read a request for access, its decision and what was opened" })
  @uuidParam("accessRequestId")
  @ApiOkResponse({ type: OperatorAccessRequestResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.requests.get(idOf(req), currentOperator(req));
  }

  @Post(":accessRequestId/withdraw")
  @HttpCode(200)
  @Requires("support.access", "change")
  @ApiOperation({ operationId: "withdrawAccessRequest", summary: "Withdraw a request that nobody has answered" })
  @uuidParam("accessRequestId")
  @ApiOkResponse({ type: OperatorAccessRequestResponse })
  @errors(409)
  withdraw(@Req() req: Request) {
    noQuery(req);
    return this.requests.withdraw(idOf(req), currentOperator(req), sourceOf(req));
  }

  @Post(":accessRequestId/end")
  @HttpCode(200)
  @Requires("support.access", "change")
  @ApiOperation({ operationId: "endAccess", summary: "End access before its time is over" })
  @uuidParam("accessRequestId")
  @ApiOkResponse({ type: OperatorAccessRequestResponse })
  @errors(409)
  end(@Req() req: Request) {
    noQuery(req);
    return this.requests.end(idOf(req), currentOperator(req), sourceOf(req));
  }

  /** A change, not a read: each view adds to the operator log and to the list that the Owner sees. */
  @Post(":accessRequestId/views")
  @HttpCode(200)
  @Requires("support.access", "change")
  @ApiOperation({ operationId: "viewWithAccess", summary: "Open one approved scope" })
  @uuidParam("accessRequestId")
  @ApiBody({ type: OperatorAccessViewInput })
  @ApiOkResponse({ type: OperatorAccessViewResponse })
  @errors(409)
  view(@Req() req: Request, @Body() body: unknown) {
    noQuery(req);
    return this.requests.view(idOf(req), parse(operatorAccessView, body).scope, currentOperator(req), sourceOf(req));
  }
}
