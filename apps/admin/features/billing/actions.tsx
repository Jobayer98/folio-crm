"use client";
import { operatorRefund } from "@folio/contracts/operator-console";
import { Building2, FileText, RotateCw, Undo2 } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { TextArea, TextField } from "../../components/fields";
import { ConfirmDialog, Dialog, type MenuEntry, useToast } from "../../components/overlays";
import { Button, Callout, FailureCallout } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { readAmount, symbolOf, typedAmount } from "../../lib/amount";
import { money, plural } from "../../lib/format";
import { useSession } from "../shell/public";
import { type InvoiceSummary, type Payment, failureWords, invoiceName, smallestRefund, useRefresh } from "./data";

type Payable = Pick<InvoiceSummary, "id" | "number" | "businessName" | "dueMinor" | "currency" | "status" | "failureCode" | "failedAt" | "retryAskedAt">;
type Chosen = { action: "refund"; payment: Payment } | { action: "retry" | "email"; invoice: Payable };

export const canRefund = ({ refundableMinor, refundOpen }: Payment) => refundableMinor > 0 && !refundOpen;
export const canRetry = ({ status, retryAskedAt }: Pick<Payable, "status" | "retryAskedAt">) => status === "OPEN" && !retryAskedAt;

/** What may be done with a business's money, as menu entries, and the dialog of what was chosen. */
export function useBillingActions() {
  const { can } = useSession();
  const [chosen, setChosen] = useState<Chosen>();
  const manage = can("billing.refund");
  const refund = (payment: Payment) => setChosen({ action: "refund", payment });
  const retry = (invoice: Payable) => setChosen({ action: "retry", invoice });
  const email = (invoice: Payable) => setChosen({ action: "email", invoice });
  const view = (invoiceId: string | null, businessId: string): MenuEntry[] => [
    ...(invoiceId ? [{ label: "View invoice", icon: FileText, href: `/billing/invoices/${invoiceId}` }] : []),
    ...(can("businesses.view") ? [{ label: "View business", icon: Building2, href: `/businesses/${businessId}/subscription` }] : []),
  ];
  const paymentMenu = (payment: Payment): MenuEntry[] => [
    ...view(payment.invoiceId, payment.businessId),
    ...(manage ? (["separator", { label: "Refund", icon: Undo2, danger: true, disabled: !canRefund(payment), onSelect: () => refund(payment) }] as const) : []),
  ];
  const invoiceMenu = (invoice: InvoiceSummary): MenuEntry[] => [
    ...view(invoice.id, invoice.businessId),
    ...(manage && invoice.status === "OPEN" ? (["separator", { label: "Retry payment", icon: RotateCw, disabled: !canRetry(invoice), onSelect: () => retry(invoice) }] as const) : []),
  ];
  const close = () => setChosen(undefined);
  const dialog = !chosen ? null : chosen.action === "refund" ? <RefundDialog payment={chosen.payment} close={close} /> : chosen.action === "retry" ? <RetryDialog invoice={chosen.invoice} close={close} /> : <EmailDialog invoice={chosen.invoice} close={close} />;
  return { manage, refund, retry, email, paymentMenu, invoiceMenu, dialog };
}

/** Whether the server said that nothing happened. Without its answer the refund may have been made. */
const isRefusal = (error: unknown) => error instanceof ApiFailure && (error.status < 500 || error.code === "PAYMENT_PROVIDER_UNAVAILABLE");

