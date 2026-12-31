import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { type InvoiceStatus, type SubscriptionState, billingInvoices as invoices } from "@folio/database/schema/billing";
import { and, eq } from "drizzle-orm";
import { EventHandlers, SystemEmails, defineSystemEmail, moduleName, type MailMessage, type ModuleKey, type StoredEvent, type Transaction } from "../platform/public.js";
import { DeliveryAddresses, membersWithPermission, workspaceSettings } from "../tenancy/public.js";
import { billingNoticeDue, invoiceCopyDue, type BillingNotice } from "./notices.js";
import { Subscriptions, billingPage } from "./subscriptions.js";

const after = "After that the workspace is read-only until it is paid. Nothing is deleted, and you can still read and export everything.";
const footer = "You get this email because you are an Owner of this workspace.";
const workspaceName = { about: "The workspace's name.", sample: "Northwind Studio", required: true } as const;
const endDate = { about: "The day on which the workspace becomes read-only.", sample: "17 January 2027", required: true } as const;
const billingLink = { about: "The billing page of the workspace.", sample: "", required: true } as const;
export const trialEndingEmail = defineSystemEmail({
  key: "trial-ending", name: "Trial ending soon", category: "SUBSCRIPTIONS", description: "To the Owners, before the trial ends.",
  variables: { "workspace.name": workspaceName, "end.date": { ...endDate, about: "The day on which the trial ends." }, "action.url": billingLink },
  subject: "Your Folio CRM trial ends on {{end.date}}",
  body: `The trial of the workspace "{{workspace.name}}" ends on {{end.date}}.

Choose a plan before then to keep working without a break. ${after}

[Choose a plan]({{action.url}})

${footer}`,
});
export const paymentFailedEmail = defineSystemEmail({
  key: "payment-failed", name: "Payment failed", category: "SUBSCRIPTIONS", description: "To the Owners, when a payment did not go through.",
  variables: { "workspace.name": workspaceName, "end.date": endDate, "action.url": billingLink },
  subject: "A payment for your Folio CRM workspace failed",
  body: `The last payment for the workspace "{{workspace.name}}" did not go through. Everything keeps working for now.

Update the payment method before {{end.date}}. ${after}

[Update the payment method]({{action.url}})

${footer}`,
});
export const readOnlySoonEmail = defineSystemEmail({
  key: "read-only-soon", name: "Workspace becomes read-only", category: "SUBSCRIPTIONS", description: "To the Owners, shortly before a trial, a canceled subscription or an unpaid one ends.",
  variables: {
    "workspace.name": workspaceName,
    "end.date": endDate,
    "end.reason": { about: "Why: the trial ends, the subscription was canceled, or a payment is missing.", sample: "Its last payment is still missing." },
    "action.label": { about: "What to do about it: choose a plan, keep the subscription or update the payment method.", sample: "Update the payment method" },
    "action.url": billingLink,
  },
  subject: "Your Folio CRM workspace becomes read-only on {{end.date}}",
  body: `The workspace "{{workspace.name}}" becomes read-only on {{end.date}}. {{end.reason}}

${after}

[{{action.label}}]({{action.url}})

${footer}`,
});
export const smallerPlanEmail = defineSystemEmail({
  key: "smaller-plan", name: "Smaller plan ahead", category: "SUBSCRIPTIONS", description: "To the Owners, when a change to a plan without some of their modules is planned.",
  variables: {
    "workspace.name": workspaceName,
    "plan.name": { about: "The plan that comes.", sample: "Starter", required: true },
    "change.date": { about: "The day on which the plan changes.", sample: "17 January 2027", required: true },
    "module.names": { about: "What the new plan does not include.", sample: "Deals & Pipelines; Automation", required: true },
    "export.advice": { about: "Which lists can be exported before then, or that there is no export.", sample: "If you need your deals as files, export them before that day on the billing page. The other parts have no export." },
    "action.url": billingLink,
  },
  subject: "Your Folio CRM plan changes on {{change.date}}",
  body: `The workspace "{{workspace.name}}" changes to the plan {{plan.name}} on {{change.date}}. That plan does not include: {{module.names}}.

Nothing is deleted. From that day on you can't open these parts or export from them, until you have a plan that includes them again.

{{export.advice}}

[Open billing]({{action.url}})

${footer}`,
});
export const invoiceEmail = defineSystemEmail({
  key: "invoice-copy", name: "Invoice copy", category: "SUBSCRIPTIONS", description: "To the Owners, when Folio's staff send an invoice again.",
  variables: {
    "invoice.name": { about: "Invoice and its number, or Your invoice when it has none.", sample: "Invoice FA-1042", required: true },
    "workspace.name": workspaceName,
    "invoice.total": { about: "The total with its currency.", sample: "$79.00", required: true },
    "invoice.date": { about: "The day on which it was issued.", sample: "1 January 2027" },
    "invoice.status": { about: "A sentence that says whether it is paid.", sample: "It is paid." },
    "action.url": billingLink,
  },
  subject: "{{invoice.name}} for your Folio CRM workspace",
  body: `{{invoice.name}} for the workspace "{{workspace.name}}": {{invoice.total}}, issued on {{invoice.date}}. {{invoice.status}}

Open the billing page to download it.

[Open billing]({{action.url}})

${footer}`,
});

