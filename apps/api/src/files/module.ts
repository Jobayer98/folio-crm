import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { FilesController } from "./controller.js";
import { Files } from "./files.js";
import { FileIntake } from "./intake.js";
import { FileParentAccess } from "./parents.js";
import { FileParticipants } from "./participants.js";
import { ClamAvScanner, MalwareScanner } from "./scanner.js";
import { FileSettling } from "./settling.js";

/** Files kept with leads, contacts, companies and deals, and for the modules that receive or write files of their own. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [FilesController],
  providers: [Files, FileIntake, FileParentAccess, FileParticipants, FileSettling, { provide: MalwareScanner, useClass: ClamAvScanner }],
  exports: [FileIntake, Files],
})
export class FilesModule {}
