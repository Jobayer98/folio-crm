import { saveBookingPageInput } from "@folio/contracts/booking";
import { Controller, Get, Header, HttpCode, Inject, Post, Put, Req, Res, applyDecorators } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { PublicEndpoint, commandOperation, errors, invalid, noQuery, readOperation, uuidParam, type PublicEndpointOptions, type PublicRequest } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { BookingPages } from "./booking-pages.js";
import { BOOK_ENDPOINT, Bookings, CANCEL_ENDPOINT, LINK_ENDPOINT, LINK_SLOTS_ENDPOINT, PAGE_ENDPOINT, PAGE_SLOTS_ENDPOINT, RESCHEDULE_ENDPOINT } from "./bookings.js";
import { BookSlotInput, BookedSlotResponse, BookingPageListResponse, BookingPageResponse, BookingResponse, PublicBookingPageResponse, RescheduleBookingInput, SaveBookingPageInput, SlotListResponse } from "./types.js";

/** A member's own booking page and those of the teams they lead. Which teams, the service decides (BR-CAL-009). */
@ApiTags("calendar")
@Controller("api/v1/workspaces/:workspaceId/booking-pages")
@PartOf("calendar")
export class BookingPagesController {
  constructor(@Inject(BookingPages) private readonly pages: BookingPages) {}

  @Get()
  @RequirePermission("booking-pages.manage")
  @readOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listBookingPages", summary: "List the booking pages the caller manages" })
  @ApiOkResponse({ type: BookingPageListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request): Promise<BookingPageListResponse> {
    noQuery(req);
    return this.pages.list(actorOf(req));
  }

  @Put()
  @RequirePermission("booking-pages.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "saveBookingPage", summary: "Create or change a booking page" })
  @ApiBody({ type: SaveBookingPageInput })
  @ApiOkResponse({ type: BookingPageResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  save(@Req() req: Request): Promise<BookingPageResponse> {
    noQuery(req);
    const input = saveBookingPageInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.pages.save(actorOf(req), input.data);
  }
}

const NO_INDEX = "noindex, nofollow";
const read = { maxBodyBytes: 0, contentTypes: [] };
const write = { maxBodyBytes: 16 * 1024, contentTypes: ["application/json"] };
// A page's server names the visitor it reads for, so each limit by address is a visitor's own.
const open = (options: Omit<PublicEndpointOptions, "module" | "whenClosed">) =>
  applyDecorators(PublicEndpoint({ ...options, module: "calendar", whenClosed: "tell" }), Header("X-Robots-Tag", NO_INDEX));
const slugParam = (name: string) => ApiParam({ name, required: true, schema: { type: "string", maxLength: 60, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" } });
const pageParams = () => applyDecorators(slugParam("workspaceSlug"), slugParam("pageSlug"));
const tokenParam = () => ApiParam({ name: "token", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } });
const fromQuery = () => ApiQuery({ name: "from", required: false, schema: { type: "string", format: "date-time" } });

/** What a booking page calls. No session, no cookie; an unknown address is one uniform 404. */
@ApiTags("calendar")
@Controller("public/booking-pages/:workspaceSlug/:pageSlug")
export class PublicBookingPagesController {
  constructor(@Inject(Bookings) private readonly bookings: Bookings) {}

  @Get()
  @open({ name: PAGE_ENDPOINT, target: "slugs", ...read, perAddress: 600, perTarget: 3000 })
  @pageParams()
  @ApiOperation({ operationId: "getPublicBookingPage", summary: "What a booking page shows" })
  @ApiOkResponse({ type: PublicBookingPageResponse })
  @errors(404, 429, 503)
  show(@Req() req: PublicRequest): Promise<PublicBookingPageResponse> {
    return this.bookings.show(req.publicTarget);
  }

  @Get("slots")
  @open({ name: PAGE_SLOTS_ENDPOINT, target: "slugs", ...read, perAddress: 60, perTarget: 600 })
  @fromQuery()
  @ApiQuery({ name: "type", required: true, schema: { type: "string", format: "uuid" } })
  @pageParams()
  @ApiOperation({ operationId: "getPublicSlots", summary: "List the free times of a meeting type" })
  @ApiOkResponse({ type: SlotListResponse })
  @errors(400, 404, 429, 503)
  slots(@Req() req: PublicRequest): Promise<SlotListResponse> {
    return this.bookings.slots(req.publicTarget, req.query);
  }

  @Post("bookings")
  @open({ name: BOOK_ENDPOINT, target: "slugs", ...write, perAddress: 10, perTarget: 60 })
  @pageParams()
  @ApiOperation({ operationId: "bookSlot", summary: "Book a free time" })
  @ApiBody({ type: BookSlotInput })
  @ApiCreatedResponse({ type: BookedSlotResponse })
  @errors(400, 404, 409, 413, 415, 429, 503)
  book(@Req() req: PublicRequest, @Res({ passthrough: true }) res: Response): Promise<BookedSlotResponse> {
    return this.bookings.book(req.publicTarget, req, res);
  }
}

/** What a visitor's private link opens: the one meeting they booked, until it begins (BR-CAL-008). */
@ApiTags("calendar")
@Controller("public/bookings/:token")
export class BookingLinksController {
  constructor(@Inject(Bookings) private readonly bookings: Bookings) {}

  @Get()
  @open({ name: LINK_ENDPOINT, target: "token", ...read, perAddress: 120, perTarget: 120 })
  @tokenParam()
  @ApiOperation({ operationId: "getBooking", summary: "What a visitor's private link shows" })
  @ApiOkResponse({ type: BookingResponse })
  @errors(404, 429, 503)
  show(@Req() req: PublicRequest): Promise<BookingResponse> {
    return this.bookings.showBooking(req.publicTarget);
  }

  @Get("slots")
  @open({ name: LINK_SLOTS_ENDPOINT, target: "token", ...read, perAddress: 60, perTarget: 60 })
  @fromQuery()
  @tokenParam()
  @ApiOperation({ operationId: "getBookingSlots", summary: "List the free times a booking can move to" })
  @ApiOkResponse({ type: SlotListResponse })
  @errors(400, 404, 429, 503)
  slots(@Req() req: PublicRequest): Promise<SlotListResponse> {
    return this.bookings.bookingSlots(req.publicTarget, req.query);
  }

  @Post("reschedule")
  @HttpCode(200)
  @open({ name: RESCHEDULE_ENDPOINT, target: "token", ...write, perAddress: 10, perTarget: 10 })
  @tokenParam()
  @ApiOperation({ operationId: "rescheduleBooking", summary: "Move a booking to another free time" })
  @ApiBody({ type: RescheduleBookingInput })
  @ApiOkResponse({ type: BookingResponse })
  @errors(400, 404, 409, 413, 415, 429, 503)
  reschedule(@Req() req: PublicRequest, @Res({ passthrough: true }) res: Response): Promise<BookingResponse> {
    return this.bookings.reschedule(req.publicTarget, req, res);
  }

  @Post("cancel")
  @HttpCode(204)
  @open({ name: CANCEL_ENDPOINT, target: "token", ...read, perAddress: 10, perTarget: 10 })
  @tokenParam()
  @ApiOperation({ operationId: "cancelBooking", summary: "Cancel a booking" })
  @ApiNoContentResponse({ description: "Canceled." })
  @errors(404, 409, 429, 503)
  cancel(@Req() req: PublicRequest): Promise<void> {
    return this.bookings.cancel(req.publicTarget);
  }
}
