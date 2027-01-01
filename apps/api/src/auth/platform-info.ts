import { registrationModes } from "@folio/contracts/platform-settings";
import { Controller, Get, Header, Inject, Req } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { PlatformSettings, errors, noQuery } from "../platform/public.js";

export class PlatformInfo {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) productName!: string;
  @ApiProperty({ type: String, pattern: "^#[0-9a-f]{6}$", nullable: true }) accentColor!: string | null;
  @ApiProperty({ type: Boolean }) poweredBy!: boolean;
  @ApiProperty({ type: String, nullable: true }) statusPageUrl!: string | null;
  @ApiProperty({ type: String }) defaultTimezone!: string;
  @ApiProperty({ type: String, enum: [...registrationModes] }) registration!: string;
  @ApiProperty({ type: "integer", minimum: 12, maximum: 128 }) passwordMinLength!: number;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 50 }) workspacesPerUser!: number;
}
export class PlatformInfoResponse {
  @ApiProperty({ type: PlatformInfo }) data!: PlatformInfo;
}

/** What the pages need to know before anybody signs in. Everybody may read it; it says nothing about how Folio is guarded. */
@ApiTags("auth")
@Controller("api/v1/platform")
export class PlatformInfoController {
  constructor(@Inject(PlatformSettings) private readonly settings: PlatformSettings) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ operationId: "getPlatformInfo", summary: "Read the platform's name, look and registration rules" })
  @ApiOkResponse({ type: PlatformInfoResponse })
  @errors(400)
  async get(@Req() req: Request): Promise<PlatformInfoResponse> {
    noQuery(req);
    const { general, branding, registration, security } = await this.settings.readAll();
    return {
      data: {
        name: general.platformName,
        productName: branding.productName,
        accentColor: branding.accentColor,
        poweredBy: branding.poweredBy,
        statusPageUrl: general.statusPageUrl,
        defaultTimezone: general.defaultTimezone,
        registration: registration.mode,
        passwordMinLength: security.userPasswordLength,
        workspacesPerUser: registration.workspacesPerUser,
      },
    };
  }
}
