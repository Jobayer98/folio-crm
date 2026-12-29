import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, eq } from "drizzle-orm";
import { IdentityDirectory, webOrigin } from "../auth/public.js";
import { EventHandlers, SystemEmails, defineSystemEmail, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";

export const erasureRequested = { type: "tenancy.workspace-erasure-requested", version: 1 } as const;

const erasureEmail = defineSystemEmail({
  key: "erasure-requested", name: "Workspace will be erased", category: "ACCOUNT", description: "To the Owner who asked for it, while it can still be cancelled.",
  variables: {
    "workspace.name": { about: "The workspace's name.", sample: "Northwind Studio", required: true },
    "erasure.date": { about: "When erasure starts, in UTC.", sample: "Thu, 14 Jan 2027 09:00:00 GMT", required: true },
    "action.url": { about: "The page where the erasure can be cancelled.", sample: "", required: true },
  },
  subject: "Your Folio CRM workspace will be erased",
  body: `You asked to erase the workspace "{{workspace.name}}". Its members can no longer open it.

Erasure starts on {{erasure.date}}. After that, its data cannot be recovered.

To keep the workspace, open the workspace list and choose Cancel erasure before then.

[Cancel erasure]({{action.url}})

If you did not ask for this, cancel the erasure and change your password.`,
});

/** Sends the erasure confirmation email. Runs in the worker. */
@Injectable()
export class ErasureMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    this.emails.register(erasureEmail);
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
    const values = { "workspace.name": row.name, "erasure.date": row.dueAt.toUTCString(), "action.url": `${webOrigin()}/workspaces/${event.workspaceId}/erasure` };
    return { to, ...(await this.emails.compose(tx, erasureEmail, values)) };
  }
}
