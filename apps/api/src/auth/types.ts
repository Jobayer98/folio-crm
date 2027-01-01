import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class RegisterInput {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 200,
    example: "Sam Lee",
  })
  name!: string;
  @ApiProperty({
    type: String,
    format: "email",
    maxLength: 254,
    example: "sam@example.test",
  })
  email!: string;
  @ApiProperty({
    type: String,
    format: "password",
    minLength: 12,
    maxLength: 128,
    writeOnly: true,
  })
  password!: string;
}
export class VerifyInput {
  @ApiProperty({
    type: String,
    pattern: "^[A-Za-z0-9_-]{43}$",
    minLength: 43,
    maxLength: 43,
  })
  token!: string;
}
export class CsrfData {
  @ApiProperty({ type: String }) token!: string;
}
export class CsrfResponse {
  @ApiProperty({ type: CsrfData }) data!: CsrfData;
}
class RegisterData {
  @ApiProperty({ type: String, enum: ["verification_required"] })
  status!: "verification_required";
}
export class RegisterResponse {
  @ApiProperty({ type: RegisterData }) data!: RegisterData;
}
class VerifyData {
  @ApiProperty({ type: String, enum: ["verified"] }) status!: "verified";
}
export class VerifyResponse {
  @ApiProperty({ type: VerifyData }) data!: VerifyData;
}
class AuthErrorDetail {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty({ type: String, format: "uuid" }) requestId!: string;
  @ApiPropertyOptional({
    type: "object",
    additionalProperties: { type: "string" },
  })
  details?: Record<string, string>;
}
export class AuthError {
  @ApiProperty({ type: AuthErrorDetail }) error!: AuthErrorDetail;
}

export class LoginInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 })
  email!: string;
  @ApiProperty({
    type: String,
    format: "password",
    minLength: 12,
    maxLength: 128,
    writeOnly: true,
  })
  password!: string;
}
export class ForgotPasswordInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
}
export class ResetPasswordInput {
  @ApiProperty({ type: String, pattern: "^[A-Za-z0-9_-]{43}$", minLength: 43, maxLength: 43 }) token!: string;
  @ApiProperty({ type: String, format: "password", writeOnly: true, minLength: 12, maxLength: 128 }) password!: string;
}
export class SessionCommand {}
class IdentityData {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty({ type: String, format: "email", maxLength: 254 })
  email!: string;
  @ApiPropertyOptional({ type: Boolean, enum: [true], description: "Present for the shared demo account, which can change nothing." })
  demo?: true;
}
export class IdentityResponse {
  @ApiProperty({ type: IdentityData }) data!: IdentityData;
}

const challengeToken = { type: String, pattern: "^[A-Za-z0-9_-]{43}$", minLength: 43, maxLength: 43 } as const;
const code = { type: String, pattern: "^[0-9]{6}$", minLength: 6, maxLength: 6, writeOnly: true } as const;
const dateTime = { type: String, format: "date-time" } as const;
class MfaChallenge {
  @ApiProperty({ type: String, enum: ["MFA_REQUIRED"] }) status!: "MFA_REQUIRED";
  @ApiProperty(challengeToken) challengeToken!: string;
  @ApiProperty(dateTime) expiresAt!: string;
}
export class MfaChallengeResponse {
  @ApiProperty({ type: MfaChallenge }) data!: MfaChallenge;
}
/** Exactly one of `code` and `recoveryCode`. */
export class VerifyMfaChallengeInput {
  @ApiProperty(challengeToken) challengeToken!: string;
  @ApiPropertyOptional(code) code?: string;
  @ApiPropertyOptional({ type: String, minLength: 10, maxLength: 20, writeOnly: true }) recoveryCode?: string;
}
export class MfaCodeInput {
  @ApiProperty(code) code!: string;
}
class MfaStatus {
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ ...dateTime, nullable: true }) enabledAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10 }) recoveryCodesLeft!: number;
}
export class MfaStatusResponse {
  @ApiProperty({ type: MfaStatus }) data!: MfaStatus;
}
class MfaSetup {
  @ApiProperty({ type: String }) secret!: string;
  @ApiProperty({ type: String }) uri!: string;
}
export class MfaSetupResponse {
  @ApiProperty({ type: MfaSetup }) data!: MfaSetup;
}
class MfaRecoveryCodes {
  @ApiProperty({ type: [String], minItems: 10, maxItems: 10 }) recoveryCodes!: string[];
}
export class MfaRecoveryCodesResponse {
  @ApiProperty({ type: MfaRecoveryCodes }) data!: MfaRecoveryCodes;
}
