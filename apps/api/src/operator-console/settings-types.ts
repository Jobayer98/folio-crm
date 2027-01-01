import { billingCurrencies, registrationModes, settingsLimits as limits, type SettingsSection, type SettingsValues } from "@folio/contracts/platform-settings";
import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from "@nestjs/swagger";

const on = { type: Boolean } as const;
const address = { type: String, maxLength: 254, nullable: true } as const;
const whole = ({ min, max }: { min: number; max: number }) => ({ type: "integer", minimum: min, maximum: max }) as const;
const lines = (most: number) => ({ type: [String], maxItems: most }) as ApiPropertyOptions;

export class OperatorGeneralSettings implements Record<keyof SettingsValues["general"], unknown> {
  @ApiProperty({ type: String, minLength: 1, maxLength: limits.platformName }) platformName!: string;
  @ApiProperty(address) supportEmail!: string | null;
  @ApiProperty({ type: String, maxLength: 64 }) defaultTimezone!: string;
  @ApiProperty({ type: String, enum: [...billingCurrencies], nullable: true }) billingCurrency!: string | null;
  @ApiProperty({ type: String, maxLength: limits.address, nullable: true }) statusPageUrl!: string | null;
}
export class OperatorBrandingSettings implements Record<keyof SettingsValues["branding"], unknown> {
  @ApiProperty({ type: String, minLength: 1, maxLength: limits.productName }) productName!: string;
  @ApiProperty({ type: String, pattern: "^#[0-9a-fA-F]{6}$", nullable: true }) accentColor!: string | null;
  @ApiProperty({ type: String, maxLength: limits.emailFooter }) emailFooter!: string;
  @ApiProperty(on) poweredBy!: boolean;
}
export class OperatorSubscriptionSettings implements Record<keyof SettingsValues["subscriptions"], unknown> {
  @ApiProperty({ type: String, maxLength: 40, nullable: true }) defaultPlan!: string | null;
  @ApiProperty(whole(limits.trialDays)) trialDays!: number;
  @ApiProperty(whole(limits.graceDays)) graceDays!: number;
}
export class OperatorNoticeSettings implements Record<keyof SettingsValues["notifications"], unknown> {
  @ApiProperty(on) paymentFailed!: boolean;
  @ApiProperty(on) disputes!: boolean;
  @ApiProperty(on) newBusiness!: boolean;
  @ApiProperty(on) suspensions!: boolean;
  @ApiProperty(on) incidents!: boolean;
  @ApiProperty(on) deadJobs!: boolean;
  @ApiProperty(on) accessDecisions!: boolean;
  @ApiProperty(on) unassignedTickets!: boolean;
  @ApiProperty(on) weeklySummary!: boolean;
}
export class OperatorSecuritySettings implements Record<keyof SettingsValues["security"], unknown> {
  @ApiProperty({ type: Boolean, enum: [true] }) administratorCode!: boolean;
  @ApiProperty(whole(limits.adminSessionHours)) adminSessionHours!: number;
  @ApiProperty(whole(limits.adminIdleMinutes)) adminIdleMinutes!: number;
  @ApiProperty(lines(limits.networks)) allowedNetworks!: string[];
  @ApiProperty(whole(limits.userPasswordLength)) userPasswordLength!: number;
  @ApiProperty(whole(limits.userSessionDays)) userSessionDays!: number;
  @ApiProperty(whole(limits.userLockAfter)) userLockAfter!: number;
}
export class OperatorRegistrationSettings implements Record<keyof SettingsValues["registration"], unknown> {
  @ApiProperty({ type: String, enum: [...registrationModes] }) mode!: string;
  @ApiProperty(lines(limits.domains)) blockedDomains!: string[];
  @ApiProperty(whole(limits.workspacesPerUser)) workspacesPerUser!: number;
}
export class OperatorEmailSettings implements Record<keyof SettingsValues["email"], unknown> {
  @ApiProperty({ type: String, minLength: 1, maxLength: limits.senderName, nullable: true }) senderName!: string | null;
  @ApiProperty(address) senderAddress!: string | null;
  @ApiProperty(address) replyTo!: string | null;
}

