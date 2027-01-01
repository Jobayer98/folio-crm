import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { emailVerificationTokens, passwordResetTokens, users } from "@folio/database/schema/auth";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { EventHandlers, SystemEmails, defineSystemEmail, outbox, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";
import { webOrigin } from "./http.js";

const verificationRequested = { type: "identity.verification-requested", version: 1 } as const;
const resetRequested = { type: "identity.password-reset-requested", version: 1 } as const;
const workspaceErased = { type: "identity.workspace-erased-notice", version: 1 } as const;
const recoveryCodeUsed = { type: "identity.recovery-code-used", version: 1 } as const;

const link = (about: string) => ({ about, sample: "", required: true }) as const;
const verificationEmail = defineSystemEmail({
  key: "email-verification", name: "Verify email address", category: "ACCOUNT", description: "After signing up, and when the link is asked for again.",
  variables: { "action.url": link("The link that confirms the address. It works for 24 hours.") },
  subject: "Verify your Folio CRM email",
  body: "Confirm your Folio CRM registration within 24 hours.\n\n[Verify your email]({{action.url}})\n\nIf you did not register, ignore this email.",
});
const resetEmail = defineSystemEmail({
  key: "password-reset", name: "Password reset", category: "SECURITY", description: "When someone asks for a new password.",
  variables: { "action.url": link("The link to choose a password. It works for 30 minutes.") },
  subject: "Reset your Folio CRM password",
  body: "Choose a new password within 30 minutes.\n\n[Reset your password]({{action.url}})\n\nIf you did not request this change, ignore this email.",
});
const erasedEmail = defineSystemEmail({
  key: "workspace-erased", name: "Workspace erased", category: "ACCOUNT", description: "To the person who asked for it, once the workspace is gone.",
  variables: {},
  subject: "Your Folio CRM workspace was erased",
  body: "The workspace you asked to erase has been erased. Its records, files and audit history are gone.",
});
const recoveryCodeUsedEmail = defineSystemEmail({
  key: "recovery-code-used", name: "Recovery code used", category: "SECURITY", description: "When someone signs in with a recovery code instead of the authenticator app.",
  variables: {},
  subject: "A recovery code was used to sign in to Folio CRM",
  body: "Someone signed in to your Folio CRM account with your password and one of your recovery codes. That code cannot be used again.\n\nIf this was you, there is nothing to do.\n\nIf it was not you, choose a new password now with \"Forgot password?\" on the sign-in page. That signs out every device.",
});

/** Asks for an email in the caller's transaction. The event names the account only: the link is made when it is sent. */
export const requestVerificationMail = (tx: Transaction, userId: string) =>
  outbox.add(tx, { ...verificationRequested, payload: { userId }, actorMembershipId: null });
export const requestResetMail = (tx: Transaction, userId: string) =>
  outbox.add(tx, { ...resetRequested, payload: { userId }, actorMembershipId: null });
/**
 * Tells an account that the workspace it asked to erase is gone. For the erasure-completion callback: the workspace no
 * longer exists, so the event belongs to the account.
 */
export const requestWorkspaceErasedMail = (tx: Transaction, userId: string) =>
  outbox.add(tx, { ...workspaceErased, payload: { userId }, actorMembershipId: null });

export const requestRecoveryCodeUsedMail = (tx: Transaction, userId: string) =>
  outbox.add(tx, { ...recoveryCodeUsed, payload: { userId }, actorMembershipId: null });

/**
 * Sends verification and password-reset links. Each send makes a new secret, stores only its hash and ends the
 * account's earlier links of the same kind, so the latest email is the one that works. Runs in the worker.
 */
@Injectable()
export class IdentityMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    this.emails.register(verificationEmail, resetEmail, erasedEmail, recoveryCodeUsedEmail);
    this.handlers.register({ name: "identity.verification-email", ...verificationRequested, prepare: (tx, event) => this.verification(tx, event) });
    this.handlers.register({ name: "identity.reset-email", ...resetRequested, prepare: (tx, event) => this.reset(tx, event) });
    this.handlers.register({ name: "identity.workspace-erased-email", ...workspaceErased, prepare: (tx, event) => this.erased(tx, event) });
    this.handlers.register({ name: "identity.recovery-code-used-email", ...recoveryCodeUsed, prepare: (tx, event) => this.recoveryCodeUsed(tx, event) });
  }

  private async erased(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const account = await lockAccount(tx, event);
    if (!account) return null;
    return { to: account.email, ...(await this.emails.compose(tx, erasedEmail, {})) };
  }

  private async recoveryCodeUsed(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const account = await lockAccount(tx, event);
    if (!account) return null;
    return { to: account.email, ...(await this.emails.compose(tx, recoveryCodeUsedEmail, {})) };
  }

  private async verification(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const account = await lockAccount(tx, event);
    if (!account || account.verifiedAt || account.disabledAt) return null;
    const token = await issue(tx, emailVerificationTokens, account.id, "24 hours");
    return { to: account.email, ...(await this.emails.compose(tx, verificationEmail, { "action.url": `${webOrigin()}/verify#token=${token}` })) };
  }

  private async reset(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const account = await lockAccount(tx, event);
    if (!account?.verifiedAt || account.disabledAt) return null;
    const token = await issue(tx, passwordResetTokens, account.id, "30 minutes");
    return { to: account.email, ...(await this.emails.compose(tx, resetEmail, { "action.url": `${webOrigin()}/reset-password#token=${token}` })) };
  }
}

/** The event's account, locked so that two deliveries for it follow each other. */
async function lockAccount(tx: Transaction, event: StoredEvent) {
  const userId = (event.payload as { userId?: unknown } | null)?.userId;
  if (typeof userId !== "string") return undefined;
  const [account] = await tx
    .select({ id: users.id, email: users.normalizedEmail, verifiedAt: users.verifiedAt, disabledAt: users.disabledAt })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  return account;
}

async function issue(
  tx: Transaction,
  table: typeof emailVerificationTokens | typeof passwordResetTokens,
  userId: string,
  lifetime: "24 hours" | "30 minutes",
): Promise<string> {
  // Ended, not consumed: a consumed link is one somebody used.
  await tx
    .update(table)
    .set({ expiresAt: sql`statement_timestamp()` })
    .where(and(eq(table.userId, userId), isNull(table.consumedAt), gt(table.expiresAt, sql`statement_timestamp()`)));
  const token = randomBytes(32).toString("base64url");
  await tx.insert(table).values({
    userId,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    expiresAt: sql`now() + ${lifetime}::interval`,
  });
  return token;
}
