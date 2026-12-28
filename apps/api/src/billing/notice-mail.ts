import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { type InvoiceStatus, type SubscriptionState, billingInvoices as invoices } from "@folio/database/schema/billing";
import { and, eq } from "drizzle-orm";
import { EventHandlers, mailBody, type MailBlock, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";
import { DeliveryAddresses, membersWithPermission, workspaceSettings } from "../tenancy/public.js";
import { billingNoticeDue, invoiceCopyDue, type BillingNotice } from "./notices.js";
import { Subscriptions, billingPage } from "./subscriptions.js";

/** The states in which a notice is still true when it is sent. */
const stillTrue: Record<BillingNotice, readonly SubscriptionState[]> = {
  TRIAL_ENDING: ["TRIALING"],
  PAYMENT_FAILED: ["PAST_DUE"],
  LOCK_SOON: ["TRIALING", "PAST_DUE", "CANCELING"],
};

/** Sends Owners the notices about their subscription (BR-BIL-010). Runs in the worker. */
@Injectable()
export class NoticeMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(DeliveryAddresses) private readonly addresses: DeliveryAddresses,
    @Inject(Subscriptions) private readonly subscriptions: Subscriptions,
  ) {}

  onModuleInit() {
    this.handlers.register({ name: "billing.notice-email", ...billingNoticeDue, prepare: (tx, event) => this.prepare(tx, event) });
    this.handlers.register({ name: "billing.invoice-email", ...invoiceCopyDue, prepare: (tx, event) => this.invoice(tx, event) });
  }

  /** Null when it was paid meanwhile, the time is over, the workspace waits for erasure, or the member is no longer an Owner. */
  private async prepare(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const { workspaceId } = event;
    const { notice, membershipId } = (event.payload ?? {}) as { notice?: BillingNotice; membershipId?: string };
    if (!workspaceId || !membershipId || !notice || !(notice in stillTrue)) return null;
    const settings = await workspaceSettings(tx, workspaceId);
    const standing = await this.subscriptions.standing(tx, workspaceId);
    if (settings.status !== "ACTIVE" || !standing?.locksAt || !stillTrue[notice].includes(standing.state)) return null;
    if (!(await membersWithPermission(tx, workspaceId, "billing.manage")).includes(membershipId)) return null;
    const to = await this.addresses.deliveryAddress(tx, workspaceId, membershipId);
    if (!to) return null;
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, day: "numeric", month: "long", year: "numeric" }).format(standing.locksAt);
    return { to, ...noticeMessage({ notice, state: standing.state, workspace: settings.name, day, url: billingPage(workspaceId) }) };
  }

  /** Null when the workspace waits for erasure or the member is no longer an Owner. */
  private async invoice(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const { workspaceId } = event;
    const { invoiceId, membershipId } = (event.payload ?? {}) as { invoiceId?: string; membershipId?: string };
    if (!workspaceId || !invoiceId || !membershipId) return null;
    const settings = await workspaceSettings(tx, workspaceId);
    if (settings.status !== "ACTIVE" || !(await membersWithPermission(tx, workspaceId, "billing.manage")).includes(membershipId)) return null;
    const [invoice] = await tx.select().from(invoices).where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.id, invoiceId)));
    const to = invoice && (await this.addresses.deliveryAddress(tx, workspaceId, membershipId));
    if (!invoice || !to) return null;
    const issued = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, day: "numeric", month: "long", year: "numeric" }).format(invoice.issuedAt);
    return { to, ...invoiceMessage({ workspace: settings.name, number: invoice.number, issued, total: amount(invoice.totalMinor, invoice.currency), due: amount(invoice.dueMinor, invoice.currency), status: invoice.status, url: billingPage(workspaceId) }) };
  }
}

function amount(minor: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

/** The figures, and the way to the file: a link to the file itself would open it for whoever gets hold of the email. */
export function invoiceMessage(about: { workspace: string; number: string | null; issued: string; total: string; due: string; status: InvoiceStatus; url: string }): Omit<MailMessage, "to"> {
  const { workspace, number, issued, total, due, status, url } = about;
  const name = number ? `Invoice ${number}` : "Your invoice";
  const standing = { PAID: "It is paid.", OPEN: `${due} is still to be paid.`, VOID: "It was canceled. Nothing is to be paid.", UNCOLLECTIBLE: "It was not paid." }[status];
  return {
    subject: `${name} for your Folio CRM workspace`,
    ...mailBody([
      `${name} for the workspace "${workspace}": ${total}, issued on ${issued}. ${standing}`,
      "Open the billing page to download it.",
      { label: "Open billing", url },
      "You get this email because you are an Owner of this workspace.",
    ]),
  };
}

export function noticeMessage(about: { notice: BillingNotice; state: SubscriptionState; workspace: string; day: string; url: string }): Omit<MailMessage, "to"> {
  const { notice, state, workspace, day, url } = about;
  const after = "After that the workspace is read-only until it is paid. Nothing is deleted, and you can still read and export everything.";
  const sent = (subject: string, blocks: MailBlock[]) => ({ subject, ...mailBody([...blocks, "You get this email because you are an Owner of this workspace."]) });
  if (notice === "TRIAL_ENDING") {
    return sent(`Your Folio CRM trial ends on ${day}`, [`The trial of the workspace "${workspace}" ends on ${day}.`, `Choose a plan before then to keep working without a break. ${after}`, { label: "Choose a plan", url }]);
  }
  if (notice === "PAYMENT_FAILED") {
    return sent("A payment for your Folio CRM workspace failed", [
      `The last payment for the workspace "${workspace}" did not go through. Everything keeps working for now.`,
      `Update the payment method before ${day}. ${after}`,
      { label: "Update the payment method", url },
    ]);
  }
  const [reason, action] =
    state === "TRIALING"
      ? ["Its trial ends then, and no plan was chosen yet.", "Choose a plan"]
      : state === "CANCELING"
        ? ["Its subscription was canceled and ends then.", "Keep the subscription"]
        : ["Its last payment is still missing.", "Update the payment method"];
  return sent(`Your Folio CRM workspace becomes read-only on ${day}`, [`The workspace "${workspace}" becomes read-only on ${day}. ${reason}`, after, { label: action, url }]);
}
