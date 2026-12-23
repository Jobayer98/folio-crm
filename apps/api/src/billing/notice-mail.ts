import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { SubscriptionState } from "@folio/database/schema/billing";
import { EventHandlers, mailBody, type MailBlock, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";
import { DeliveryAddresses, membersWithPermission, workspaceSettings } from "../tenancy/public.js";
import { billingNoticeDue, type BillingNotice } from "./notices.js";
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
