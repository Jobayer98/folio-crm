import {
  operatorCouponCreate, operatorCouponEnabled, operatorCouponExport, operatorCouponQuery, operatorCouponRedemptionsQuery, operatorCouponSorts, operatorCouponUpdate,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { RateLimiter, errors, noQuery, pathId, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { OperatorCouponCountsResponse, OperatorCouponEnabledInput, OperatorCouponInput, OperatorCouponListResponse, OperatorCouponRedemptionListResponse, OperatorCouponResponse, OperatorCouponUpdateInput } from "./coupons-types.js";
import { Coupons } from "./coupons.js";
import { sourceOf } from "./http.js";
import { enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";

const filters = () => applyDecorators(textQuery("search", 100), textQuery("status"), textQuery("kind"), enumQuery("sort", [...operatorCouponSorts], "-created"));
const idOf = (req: Request) => pathId(req, "couponId", "coupon");

/** Discounts that a business gets for a code. */
@ApiTags("operator-console")
@Controller("api/v1/operator")
export class CouponsController {
  constructor(
    @Inject(Coupons) private readonly coupons: Coupons,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("coupons")
  @Requires("coupons.view", "read")
  @ApiOperation({ operationId: "listCoupons", summary: "List coupons" })
  @pageQueries()
  @filters()
  @ApiOkResponse({ type: OperatorCouponListResponse })
  list(@Req() req: Request) {
    return this.coupons.list(parse(operatorCouponQuery, req.query));
  }

  @Post("coupons")
  @Requires("coupons.manage", "change")
  @ApiOperation({ operationId: "createCoupon", summary: "Create a coupon" })
  @ApiBody({ type: OperatorCouponInput })
  @ApiCreatedResponse({ type: OperatorCouponResponse })
  @errors(409)
  create(@Req() req: Request, @Body() body: unknown) {
    return this.coupons.create(parse(operatorCouponCreate, body), currentOperator(req), sourceOf(req));
  }

  @Get("coupons/export")
  @Requires("coupons.view", "read")
  @ApiOperation({ operationId: "exportCoupons", summary: "Download the filtered coupons as CSV" })
  @filters()
  @ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } })
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const operator = currentOperator(req);
    const filter = parse(operatorCouponExport, req.query);
    await limitExports(this.limiter, res, operator.id);
    return sendCsv(res, "coupons", await this.coupons.export(filter, operator, sourceOf(req)));
  }

  @Get("coupons-summary")
  @Requires("coupons.view", "read")
  @ApiOperation({ operationId: "getCouponSummary", summary: "Count coupons, and name the plans they can be for" })
  @ApiOkResponse({ type: OperatorCouponCountsResponse })
  counts(@Req() req: Request) {
    noQuery(req);
    return this.coupons.counts();
  }

  @Get("coupons/:couponId")
  @Requires("coupons.view", "read")
  @ApiOperation({ operationId: "getCoupon", summary: "Read a coupon" })
  @uuidParam("couponId")
  @ApiOkResponse({ type: OperatorCouponResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.coupons.get(idOf(req));
  }

  @Put("coupons/:couponId")
  @Requires("coupons.manage", "change")
  @ApiOperation({ operationId: "updateCoupon", summary: "Change a coupon" })
  @uuidParam("couponId")
  @ApiBody({ type: OperatorCouponUpdateInput })
  @ApiOkResponse({ type: OperatorCouponResponse })
  @errors(409)
  update(@Req() req: Request, @Body() body: unknown) {
    return this.coupons.update(idOf(req), parse(operatorCouponUpdate, body), currentOperator(req), sourceOf(req));
  }

  @Post("coupons/:couponId/enabled")
  @HttpCode(200)
  @Requires("coupons.manage", "change")
  @ApiOperation({ operationId: "setCouponEnabled", summary: "Switch a coupon on or off" })
  @uuidParam("couponId")
  @ApiBody({ type: OperatorCouponEnabledInput })
  @ApiOkResponse({ type: OperatorCouponResponse })
  @errors(409)
  setEnabled(@Req() req: Request, @Body() body: unknown) {
    return this.coupons.setEnabled(idOf(req), parse(operatorCouponEnabled, body), currentOperator(req), sourceOf(req));
  }

  @Get("coupons/:couponId/redemptions")
  @Requires("coupons.view", "read")
  @ApiOperation({ operationId: "listCouponRedemptions", summary: "List the businesses that used a coupon" })
  @pageQueries()
  @textQuery("search", 100)
  @enumQuery("sort", ["redeemed", "-redeemed", "name", "-name"], "-redeemed")
  @uuidParam("couponId")
  @ApiOkResponse({ type: OperatorCouponRedemptionListResponse })
  redemptions(@Req() req: Request) {
    return this.coupons.redemptions(idOf(req), parse(operatorCouponRedemptionsQuery, req.query));
  }
}
