import { Sessions } from "./sessions.js";
import { Module } from "@nestjs/common";
import { RequestAuthentication } from "./access.js";
import { AuthController } from "./controller.js";
import { IdentityDirectory } from "./directory.js";
import { AuthRequests } from "./http.js";
import { LocalMail } from "./local-mail.js";
import { Registration } from "./registration.js";

@Module({
  controllers: [AuthController],
  providers: [Sessions, AuthRequests, LocalMail, Registration, RequestAuthentication, IdentityDirectory],
  exports: [RequestAuthentication, IdentityDirectory],
})
export class AuthModule {}
