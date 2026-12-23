import type { FileParentType } from "@folio/database/schema/files";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { companyAccess, contactAccess } from "../customers/public.js";
import { leadAccess } from "../leads/public.js";
import { Participants, defineKind, notFound, type Transaction } from "../platform/public.js";
import { dealAccess } from "../sales/public.js";
import type { ActorContext } from "../tenancy/public.js";

export interface FileParentRef {
  type: FileParentType;
  id: string;
}

/**
 * B2 kind `file-parent` (BR-FIL-001): what the owner of a record says about it, so that Files never reads its tables.
 * `access` throws 404 when the actor cannot see the record; with `lock` the record can be neither archived nor merged
 * until the unit of work ends.
 */
export interface FileParent {
  type: FileParentType;
  access(tx: Transaction, actor: ActorContext, id: string, lock?: boolean): Promise<{ editable: boolean; archived: boolean }>;
}

export const FileParents = defineKind<FileParent>("file-parent", { owner: "files" });

/** Answers for the records below Files; the modules above it register their own. */
@Injectable()
export class FileParentAccess implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const owned: FileParent[] = [
      { type: "LEAD", access: leadAccess },
      { type: "CONTACT", access: contactAccess },
      { type: "COMPANY", access: companyAccess },
      { type: "DEAL", access: dealAccess },
    ];
    for (const impl of owned) this.participants.register(FileParents, { name: `files.${impl.type.toLowerCase()}`, impl });
  }

  of(tx: Transaction, actor: ActorContext, parent: FileParentRef, lock = false) {
    const owner = this.participants.list(FileParents).find(({ impl }) => impl.type === parent.type);
    if (!owner) throw notFound();
    return owner.impl.access(tx, actor, parent.id, lock);
  }
}
