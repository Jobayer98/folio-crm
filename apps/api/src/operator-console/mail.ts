import { accessNumber } from "@folio/contracts/support";
import { operatorAuditLogs as audit, operatorRoles, operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { EventHandlers, HealthRecords, OperatorDatabase, SystemEmails, mailBody, renderSystemEmail, type MailMessage, type StoredEvent } from "../platform/public.js";
import { amountText } from "../billing/public.js";
import { latestText, samplesOf, systemEmailTestDue } from "./email-templates.js";
import { adminOrigin } from "./http.js";
import { awaitedDispute, decidedAccess, isDispute, noticeEmailDue, noticeFor } from "./notices.js";
import { Overview } from "./overview.js";
import { rangeOf } from "./periods.js";
import { issueToken } from "./sign-in.js";
import { accessRequestEmail, accessRequestMail, accessRequested } from "./support-access.js";
import { answerMail, supportAnswerEmail, ticketReplied } from "./tickets.js";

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
    @Inject(HealthRecords) private readonly records: HealthRecords,
    @Inject(Overview) private readonly overview: Overview,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    this.emails.register(supportAnswerEmail);
    this.emails.register(accessRequestEmail);
    this.handlers.register({ name: "operator.access-request-email", ...accessRequested, prepare: (_tx, event) => this.accessRequest(event) });
    this.handlers.register({ name: "operator.support-answer-email", ...ticketReplied, prepare: (_tx, event) => this.answer(event) });
    this.handlers.register({ name: "operator.reset-email", type: "operator-console.password-reset-requested", version: 1, prepare: (_tx, event) => this.reset(event) });
    this.handlers.register({ name: "operator.invitation-email", type: "operator-console.operator-invited", version: 1, prepare: (_tx, event) => this.invitation(event) });
    this.handlers.register({ name: "operator.code-reset-email", type: "operator-console.code-reset", version: 1, prepare: (_tx, event) => this.codeReset(event) });
    this.handlers.register({ name: "operator.notice-email", ...noticeEmailDue, prepare: (_tx, event) => this.notice(event) });
    this.handlers.register({ name: "operator.system-email-test", ...systemEmailTestDue, prepare: (_tx, event) => this.test(event) });
  }

  /** An answer of support, to the member who asked (BR-OPS-039). */
  private async answer(event: StoredEvent): Promise<MailMessage | null> {
    const messageId = (event.payload as { messageId?: unknown } | null)?.messageId;
    if (typeof messageId !== "string") return null;
    return this.database.run((tx) => answerMail(tx, this.emails, messageId));
  }

  /** A request for access, to one Owner of the business (BR-OPS-040). */
  private async accessRequest(event: StoredEvent): Promise<MailMessage | null> {
    const { requestId, membershipId } = (event.payload ?? {}) as { requestId?: unknown; membershipId?: unknown };
    if (typeof requestId !== "string" || typeof membershipId !== "string") return null;
    return this.database.run((tx) => accessRequestMail(tx, this.emails, { requestId, membershipId }));
  }

  /** A notice by email, for operators who chose it. */
  private async notice(event: StoredEvent): Promise<MailMessage | null> {
    const noticeId = (event.payload as { noticeId?: unknown } | null)?.noticeId;
    if (typeof noticeId !== "string") return null;
    const { notice, title, dispute, access } = await this.database.run(async (tx) => {
      const notice = await noticeFor(tx, noticeId);
      return { notice, access: notice?.kind === "ACCESS_DECISION" ? await decidedAccess(tx, notice.subject) : undefined, dispute: notice && isDispute(notice.kind) ? await awaitedDispute(tx, notice.subject) : undefined, title: notice?.kind === "INCIDENT" ? (await this.records.titles(tx, [notice.subject])).get(notice.subject) : undefined };
    });
    const choice = "You chose to get this by email. Change that under Account settings.";
    if (notice?.kind === "INCIDENT" && title) {
      return {
        to: notice.email,
        subject: `Incident: ${title}`,
        ...mailBody([`${title}. Two checks in a row failed.`, { label: "Open the incident", url: `${adminOrigin()}/health?incident=${notice.subject}` }, choice]),
      };
    }
    if (notice && access) {
      const number = accessNumber(access.number);
      const approved = access.decision === "ACTIVE";
      return {
        to: notice.email,
        subject: `${number} was ${approved ? "approved" : "denied"}: ${access.businessName}`,
        ...mailBody([
          approved ? `An Owner of ${access.businessName} approved your request ${number}. The time is running.` : `An Owner of ${access.businessName} denied your request ${number}.`,
          { label: "Open the request", url: `${adminOrigin()}/support/access/${access.id}` },
          choice,
        ]),
      };
    }
    if (notice && dispute?.respondBy) {
      const { state, amountMinor, currency, respondBy, invoiceId } = dispute;
      const day = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "long" }).format(respondBy);
      const time = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", timeStyle: "short" }).format(respondBy);
      const [subject, what, otherwise] =
        state === "INQUIRY"
          ? ["A bank asks about a payment", "The bank has a question about a payment", "Without an answer it can become a dispute."]
          : ["Disputed payment", "A customer objected at the bank to a payment", "Without an answer the money is lost."];
      return {
        to: notice.email,
        subject: `${notice.kind === "DISPUTE_DUE" ? "Reminder: " : ""}${subject}: answer by ${day}`,
        ...mailBody([
          `${what}. Amount: ${amountText(amountMinor, currency)}.`,
          `Answer in Stripe's dashboard by ${day}, ${time} UTC. ${otherwise}`,
          { label: "See the payment", url: `${adminOrigin()}/billing${invoiceId ? `/invoices/${invoiceId}` : "?status=DISPUTED"}` },
          choice,
        ]),
      };
    }
    if (notice?.kind !== "WEEKLY_SUMMARY") return null;
    const to = new Date(Date.parse(notice.subject) + 6 * 86_400_000).toISOString().slice(0, 10);
    const { businesses, subscriptions, users } = await this.overview.figures(rangeOf({ from: notice.subject, to }), notice.permissions);
    const line = (name: string, { value, before }: { value: number | null; before: number | null }) => (value === null ? [] : [`${name}: ${value}${before === null ? "" : ` (before: ${before})`}`]);
    return {
      to: notice.email,
      subject: `Folio in the week from ${notice.subject}`,
      ...mailBody([
        `The week from ${notice.subject} to ${to}, in UTC, beside the week before it.`,
        ...(businesses ? [...line("Businesses", businesses.total), ...line("New registrations", businesses.registered), ...line("Active businesses", businesses.active)] : []),
        ...(subscriptions ? [...line("Active subscriptions", subscriptions.active), ...line("Trials", subscriptions.trialing), ...line("Past due", subscriptions.pastDue)] : []),
        ...(users ? [`Users: ${users.total}`] : []),
        { label: "Open the overview", url: `${adminOrigin()}/overview?date=custom&from=${notice.subject}&to=${to}` },
        choice,
      ]),
    };
  }

  /** A system email with sample values, to the operator who asked for it and nobody else (BR-OPS-033). */
  private async test(event: StoredEvent): Promise<MailMessage | null> {
    const operatorId = operatorOf(event);
    const key = (event.payload as { key?: unknown } | null)?.key;
    const email = typeof key === "string" ? this.emails.find(key) : undefined;
    if (!operatorId || !email) return null;
    return this.database.run(async (tx) => {
      const [operator] = await tx.select({ email: operators.email }).from(operators).where(and(eq(operators.id, operatorId), eq(operators.status, "ACTIVE")));
      if (!operator) return null;
      const { subject, ...parts } = renderSystemEmail(await latestText(tx, email), samplesOf(email), email);
      return { to: operator.email, subject: `[Test] ${subject}`, ...parts };
    });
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
      // A manual setup command supersedes the initial email even if the worker has not sent it yet.
      if (operator.version !== 1) {
        const [superseded] = await tx.select({ id: audit.id }).from(audit).where(and(
          eq(audit.resourceId, operator.id), eq(audit.action, "operator.invite"), sql`${audit.details}->>'bootstrapEventId' = ${event.id}`,
        )).limit(1);
        if (superseded) return null;
      }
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