function RefundDialog({ payment, close }: { payment: Payment; close: () => void }) {
  return (
    <Dialog open onOpenChange={close} title="Refund payment" description={`${payment.businessName}, ${payment.invoiceNumber ? `invoice ${payment.invoiceNumber}` : "without an invoice"}`}>
      <RefundForm payment={payment} close={close} />
    </Dialog>
  );
}
function RefundForm({ payment: { id, currency, amountMinor: paid, refundedMinor, refundableMinor }, close }: { payment: Payment; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<unknown>();
  const [unanswered, setUnanswered] = useState(false);
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // Sent again after a lost answer, the same ID gives the money back once.
  const requestId = useRef<string>(undefined);
  const most = money(refundableMinor, currency);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const amount = readAmount(String(data.get("amountMinor") ?? ""), currency);
    const smallest = smallestRefund(currency);
    requestId.current ??= crypto.randomUUID();
    const body = { requestId: requestId.current, amountMinor: "minor" in amount ? amount.minor : null, reason: String(data.get("reason") ?? "") };
    const read = operatorRefund.safeParse(body);
    const problems: Record<string, string> = Object.fromEntries((read.error?.issues ?? []).map(({ path, message }) => [String(path[0]), message]));
    if ("problem" in amount) problems.amountMinor = amount.problem;
    else if (amount.minor === null) problems.amountMinor = "Enter an amount.";
    else if (amount.minor < smallest) problems.amountMinor = `Refund at least ${money(smallest, currency)}.`;
    else if (amount.minor > refundableMinor) problems.amountMinor = `Refund up to ${most}.`;
    setErrors(problems);
    setFailed(undefined);
    const first = ["amountMinor", "reason"].find((name) => problems[name]);
    if (first) return form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    setPending(true);
    try {
      const { data: refund } = await api<Schema["OperatorRefundResponse"]>("POST", `billing/payments/${id}/refund`, { body: read.data });
      void refresh();
      close();
      const text = money(refund.amountMinor, currency);
      if (refund.state === "UNKNOWN") toast("Stripe has not answered yet", { tone: "info", detail: `The refund of ${text} was asked for. Its result appears here by itself. Do not refund it again.` });
      else if (refund.state === "FAILED" || refund.state === "CANCELED") toast(`The refund of ${text} failed`, { tone: "danger", detail: `${failureWords(refund.failureCode)}.` });
      else toast(`${text} refunded`, { detail: refund.state === "PENDING" ? "Stripe is sending it back." : "It goes back to the original payment method." });
    } catch (error) {
      if (isRefusal(error)) {
        requestId.current = undefined;
        setUnanswered(false);
        void refresh();
      } else setUnanswered(true);
      if (error instanceof ApiFailure && error.code === "INVALID_INPUT") setErrors({ ...error.details });
      setFailed(error);
    } finally {
      setPending(false);
    }
  }
  return (
    <form method="post" noValidate ref={form} onSubmit={submit}>
      <div className="modal-body">
        {unanswered ? (
          <Callout tone="danger">
            <strong>No answer arrived, so the refund may have been made.</strong> Send it again to find out. The money goes back only once.
          </Callout>
        ) : (
          failed !== undefined && <FailureCallout error={failed} />
        )}
        <Callout tone="warning">A refund cannot be undone. The money returns to the original payment method. The subscription stays as it is.</Callout>
        <TextField
          label="Amount" name="amountMinor" required inputMode="decimal" autoComplete="off" readOnly={unanswered} before={symbolOf(currency)} defaultValue={typedAmount(refundableMinor, currency)}
          hint={refundedMinor > 0 ? `Up to ${most}. ${money(refundedMinor, currency)} of ${money(paid, currency)} went back already.` : `Up to ${most}`} error={errors.amountMinor}
        />
        <TextArea label="Reason" name="reason" required readOnly={unanswered} maxLength={300} hint="10 to 300 characters. Saved with the refund and in the audit log." error={errors.reason} />
      </div>
      <footer className="modal-foot">
        <Button onClick={close}>{unanswered ? "Close" : "Cancel"}</Button>
        <Button type="submit" variant="danger" pending={pending} pendingLabel="Refunding…">
          {unanswered ? "Send again" : "Refund"}
        </Button>
      </footer>
    </form>
  );
}

function RetryDialog({ invoice: { id, number, businessName, dueMinor, currency, failureCode, failedAt }, close }: { invoice: Payable; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const amount = money(dueMinor, currency);
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Collect ${amount} from ${businessName}?`}
      confirmLabel="Retry payment"
      impact={[
        ...(failedAt ? [`The last attempt failed: ${failureWords(failureCode)}.`] : []),
        `Stripe charges ${amount} for invoice ${invoiceName(number)} to the saved payment method.`,
        "An invoice is only ever paid once, also when this is pressed twice.",
      ]}
      onConfirm={async () => {
        try {
          const { data } = await api<Schema["OperatorRetryResponse"]>("POST", `billing/invoices/${id}/retry`);
          if (data.result === "PAID") toast(`${amount} collected`, { detail: `Invoice ${invoiceName(number)} is paid.` });
          else if (data.result === "DECLINED") toast("The payment failed again", { tone: "danger", detail: `${failureWords(data.failureCode)}. The invoice stays open.` });
          else toast("Stripe has not answered yet", { tone: "info", detail: "The result appears here by itself. Nobody is charged twice." });
        } finally {
          void refresh();
        }
      }}
    />
  );
}

function EmailDialog({ invoice: { id, number, businessName }, close }: { invoice: Payable; close: () => void }) {
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Email invoice ${invoiceName(number)}?`}
      confirmLabel="Send email"
      impact={[`Every Owner of ${businessName} gets an email with the amounts and a link to the billing page of their workspace.`]}
      onConfirm={async () => {
        const { data } = await api<Schema["OperatorInvoiceEmailResponse"]>("POST", `billing/invoices/${id}/email`);
        if (data.sent === 0) toast("Nobody to send it to", { tone: "danger", detail: "The business has no active Owner." });
        else toast("Invoice sent", { detail: `To ${plural(data.sent, "Owner")}.` });
      }}
    />
  );
}
