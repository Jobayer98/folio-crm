import { Sessions } from "./sessions.js";
import { Module } from "@nestjs/common";
import { AuthController } from "./controller.js";
import { AuthRequests } from "./http.js";
import { LocalMail } from "./local-mail.js";
import { Registration } from "./registration.js";

@Module({ controllers: [AuthController], providers: [Sessions, AuthRequests, LocalMail, Registration] })
export class AuthModule {}
