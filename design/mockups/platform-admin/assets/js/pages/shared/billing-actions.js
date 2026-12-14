/** Refunds and payment retries. Payment status is separate from subscription and business status. */
import { input, textarea } from "../../components/forms.js";
import { openModal, toast } from "../../components/overlays.js";
import { callout } from "../../components/ui.js";
import { business } from "../../selectors.js";
import { newId, store } from "../../store.js";
import { money, nowIso } from "../../utils/format.js";
import { html } from "../../utils/html.js";

export const refundable = (txn) => (txn.status === "succeeded" || txn.status === "partially_refunded" ? Math.round((txn.amount - txn.refundedAmount) * 100) / 100 : 0);

export function refundTransaction(txnId) {
  const txn = store.state.transactions.find((t) => t.id === txnId);
  const b = business(txn.businessId);
  const max = refundable(txn);
  openModal({
    title: "Refund payment",
    description: `${money(txn.amount, { cents: true })} from ${b.name}, paid by ${txn.method}.`,
    danger: true,
    submitLabel: "Issue refund",
    pendingLabel: "Refunding…",
    body: html`
      ${callout("warning", "triangle-alert", html`<span class="small">A refund cannot be undone. The money returns to the original payment method. The subscription stays as it is.</span>`)}
      ${input({ name: "amount", label: "Amount (USD)", type: "number", required: true, value: max.toFixed(2), prefix: "$", attrs: `min="0.5" max="${max}" step="0.01"`, hint: `Up to ${money(max, { cents: true })}` })}
      ${textarea({ name: "reason", label: "Reason", required: true, attrs: 'minlength="10" maxlength="300"', hint: "At least 10 characters. Saved to the audit log." })}`,
    onSubmit: ({ amount, reason }) => {
      const value = Math.round(Number(amount) * 100) / 100;
      store.update((state) => {
        const record = state.transactions.find((t) => t.id === txnId);
        record.refundedAmount = Math.round((record.refundedAmount + value) * 100) / 100;
        record.status = record.refundedAmount >= record.amount ? "refunded" : "partially_refunded";
        state.refunds.unshift({ id: newId("ref"), transactionId: txnId, invoiceId: record.invoiceId, businessId: record.businessId, amount: value, reason, by: store.admin().id, at: nowIso(), status: "completed" });
        store.audit({ action: "payment.refunded", resourceType: "transaction", resourceId: txnId, businessId: record.businessId, reason, before: { refunded: Math.round((record.refundedAmount - value) * 100) / 100 }, after: { refunded: record.refundedAmount, status: record.status } });
      });
      toast(`Refunded ${money(value, { cents: true })}`, { detail: b.name });
    },
  });
}

/** An expired or blocked card declines again; other failures clear on retry. */
export function retryPayment(invoiceId) {
  const invoice = store.state.invoices.find((i) => i.id === invoiceId);
  const b = business(invoice.businessId);
  const last = store.state.transactions.filter((t) => t.invoiceId === invoiceId).at(-1);
  openModal({
    title: "Retry this payment?",
    description: `${money(invoice.amount, { cents: true })} for ${invoice.number}, ${b.name}.`,
    submitLabel: "Retry payment",
    pendingLabel: "Charging…",
    body: html`${callout("neutral", "info", html`<span class="small">The last attempt failed: <strong>${last?.failureReason ?? "unknown"}</strong>. Retrying charges ${last?.method ?? "the saved method"} again.</span>`)}`,
    onSubmit: () => {
      const declines = /expired|declined by issuer|Authentication/i.test(last?.failureReason ?? "");
      store.update((state) => {
        const record = state.invoices.find((i) => i.id === invoiceId);
        const attempt = { id: newId("txn"), invoiceId, businessId: record.businessId, amount: record.amount, status: declines ? "failed" : "succeeded", at: nowIso(), method: last.method, provider: last.provider, failureReason: declines ? last.failureReason : null, refundedAmount: 0, providerRef: newId("pi") };
        state.transactions.push(attempt);
        if (!declines) {
          record.status = "paid";
          const sub = state.subscriptions.find((s) => s.id === record.subscriptionId);
          if (sub.status === "past_due" && !state.invoices.some((i) => i.subscriptionId === sub.id && i.status === "open")) {
            sub.status = "active";
            sub.events.push({ at: nowIso(), type: "Recovered", detail: `Invoice ${record.number} paid`, actor: store.admin().name });
          }
        }
        store.audit({ action: "payment.retried", resourceType: "invoice", resourceId: invoiceId, businessId: record.businessId, result: declines ? "failure" : "success", after: { invoice: record.status } });
      });
      if (declines) toast("The payment was declined again", { tone: "danger", detail: `${last.failureReason}. Ask the business to update its card.` });
      else toast("Payment collected", { detail: `${invoice.number} is paid.` });
    },
  });
}
