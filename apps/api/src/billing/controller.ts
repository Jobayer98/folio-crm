import { Controller, Get, Header, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiBody, ApiExcludeController, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { createCheckoutInput } from "@folio/contracts/billing";
import type { Request, Response } from "express";
import { RequestAuthentication } from "../auth/public.js";
import { MAX_PUBLIC_BODY, RateLimiter, apiError, commandOperation, errors, invalid, noBody, noQuery, readCapped, readOperation, uuidParam } from "../platform/public.js";
import { RequirePermission, WorksWhenLocked, WorksWhileSuspended, actorOf } from "../tenancy/public.js";
import { Payments } from "./payments.js";
import { BillingInvoiceListResponse, BillingPlanListResponse, BillingRedirectResponse, BillingResponse, CreateCheckoutInput } from "./types.js";

/** Settings → Billing (BR-BIL-009): Owners and Admins read, only an Owner changes. Paying works while locked. */
@ApiTags("billing")
@Controller("api/v1/workspaces/:workspaceId/billing")
export class BillingController {
  constructor(@Inject(Payments) private readonly payments: Payments) {}

  @Get()
  @WorksWhileSuspended("OWNER")
  @RequirePermission("billing.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getBilling", summary: "Get the workspace's plan, state, seats and usage" })
  @ApiOkResponse({ type: BillingResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  get(@Req() req: Request): Promise<BillingResponse> {
    noQuery(req);
    return this.payments.overview(actorOf(req));
  }

  @Post("checkout")
  @WorksWhileSuspended("OWNER")
  @WorksWhenLocked()
  @RequirePermission("billing.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createCheckout", summary: "Start paying for a plan; returns the payment provider's page" })
  @ApiBody({ type: CreateCheckoutInput })
  @ApiOkResponse({ type: BillingRedirectResponse })
  @errors(400, 401, 403, 404, 409, 413, 429, 503)
  async checkout(@Req() req: Request): Promise<BillingRedirectResponse> {
    noQuery(req);
    const input = createCheckoutInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.payments.checkout(actorOf(req), input.data);
  }

  @Post("portal")
  @WorksWhileSuspended("OWNER")
  @WorksWhenLocked()
  @RequirePermission("billing.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createPortalSession", summary: "Open the payment provider's page for plan, seats, card and cancellation" })
  @ApiOkResponse({ type: BillingRedirectResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  async portal(@Req() req: Request): Promise<BillingRedirectResponse> {
    noQuery(req);
    noBody(req);
    return this.payments.portal(actorOf(req));
  }

  @Get("invoices")
  @WorksWhileSuspended("OWNER")
  @RequirePermission("billing.read")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listBillingInvoices", summary: "List the latest invoices for Folio, newest first" })
  @ApiOkResponse({ type: BillingInvoiceListResponse })
  @errors(400, 401, 403, 404, 409, 429, 503)
  async invoices(@Req() req: Request): Promise<BillingInvoiceListResponse> {
    noQuery(req);
    return this.payments.invoices(actorOf(req));
  }
}

/** The plans on offer, the same for everyone who is signed in. */
@ApiTags("billing")
@Controller("api/v1/billing")
export class BillingPlansController {
  constructor(
    @Inject(Payments) private readonly payments: Payments,
    @Inject(RequestAuthentication) private readonly auth: RequestAuthentication,
  ) {}

  @Get("plans")
  @Header("Cache-Control", "no-store")
  @readOperation()
  @ApiOperation({ operationId: "listPlans", summary: "List the plans on offer" })
  @ApiOkResponse({ type: BillingPlanListResponse })
  @errors(401, 409, 429, 503)
  async list(@Req() req: Request): Promise<BillingPlanListResponse> {
    await this.auth.authenticate(req);
    return this.payments.plans();
  }
}

/**
 * The payment provider's reports: `POST /hooks/billing`, outside the workspace API and its contract bundle. It takes
 * them for locked workspaces too, since a payment is what unlocks one. A request that does not prove its sender is 400.
 */
@ApiExcludeController()
@Controller("hooks/billing")
export class BillingWebhookController {
  constructor(
    @Inject(Payments) private readonly payments: Payments,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Post()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async receive(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.payments.assertReceives();
    // The provider sends for every workspace from a few addresses, so the limit is wide.
    await this.limiter.limit(res, { name: "public-address", key: "public:billing.webhook:address", hashed: req.ip ?? "unknown", max: 1200, windowSeconds: 60, failClosed: true });
    const news = this.payments.read(await readCapped(req, res, MAX_PUBLIC_BODY), req.get("stripe-signature"));
    if (!news) throw apiError(400, "INVALID_SIGNATURE", "The signature does not match.");
    await this.payments.receive(news);
    return { received: true };
  }
}
