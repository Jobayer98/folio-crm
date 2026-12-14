import { Sessions } from "./sessions.js";
import { Module } from "@nestjs/common";
import { RequestAuthentication } from "./access.js";
import { AuthController } from "./controller.js";
import { IdentityDirectory } from "./directory.js";
import { InvitedAccounts } from "./invited-accounts.js";
import { AuthRequests } from "./http.js";
import { IdentityMail } from "./identity-mail.js";
import { IdentityPurge } from "./purge.js";
import { Registration } from "./registration.js";

@Module({
  controllers: [AuthController],
  providers: [Sessions, AuthRequests, IdentityMail, IdentityPurge, Registration, RequestAuthentication, IdentityDirectory, InvitedAccounts],
  exports: [RequestAuthentication, IdentityDirectory, InvitedAccounts],
})
export class AuthModule {}
