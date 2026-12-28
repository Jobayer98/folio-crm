import {
  operatorFailedPaymentExport, operatorFailedPaymentQuery, operatorFailedPaymentSorts, operatorInvoiceExport, operatorInvoiceQuery, operatorInvoiceSorts, operatorOverviewQuery, operatorPaymentExport, operatorPaymentQuery, operatorPaymentSorts,
  operatorRefund, operatorRefundExport, operatorRefundQuery, operatorRefundSorts,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { mailReady } from "@folio/config/env";
import { RateLimiter, errors, noBody, noQuery, pathId, unavailable, uuidParam } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import {
  OperatorInvoiceEmailResponse, OperatorInvoiceFileResponse, OperatorInvoiceListResponse, OperatorInvoiceResponse, OperatorPaymentListResponse, OperatorRefundInput, OperatorRefundListResponse, OperatorRefundResponse,
  OperatorRetryResponse, OperatorRevenueResponse,
} from "./billing-types.js";
import { BillingRecords } from "./billing.js";
import { sourceOf } from "./http.js";
import { dayQuery, enumQuery, limitExports, pageQueries, parse, sendCsv, textQuery } from "./requests.js";

const business = () => ApiQuery({ name: "businessId", required: false, schema: { type: "string", format: "uuid" } });
const paymentFilters = () => applyDecorators(textQuery("search", 100), textQuery("status"), business(), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorPaymentSorts], "-time"));
const invoiceFilters = () => applyDecorators(textQuery("search", 100), textQuery("status"), business(), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorInvoiceSorts], "-issued"));
const failedFilters = () => applyDecorators(textQuery("search", 100), business(), enumQuery("sort", [...operatorFailedPaymentSorts], "-failed"));
const refundFilters = () => applyDecorators(textQuery("search", 100), textQuery("state"), business(), dayQuery("from"), dayQuery("to"), enumQuery("sort", [...operatorRefundSorts], "-time"));
const csvAnswer = () => ApiOkResponse({ description: "UTF-8 CSV with a byte-order mark.", content: { "text/csv": { schema: { type: "string" } } } });
const invoiceOf = (req: Request) => pathId(req, "invoiceId", "invoice");
const EMAILS_AN_HOUR = 5;

