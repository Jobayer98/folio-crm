import { Module } from "@nestjs/common";
import { OperatorGuard } from "./access.js";
import { OperatorAccount } from "./account.js";
import { OperatorAudit } from "./audit.js";
import { AuthenticatorKeys } from "./authenticator-keys.js";
import { OperatorConsoleController } from "./controller.js";
import { OperatorLog } from "./log.js";
import { OperatorMail } from "./mail.js";
import { OperatorPurge } from "./purge.js";
import { SignIn } from "./sign-in.js";

/** The operator console: Folio's own staff. It stands above every other module and none of them calls it. */
@Module({
  controllers: [OperatorConsoleController],
  providers: [SignIn, OperatorAccount, OperatorGuard, OperatorLog, OperatorAudit, AuthenticatorKeys, OperatorMail, OperatorPurge],
})
export class OperatorConsoleModule {}
