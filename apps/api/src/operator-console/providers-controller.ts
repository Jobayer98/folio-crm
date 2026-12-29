import {
  operatorProviderCode, operatorProviderConfiguration, operatorProviderConnectionQuery, operatorProviderPage, operatorProviderSecret, operatorProviderSwitch,
} from "@folio/contracts/operator-console";
import { Body, Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, notFound } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import { OperatorDeliveryListResponse } from "./operations-types.js";
import {
  OperatorProviderConfigurationInput, OperatorProviderConnectionListResponse, OperatorProviderListResponse, OperatorProviderLogListResponse, OperatorProviderResponse, OperatorProviderSecretInput, OperatorProviderSwitchInput, OperatorProviderTestResponse,
} from "./providers-types.js";
import { Providers } from "./providers.js";
import { pageQueries, parse, textQuery } from "./requests.js";

const providerParam = () => ApiParam({ name: "provider", schema: { type: "string", maxLength: 50 } });
function providerOf(req: Request): string {
  const code = operatorProviderCode.safeParse(req.params.provider);
  if (!code.success) throw notFound();
  return code.data;
}

/** The outside services Folio works with. No answer holds more of a secret than its last four characters. */
@ApiTags("operator-console")
@Controller("api/v1/operator/providers")
export class ProvidersController {
  constructor(@Inject(Providers) private readonly providers: Providers) {}

  @Get()
  @Requires("integrations.view", "read")
  @ApiOperation({ operationId: "listProviders", summary: "List integration providers with their health" })
  @ApiOkResponse({ type: OperatorProviderListResponse })
  list(@Req() req: Request) {
    noQuery(req);
    return this.providers.list();
  }

  @Get(":provider")
  @Requires("integrations.view", "read")
  @ApiOperation({ operationId: "getProvider", summary: "Read a provider and its settings" })
  @providerParam()
  @ApiOkResponse({ type: OperatorProviderResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.providers.get(providerOf(req));
  }

  @Get(":provider/deliveries")
  @Requires("integrations.view", "read")
  @ApiOperation({ operationId: "listProviderDeliveries", summary: "List what a provider sent to its webhook" })
  @pageQueries()
  @providerParam()
  @ApiOkResponse({ type: OperatorDeliveryListResponse })
  deliveries(@Req() req: Request) {
    return this.providers.listDeliveries(providerOf(req), parse(operatorProviderPage, req.query));
  }

  @Get(":provider/connections")
  @Requires("integrations.view", "read")
  @ApiOperation({ operationId: "listProviderConnections", summary: "List the businesses connected to a provider" })
  @pageQueries()
  @textQuery("status")
  @textQuery("search", 100)
  @providerParam()
  @ApiOkResponse({ type: OperatorProviderConnectionListResponse })
  connections(@Req() req: Request) {
    return this.providers.listConnections(providerOf(req), parse(operatorProviderConnectionQuery, req.query));
  }

  @Get(":provider/logs")
  @Requires("integrations.view", "read")
  @ApiOperation({ operationId: "listProviderLogs", summary: "List changes, tests and failures of a provider" })
  @pageQueries()
  @providerParam()
  @ApiOkResponse({ type: OperatorProviderLogListResponse })
  logs(@Req() req: Request) {
    return this.providers.listLogs(providerOf(req), parse(operatorProviderPage, req.query));
  }

  @Post(":provider/test")
  @HttpCode(200)
  @Requires("integrations.manage", "change")
  @ApiOperation({ operationId: "testProvider", summary: "Test the credentials in use with a harmless request" })
  @providerParam()
  @ApiOkResponse({ type: OperatorProviderTestResponse })
  @errors(409)
  test(@Req() req: Request) {
    return this.providers.test(providerOf(req), currentOperator(req), sourceOf(req));
  }

  @Post(":provider/configure")
  @HttpCode(200)
  @Requires("integrations.manage", "change")
  @ApiOperation({ operationId: "configureProvider", summary: "Store the client ID and secret, if they pass a test" })
  @providerParam()
  @ApiBody({ type: OperatorProviderConfigurationInput })
  @ApiOkResponse({ type: OperatorProviderResponse })
  @errors(409)
  configure(@Req() req: Request, @Body() body: unknown) {
    return this.providers.configure(providerOf(req), parse(operatorProviderConfiguration, body), currentOperator(req), sourceOf(req));
  }

  @Post(":provider/rotate-secret")
  @HttpCode(200)
  @Requires("integrations.manage", "change")
  @ApiOperation({ operationId: "rotateProviderSecret", summary: "Replace the secret, if the new one passes a test" })
  @providerParam()
  @ApiBody({ type: OperatorProviderSecretInput })
  @ApiOkResponse({ type: OperatorProviderResponse })
  @errors(409)
  rotate(@Req() req: Request, @Body() body: unknown) {
    return this.providers.rotate(providerOf(req), parse(operatorProviderSecret, body), currentOperator(req), sourceOf(req));
  }

  @Post(":provider/enabled")
  @HttpCode(200)
  @Requires("integrations.manage", "change")
  @ApiOperation({ operationId: "setProviderEnabled", summary: "Switch a provider off for everyone, or on again" })
  @providerParam()
  @ApiBody({ type: OperatorProviderSwitchInput })
  @ApiOkResponse({ type: OperatorProviderResponse })
  @errors(409)
  setEnabled(@Req() req: Request, @Body() body: unknown) {
    return this.providers.setEnabled(providerOf(req), parse(operatorProviderSwitch, body), currentOperator(req), sourceOf(req));
  }
}
