import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq } from "drizzle-orm";
import { IdentityDirectory, webOrigin } from "../auth/public.js";
import { EventHandlers, mailBody, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";

export const erasureRequested = { type: "tenancy.workspace-erasure-requested", version: 1 } as const;

/** Sends the erasure confirmation email. Runs in the worker. */
@Injectable()
export class ErasureMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  onModuleInit() {
    this.handlers.register({ name: "tenancy.erasure-requested-email", ...erasureRequested, prepare: (tx, event) => this.requested(tx, event) });
  }

  /** Null when the request was cancelled or the requester's membership is gone since. */
  private async requested(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    if (!event.workspaceId) return null;
    const [row] = await tx
      .select({ name: workspaces.name, dueAt: workspaces.erasureDueAt, userId: memberships.userId })
      .from(workspaces)
      .innerJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.id, workspaces.erasureRequestedBy)))
      .where(and(eq(workspaces.id, event.workspaceId), eq(workspaces.status, "ERASURE_REQUESTED")));
    if (!row?.dueAt) return null;
    const to = await this.identity.emailOf(tx, row.userId);
    if (!to) return null;
    return {
      to,
      subject: "Your Folio CRM workspace will be erased",
      ...mailBody([
        `You asked to erase the workspace "${row.name}". Its members can no longer open it.`,
        `Erasure starts on ${row.dueAt.toUTCString()}. After that, its data cannot be recovered.`,
        "To keep the workspace, open the workspace list and choose Cancel erasure before then.",
        { label: "Cancel erasure", url: `${webOrigin()}/workspaces/${event.workspaceId}/erasure` },
        "If you did not ask for this, cancel the erasure and change your password.",
      ]),
    };
  }
}
