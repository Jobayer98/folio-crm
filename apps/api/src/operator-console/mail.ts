import { operatorRoles, operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { EventHandlers, OperatorDatabase, mailBody, type MailMessage, type StoredEvent } from "../platform/public.js";
import { adminOrigin } from "./http.js";
import { issueToken } from "./sign-in.js";

/**
 * Sends operators' invitations, reset links and notices, in the worker. A link's secret is made here and stored on the console's own
 * connection, because the application's role has no right to these tables. A repeated delivery makes a new link and ends
 * the one before.
 */
@Injectable()
export class OperatorMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
  ) {}

  onModuleInit() {
    this.handlers.register({ name: "operator.reset-email", type: "operator-console.password-reset-requested", version: 1, prepare: (_tx, event) => this.reset(event) });
    this.handlers.register({ name: "operator.invitation-email", type: "operator-console.operator-invited", version: 1, prepare: (_tx, event) => this.invitation(event) });
    this.handlers.register({ name: "operator.code-reset-email", type: "operator-console.code-reset", version: 1, prepare: (_tx, event) => this.codeReset(event) });
  }

  private async reset(event: StoredEvent): Promise<MailMessage | null> {
    const operatorId = operatorOf(event);
    if (!operatorId) return null;
    return this.database.run(async (tx) => {
      const [operator] = await tx.select().from(operators).where(eq(operators.id, operatorId)).for("update");
      if (operator?.status !== "ACTIVE") return null;
      const token = await issueToken(tx, operator.id, "RESET");
      return {
        to: operator.email,
        subject: "Reset your Folio Admin password",
        ...mailBody([
          "Choose a new password within 30 minutes. You will still need the code from your authenticator.",
          { label: "Reset your password", url: `${adminOrigin()}/reset-password#token=${token}` },
          "If you did not ask for this, ignore this email and tell a Super Admin.",
        ]),
      };
    });
  }

  private async invitation(event: StoredEvent): Promise<MailMessage | null> {
    const operatorId = operatorOf(event);
    if (!operatorId) return null;
    return this.database.run(async (tx) => {
      const [operator] = await tx.select().from(operators).where(eq(operators.id, operatorId)).for("update");
      if (operator?.status !== "INVITED") return null;
      const [role] = await tx.select({ name: operatorRoles.name }).from(operatorRoles).where(eq(operatorRoles.id, operator.roleId));
      const token = await issueToken(tx, operator.id, "INVITE");
      return {
        to: operator.email,
        subject: "Your invitation to Folio Admin",
        ...mailBody([
          `Hello ${operator.name}, you are invited to help run Folio${role ? `, with the role ${role.name}` : ""}.`,
          "Choose a password and set up an authenticator app on your phone. The link works once, for 72 hours.",
          { label: "Accept the invitation", url: `${adminOrigin()}/accept-invitation#token=${token}` },
          "If you did not expect this, ignore this email.",
        ]),
      };
    });
  }

  /** Tells the owner of the account, so that a reset somebody else talked an administrator into is noticed. */
  private async codeReset(event: StoredEvent): Promise<MailMessage | null> {
    const operatorId = operatorOf(event);
    if (!operatorId) return null;
    const [operator] = await this.database.run((tx) => tx.select({ email: operators.email }).from(operators).where(eq(operators.id, operatorId)));
    if (!operator) return null;
    return {
      to: operator.email,
      subject: "Your Folio Admin authenticator was removed",
      ...mailBody([
        "An administrator removed the authenticator of your account and ended your sessions. Your password stays the same.",
        "Set up a new authenticator the next time you sign in:",
        { label: "Sign in", url: `${adminOrigin()}/login` },
        "If you did not ask for this, tell a Super Admin at once.",
      ]),
    };
  }
}

function operatorOf(event: StoredEvent): string | null {
  const operatorId = (event.payload as { operatorId?: unknown } | null)?.operatorId;
  return typeof operatorId === "string" ? operatorId : null;
}
