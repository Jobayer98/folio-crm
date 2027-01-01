import { Sessions } from "./sessions.js";
import { Module } from "@nestjs/common";
import { RequestAuthentication } from "./access.js";
import { AuthController } from "./controller.js";
import { IdentityDirectory } from "./directory.js";
import { InvitedAccounts } from "./invited-accounts.js";
import { MfaController } from "./mfa-controller.js";
import { MfaKeys } from "./mfa-keys.js";
import { Mfa } from "./mfa.js";
import { AuthRequests } from "./http.js";
import { IdentityMail } from "./identity-mail.js";
import { PlatformInfoController } from "./platform-info.js";
import { IdentityPurge } from "./purge.js";
import { Registration } from "./registration.js";

@Module({
  controllers: [AuthController, MfaController, PlatformInfoController],
  providers: [Sessions, Mfa, MfaKeys, AuthRequests, IdentityMail, IdentityPurge, Registration, RequestAuthentication, IdentityDirectory, InvitedAccounts],
  exports: [RequestAuthentication, IdentityDirectory, InvitedAccounts],
})
export class AuthModule {}