/** Invoices, payments and refunds. */
@ApiTags("operator-console")
@Controller("api/v1/operator/billing")
export class BillingRecordsController {
  constructor(
    @Inject(BillingRecords) private readonly billing: BillingRecords,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  @Get("revenue")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "getRevenue", summary: "Read what came in and went back" })
  @dayQuery("to")
  @dayQuery("from")
  @ApiOkResponse({ type: OperatorRevenueResponse })
  revenue(@Req() req: Request) {
    return this.billing.revenue(parse(operatorOverviewQuery, req.query));
  }

  @Get("payments")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "listPayments", summary: "List payments" })
  @pageQueries()
  @paymentFilters()
  @ApiOkResponse({ type: OperatorPaymentListResponse })
  payments(@Req() req: Request) {
    return this.billing.payments(parse(operatorPaymentQuery, req.query));
  }

  @Get("payments/export")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "exportPayments", summary: "List payments as CSV" })
  @paymentFilters()
  @csvAnswer()
  async exportPayments(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const filter = parse(operatorPaymentExport, req.query);
    await limitExports(this.limiter, res, currentOperator(req).id);
    return sendCsv(res, "payments", await this.billing.exportPayments(filter, currentOperator(req), sourceOf(req)));
  }

  @Post("payments/:paymentId/refund")
  @HttpCode(200)
  @Requires("billing.refund", "change")
  @ApiOperation({ operationId: "refundPayment", summary: "Give back a payment or a part of it" })
  @uuidParam("paymentId")
  @ApiBody({ type: OperatorRefundInput })
  @ApiOkResponse({ type: OperatorRefundResponse })
  @errors(409)
  refund(@Req() req: Request, @Body() body: unknown) {
    return this.billing.refund(pathId(req, "paymentId", "payment"), parse(operatorRefund, body), currentOperator(req), sourceOf(req));
  }

  @Get("invoices")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "listInvoices", summary: "List invoices" })
  @pageQueries()
  @invoiceFilters()
  @ApiOkResponse({ type: OperatorInvoiceListResponse })
  invoices(@Req() req: Request) {
    return this.billing.invoices(parse(operatorInvoiceQuery, req.query));
  }

  @Get("invoices/export")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "exportInvoices", summary: "List invoices as CSV" })
  @invoiceFilters()
  @csvAnswer()
  async exportInvoices(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const filter = parse(operatorInvoiceExport, req.query);
    await limitExports(this.limiter, res, currentOperator(req).id);
    return sendCsv(res, "invoices", await this.billing.exportInvoices(filter, currentOperator(req), sourceOf(req)));
  }

  @Get("invoices/:invoiceId")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "getInvoice", summary: "Read an invoice" })
  @uuidParam("invoiceId")
  @ApiOkResponse({ type: OperatorInvoiceResponse })
  invoice(@Req() req: Request) {
    noQuery(req);
    return this.billing.invoice(invoiceOf(req), currentOperator(req));
  }

  @Get("invoices/:invoiceId/file")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "getInvoiceFile", summary: "Get the address of the PDF" })
  @uuidParam("invoiceId")
  @ApiOkResponse({ type: OperatorInvoiceFileResponse })
  file(@Req() req: Request) {
    noQuery(req);
    return this.billing.file(invoiceOf(req));
  }

  @Post("invoices/:invoiceId/retry")
  @HttpCode(200)
  @Requires("billing.refund", "change")
  @ApiOperation({ operationId: "retryPayment", summary: "Charge the saved payment method again" })
  @uuidParam("invoiceId")
  @ApiOkResponse({ type: OperatorRetryResponse })
  @errors(409)
  retry(@Req() req: Request) {
    noBody(req);
    return this.billing.retry(invoiceOf(req), currentOperator(req), sourceOf(req));
  }

  @Post("invoices/:invoiceId/email")
  @HttpCode(200)
  @Requires("billing.refund", "change")
  @ApiOperation({ operationId: "emailInvoiceCopy", summary: "Email the Owners about an invoice" })
  @uuidParam("invoiceId")
  @ApiOkResponse({ type: OperatorInvoiceEmailResponse })
  async email(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    noBody(req);
    if (!mailReady(process.env)) throw unavailable();
    const id = invoiceOf(req);
    await this.limiter.limit(res, { name: "operator-invoice-email", key: "operator:invoice-email", hashed: id, max: EMAILS_AN_HOUR, windowSeconds: 3600, failClosed: true });
    return this.billing.email(id, currentOperator(req), sourceOf(req));
  }

  @Get("failed-payments")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "listFailedPayments", summary: "List open invoices with a failed payment" })
  @pageQueries()
  @failedFilters()
  @ApiOkResponse({ type: OperatorInvoiceListResponse })
  failed(@Req() req: Request) {
    return this.billing.failed(parse(operatorFailedPaymentQuery, req.query));
  }

  @Get("failed-payments/export")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "exportFailedPayments", summary: "List open invoices with a failed payment as CSV" })
  @failedFilters()
  @csvAnswer()
  async exportFailed(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const filter = parse(operatorFailedPaymentExport, req.query);
    await limitExports(this.limiter, res, currentOperator(req).id);
    return sendCsv(res, "failed-payments", await this.billing.exportFailed(filter, currentOperator(req), sourceOf(req)));
  }

  @Get("refunds")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "listRefunds", summary: "List refunds" })
  @pageQueries()
  @refundFilters()
  @ApiOkResponse({ type: OperatorRefundListResponse })
  refunds(@Req() req: Request) {
    return this.billing.refunds(parse(operatorRefundQuery, req.query));
  }

  @Get("refunds/export")
  @Requires("billing.view", "read")
  @ApiOperation({ operationId: "exportRefunds", summary: "List refunds as CSV" })
  @refundFilters()
  @csvAnswer()
  async exportRefunds(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const filter = parse(operatorRefundExport, req.query);
    await limitExports(this.limiter, res, currentOperator(req).id);
    return sendCsv(res, "refunds", await this.billing.exportRefunds(filter, currentOperator(req), sourceOf(req)));
  }
}