/** The states in which a notice is still true when it is sent. */
const stillTrue: Record<Exclude<BillingNotice, "MODULES_LOST">, readonly SubscriptionState[]> = {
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
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    this.emails.register(trialEndingEmail, paymentFailedEmail, readOnlySoonEmail, smallerPlanEmail, invoiceEmail);
    this.handlers.register({ name: "billing.notice-email", ...billingNoticeDue, prepare: (tx, event) => this.prepare(tx, event) });
    this.handlers.register({ name: "billing.invoice-email", ...invoiceCopyDue, prepare: (tx, event) => this.invoice(tx, event) });
  }

  /** Null when it was paid meanwhile, the time is over, the workspace waits for erasure, or the member is no longer an Owner. */
  private async prepare(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const { workspaceId } = event;
    const { notice, membershipId } = (event.payload ?? {}) as { notice?: BillingNotice; membershipId?: string };
    if (!workspaceId || !membershipId || !notice) return null;
    if (notice === "MODULES_LOST") return this.modulesLost(tx, workspaceId, membershipId);
    if (!(notice in stillTrue)) return null;
    const settings = await workspaceSettings(tx, workspaceId);
    const standing = await this.subscriptions.standing(tx, workspaceId);
    if (settings.status !== "ACTIVE" || !standing?.locksAt || !stillTrue[notice].includes(standing.state)) return null;
    if (!(await membersWithPermission(tx, workspaceId, "billing.manage")).includes(membershipId)) return null;
    const to = await this.addresses.deliveryAddress(tx, workspaceId, membershipId);
    if (!to) return null;
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, day: "numeric", month: "long", year: "numeric" }).format(standing.locksAt);
    const values = { "workspace.name": settings.name, "end.date": day, "action.url": billingPage(workspaceId) };
    if (notice === "TRIAL_ENDING") return { to, ...(await this.emails.compose(tx, trialEndingEmail, values)) };
    if (notice === "PAYMENT_FAILED") return { to, ...(await this.emails.compose(tx, paymentFailedEmail, values)) };
    return { to, ...(await this.emails.compose(tx, readOnlySoonEmail, { ...values, ...endOf(standing.state) })) };
  }

  /** Null when the change was removed or made meanwhile, or nothing is lost by it any more; else as in `prepare`. */
  private async modulesLost(tx: Transaction, workspaceId: string, membershipId: string): Promise<MailMessage | null> {
    const settings = await workspaceSettings(tx, workspaceId);
    const planned = await this.subscriptions.planned(tx, workspaceId);
    if (settings.status !== "ACTIVE" || !planned || planned.lost.length === 0 || planned.at.getTime() <= Date.now()) return null;
    if (!(await membersWithPermission(tx, workspaceId, "billing.manage")).includes(membershipId)) return null;
    const to = await this.addresses.deliveryAddress(tx, workspaceId, membershipId);
    if (!to) return null;
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, day: "numeric", month: "long", year: "numeric" }).format(planned.at);
    const values = {
      "workspace.name": settings.name, "plan.name": planned.plan.name, "change.date": day, "module.names": planned.lost.map(moduleName).join("; "),
      "export.advice": exportAdvice(planned.lost), "action.url": billingPage(workspaceId),
    };
    return { to, ...(await this.emails.compose(tx, smallerPlanEmail, values)) };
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
    const values = invoiceValues({ workspace: settings.name, number: invoice.number, issued, total: amount(invoice.totalMinor, invoice.currency), due: amount(invoice.dueMinor, invoice.currency), status: invoice.status, url: billingPage(workspaceId) });
    return { to, ...(await this.emails.compose(tx, invoiceEmail, values)) };
  }
}

const listed = (names: readonly string[]) => new Intl.ListFormat("en-GB").format(names);
/** The lists that can be exported, by the module they belong to. */
const exported: Partial<Record<ModuleKey, readonly string[]>> = { contacts: ["contacts", "companies"], leads: ["leads"], deals: ["deals"] };
export function exportAdvice(lost: readonly ModuleKey[]): string {
  const lists = lost.flatMap((key) => exported[key] ?? []);
  if (lists.length === 0) return "These parts have no export.";
  return `If you need your ${listed(lists)} as files, export them before that day on the billing page.${lost.every((key) => exported[key]) ? "" : " The other parts have no export."}`;
}

export function amount(minor: number, currency: string): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

/** The figures, and the way to the file: a link to the file itself would open it for whoever gets hold of the email. */
export function invoiceValues(about: { workspace: string; number: string | null; issued: string; total: string; due: string; status: InvoiceStatus; url: string }) {
  const { workspace, number, issued, total, due, status, url } = about;
  const standing = { PAID: "It is paid.", OPEN: `${due} is still to be paid.`, VOID: "It was canceled. Nothing is to be paid.", UNCOLLECTIBLE: "It was not paid." }[status];
  return { "invoice.name": number ? `Invoice ${number}` : "Your invoice", "workspace.name": workspace, "invoice.total": total, "invoice.date": issued, "invoice.status": standing, "action.url": url };
}

function endOf(state: SubscriptionState) {
  const [reason, label] =
    state === "TRIALING"
      ? ["Its trial ends then, and no plan was chosen yet.", "Choose a plan"]
      : state === "CANCELING"
        ? ["Its subscription was canceled and ends then.", "Keep the subscription"]
        : ["Its last payment is still missing.", "Update the payment method"];
  return { "end.reason": reason, "action.label": label } as const;
}
