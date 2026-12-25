import { Module } from "@nestjs/common";
import { OperatorGuard } from "./access.js";
import { OperatorAccount } from "./account.js";
import { OperatorAudit } from "./audit.js";
import { AdministratorsController } from "./administrators-controller.js";
import { AuthenticatorKeys } from "./authenticator-keys.js";
import { OperatorConsoleController } from "./controller.js";
import { OperatorLog } from "./log.js";
import { OperatorMail } from "./mail.js";
import { Operators } from "./operators.js";
import { OperatorPurge } from "./purge.js";
import { OperatorRoles } from "./roles.js";
import { SignIn } from "./sign-in.js";

/** The operator console: Folio's own staff. It stands above every other module and none of them calls it. */
@Module({
  controllers: [OperatorConsoleController, AdministratorsController],
  providers: [SignIn, OperatorAccount, OperatorGuard, OperatorLog, OperatorAudit, Operators, OperatorRoles, AuthenticatorKeys, OperatorMail, OperatorPurge],
})
export class OperatorConsoleModule {}
