import { Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req } from "@nestjs/common";
import { ApiBody, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { archiveProductQuery, createProductInput, listProductsQuery, restoreProductInput, updateProductInput } from "@folio/contracts/sales-operations";
import type { Request } from "express";
import { commandOperation, errors, invalid, noBody, noQuery, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, AcceptsCommandQuery, RequirePermission, actorOf } from "../tenancy/public.js";
import { Products } from "./products.js";
import { CreateProductInput, ProductListResponse, ProductResponse, RestoreProductInput, UpdateProductInput } from "./types.js";

/** The product catalog. Every member reads it; `products.manage` changes it (BR-SOP-001). */
@ApiTags("sales-operations")
@Controller("api/v1/workspaces/:workspaceId/products")
@PartOf("sales_operations")
export class ProductsController {
  constructor(@Inject(Products) private readonly products: Products) {}

  @Get()
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000 } })
  @ApiQuery({ name: "q", required: false, schema: { type: "string", minLength: 1, maxLength: 100 } })
  @ApiQuery({ name: "active", required: false, schema: { type: "string", enum: ["true", "false"] } })
  @ApiQuery({ name: "status", required: false, schema: { type: "string", enum: ["active", "archived", "all"], default: "active" } })
  @ApiQuery({ name: "direction", required: false, schema: { type: "string", enum: ["asc", "desc"], default: "asc" } })
  @ApiQuery({ name: "sort", required: false, schema: { type: "string", enum: ["name", "sku", "unitPrice"], default: "name" } })
  @ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } })
  @ApiQuery({ name: "cursor", required: false, schema: { type: "string", maxLength: 512 } })
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "listProducts", summary: "List the products and services the workspace sells" })
  @ApiOkResponse({ type: ProductListResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  list(@Req() req: Request) {
    const query = listProductsQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    return this.products.list(actorOf(req), query.data);
  }

  @Post()
  @RequirePermission("products.manage")
  @commandOperation()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "createProduct", summary: "Add a product or service" })
  @ApiBody({ type: CreateProductInput })
  @ApiCreatedResponse({ type: ProductResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  create(@Req() req: Request) {
    noQuery(req);
    const input = createProductInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.products.create(actorOf(req), input.data);
  }

  @Get(":productId")
  @RequirePermission("workspace.settings.read")
  @readOperation()
  @uuidParam("productId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getProduct", summary: "Get a product" })
  @ApiOkResponse({ type: ProductResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request) {
    const productId = pathId(req, "productId", "product");
    noQuery(req);
    return this.products.get(actorOf(req), productId);
  }

  @Patch(":productId")
  @RequirePermission("products.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("productId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "updateProduct", summary: "Change a product" })
  @ApiBody({ type: UpdateProductInput })
  @ApiOkResponse({ type: ProductResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  update(@Req() req: Request) {
    const productId = pathId(req, "productId", "product");
    noQuery(req);
    const input = updateProductInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.products.update(actorOf(req), productId, input.data);
  }

  @Delete(":productId")
  @RequirePermission("products.manage")
  @AcceptsCommandQuery("expectedVersion")
  @HttpCode(204)
  @commandOperation()
  @ApiQuery({ name: "expectedVersion", required: true, schema: { type: "integer", minimum: 1, maximum: 2147483647 } })
  @uuidParam("productId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "archiveProduct", summary: "Archive a product" })
  @ApiNoContentResponse()
  @errors(400, 401, 402, 403, 404, 409, 429, 503)
  async archive(@Req() req: Request) {
    const productId = pathId(req, "productId", "product");
    const query = archiveProductQuery.safeParse(req.query);
    if (!query.success) throw invalid(query.error);
    noBody(req);
    await this.products.archive(actorOf(req), productId, query.data.expectedVersion);
  }

  @Post(":productId/restore")
  @RequirePermission("products.manage")
  @HttpCode(200)
  @commandOperation()
  @uuidParam("productId")
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "restoreProduct", summary: "Restore an archived product" })
  @ApiBody({ type: RestoreProductInput })
  @ApiOkResponse({ type: ProductResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  restore(@Req() req: Request) {
    const productId = pathId(req, "productId", "product");
    noQuery(req);
    const input = restoreProductInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.products.restore(actorOf(req), productId, input.data.expectedVersion);
  }
}
