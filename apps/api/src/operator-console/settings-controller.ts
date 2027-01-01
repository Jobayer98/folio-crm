import { settingsSections } from "@folio/contracts/platform-settings";
import { Body, Controller, Get, Inject, Put, Req } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { errors, noQuery, notFound } from "../platform/public.js";
import { Requires, currentOperator } from "./access.js";
import { sourceOf } from "./http.js";
import { OperatorSettingsInput, OperatorSettingsResponse } from "./settings-types.js";
import { Settings } from "./settings.js";

/** What holds for every business. Each section is saved by itself. */
@ApiTags("operator-console")
@Controller("api/v1/operator/settings")
export class SettingsController {
  constructor(@Inject(Settings) private readonly settings: Settings) {}

  @Get()
  @Requires("settings.view", "read")
  @ApiOperation({ operationId: "getPlatformSettings", summary: "Read the platform settings" })
  @ApiOkResponse({ type: OperatorSettingsResponse })
  get(@Req() req: Request) {
    noQuery(req);
    return this.settings.get(sourceOf(req));
  }

  /** To see the settings is needed for every section; what else, depends on the section. */
  @Put(":section")
  @Requires("settings.view", "change")
  @ApiOperation({ operationId: "updatePlatformSettings", summary: "Change one section of the platform settings" })
  @ApiParam({ name: "section", schema: { type: "string", enum: [...settingsSections] } })
  @ApiBody({ type: OperatorSettingsInput })
  @ApiOkResponse({ type: OperatorSettingsResponse })
  @errors(409)
  update(@Req() req: Request, @Body() body: unknown) {
    noQuery(req);
    const section = settingsSections.find((name) => name === req.params.section);
    if (!section) throw notFound();
    return this.settings.update(section, body, currentOperator(req), sourceOf(req));
  }
}
