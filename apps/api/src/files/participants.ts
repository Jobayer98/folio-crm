import { files } from "@folio/database/schema/files";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { notInArray } from "drizzle-orm";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

/**
 * A merged contact's or company's files move to the survivor, even past what one record may have. A
 * workspace's erasure deletes the rows here; the erasure itself then removes every stored byte of the workspace.
 */
@Injectable()
export class FileParticipants implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    for (const entity of ["CONTACT", "COMPANY"] as const) {
      const impl = columnMerge({
        name: `files.${entity.toLowerCase()}-files`,
        entity,
        records: "FILES",
        table: files,
        id: files.id,
        workspaceId: files.workspaceId,
        column: files.parentId,
        version: files.version,
        updatedAt: files.updatedAt,
        // One being deleted goes with its bytes; one half uploaded finds its record archived and is given up.
        only: notInArray(files.scanStatus, ["UPLOADING", "PENDING_DELETE"]),
      });
      this.participants.register(MergeParticipants, { name: impl.name, impl });
    }
    const name = "files.workspace";
    this.participants.register(ErasurePurgers, { name, impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [files], workspaceId, limit) } });
  }
}