/** Who saved a section last; version 0 is one that nobody has saved yet. */
class SavedSection {
  @ApiProperty({ type: "integer", minimum: 0 }) version!: number;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) updatedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) updatedBy!: string | null;
}
export class OperatorGeneralSection extends SavedSection {
  @ApiProperty({ type: OperatorGeneralSettings }) values!: OperatorGeneralSettings;
}
export class OperatorBrandingSection extends SavedSection {
  @ApiProperty({ type: OperatorBrandingSettings }) values!: OperatorBrandingSettings;
}
export class OperatorSubscriptionSection extends SavedSection {
  @ApiProperty({ type: OperatorSubscriptionSettings }) values!: OperatorSubscriptionSettings;
}
export class OperatorNoticeSection extends SavedSection {
  @ApiProperty({ type: OperatorNoticeSettings }) values!: OperatorNoticeSettings;
}
export class OperatorSecuritySection extends SavedSection {
  @ApiProperty({ type: OperatorSecuritySettings }) values!: OperatorSecuritySettings;
}
export class OperatorRegistrationSection extends SavedSection {
  @ApiProperty({ type: OperatorRegistrationSettings }) values!: OperatorRegistrationSettings;
}
const emailTest: ApiPropertyOptions = {
  type: "object", nullable: true, selfRequired: true, required: ["state", "message", "askedAt", "values"],
  properties: {
    state: { type: "string", enum: ["TESTING", "FAILED"] },
    message: { type: "string", nullable: true },
    askedAt: { type: "string", format: "date-time" },
    values: {
      type: "object", required: ["senderName", "senderAddress", "replyTo"],
      properties: { senderName: { type: "string", nullable: true }, senderAddress: { type: "string", nullable: true }, replyTo: { type: "string", nullable: true } },
    },
  },
};
export interface OperatorEmailTest {
  state: "TESTING" | "FAILED";
  message: string | null;
  askedAt: string;
  values: OperatorEmailSettings;
}
export class OperatorEmailSection extends SavedSection {
  @ApiProperty({ type: OperatorEmailSettings }) values!: OperatorEmailSettings;
  /** Values that wait for their test email, or whose test failed. They are not in use. */
  @ApiProperty(emailTest) test!: OperatorEmailTest | null;
}

export class OperatorSettingsPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorSettings implements Record<SettingsSection, unknown> {
  @ApiProperty({ type: OperatorGeneralSection }) general!: OperatorGeneralSection;
  @ApiProperty({ type: OperatorBrandingSection }) branding!: OperatorBrandingSection;
  @ApiProperty({ type: OperatorSubscriptionSection }) subscriptions!: OperatorSubscriptionSection;
  @ApiProperty({ type: OperatorNoticeSection }) notifications!: OperatorNoticeSection;
  @ApiProperty({ type: OperatorSecuritySection }) security!: OperatorSecuritySection;
  @ApiProperty({ type: OperatorRegistrationSection }) registration!: OperatorRegistrationSection;
  @ApiProperty({ type: OperatorEmailSection }) email!: OperatorEmailSection;
  /** The plans on sale, of which one can be the default. */
  @ApiProperty({ type: [OperatorSettingsPlan] }) plans!: OperatorSettingsPlan[];
  /** Where this request came from, for the list of allowed networks. */
  @ApiProperty({ type: String, nullable: true }) yourAddress!: string | null;
}
export class OperatorSettingsResponse {
  @ApiProperty({ type: OperatorSettings }) data!: OperatorSettings;
}

const shapes = [OperatorGeneralSettings, OperatorBrandingSettings, OperatorSubscriptionSettings, OperatorNoticeSettings, OperatorSecuritySettings, OperatorRegistrationSettings, OperatorEmailSettings];
export class OperatorSettingsInput {
  @ApiProperty({ type: "integer", minimum: 0 }) version!: number;
  /** All fields of the section in the path. */
  @ApiProperty({ oneOf: shapes.map(({ name }) => ({ $ref: `#/components/schemas/${name}` })) }) values!: unknown;
  /** For security, registration and email. */
  @ApiPropertyOptional({ type: String, minLength: 10, maxLength: 500 }) reason?: string;
}
