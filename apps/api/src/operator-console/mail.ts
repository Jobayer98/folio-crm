import { operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { EventHandlers, OperatorDatabase, mailBody, type MailMessage, type StoredEvent } from "../platform/public.js";
import { adminOrigin } from "./http.js";
import { issueToken } from "./sign-in.js";

/**
 * Sends operators' reset links, in the worker. The link's secret is made here and stored on the console's own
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
  }

  private async reset(event: StoredEvent): Promise<MailMessage | null> {
    const operatorId = (event.payload as { operatorId?: unknown } | null)?.operatorId;
    if (typeof operatorId !== "string") return null;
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
}
