"use client";
import { quoteFieldRules, quoteNoteLimit } from "@folio/contracts/sales-operations";
import { type RefObject, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { DateField } from "../../components/shared/date-field";
import { ErrorState } from "../../components/shared/error-state";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { zonedDay } from "../engagement/public";
import { formatMoney, useDeal } from "../sales/public";
import { quotesApi, type Quote, type QuoteLine } from "./api";
import { useQuoteCommand } from "./queries";
import { calendarDay, quoteFailure } from "./quote-labels";

interface Props {
  workspaceId: string;
  /** The quote as it was when the dialog opened, so a change by someone else is noticed and not overwritten. */
  quote: Quote;
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}

/** A plain text field for several lines, with its count close to the limit. */
function NoteField({ id, label, hint, value, onChange, error }: { id: string; label: string; hint: string; value: string; onChange: (value: string) => void; error: string | undefined }) {
  const length = Array.from(value).length;
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-meta font-medium text-ink">
        {label}
      </label>
      <Textarea id={id} rows={3} value={value} onChange={(event) => onChange(event.target.value)} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : `${id}-hint`} />
      {error ? (
        <span role="alert" id={`${id}-error`} className="text-sm text-danger">
          {error}
        </span>
      ) : (
        <span id={`${id}-hint`} className="text-sm text-ink-muted">
          {length > quoteNoteLimit - 100 ? `${length} of ${quoteNoteLimit} characters` : hint}
        </span>
      )}
    </div>
  );
}
const problemOf = (result: { success: boolean; error?: { issues: Array<{ message: string }> } | undefined }) => (result.success ? undefined : (result.error?.issues[0]?.message ?? "Check this field."));

/** The last day, the contact and the note of a draft. */
export function QuoteDetailsDialog({ workspaceId, quote, zone, onClose, onDone, returnFocusTo }: Props & { zone: string }) {
  const deal = useDeal(workspaceId, quote.deal.id);
  const [validUntil, setValidUntil] = useState(quote.validUntil);
  const [contactId, setContactId] = useState(quote.contact?.id ?? "");
  const [note, setNote] = useState(quote.note ?? "");
  const [checked, setChecked] = useState(false);
  const save = useQuoteCommand(workspaceId, (changes: Parameters<typeof quotesApi.update>[2]) => quotesApi.update(workspaceId, quote, changes));
  const today = zonedDay(new Date(), zone);
  const day = quoteFieldRules.validUntil.safeParse(validUntil);
  const words = quoteFieldRules.note.safeParse(note);
  const dayError = problemOf(day) ?? (validUntil !== quote.validUntil && validUntil < today ? "Choose today or a later day." : undefined);
  const noteError = problemOf(words);
  const failure = quoteFailure(save.error);
  const changes = {
    ...(validUntil !== quote.validUntil ? { validUntil } : {}),
    ...(contactId !== (quote.contact?.id ?? "") ? { contactId: contactId || null } : {}),
    ...(words.success && words.data !== quote.note ? { note: words.data } : {}),
  };
  const dirty = Object.keys(changes).length > 0 || Boolean(noteError);
  const contacts = (deal.data?.contacts ?? []).filter((contact) => !contact.restricted).map((contact) => ({ value: contact.contactId, label: contact.name ?? "" }));
  // The contact on the quote may have left the deal, or be out of the reader's sight.
  const current = quote.contact && !contacts.some((contact) => contact.value === quote.contact?.id) ? [{ value: quote.contact.id, label: quote.contact.name ?? "Restricted contact" }] : [];
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title="Edit quote details"
        description="Fields marked * are required."
        unsaved={dirty && !save.isPending}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current?.isConnected) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          aria-label="Edit quote details"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            setChecked(true);
            if (dayError) return document.getElementById("quote-valid-until")?.focus();
            if (noteError) return document.getElementById("quote-note")?.focus();
            if (!dirty) return onClose();
            save.mutate(changes, { onSuccess: () => onDone("Quote saved.") });
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <DateField
              id="quote-valid-until"
              label="Valid until"
              required
              min={today}
              value={validUntil}
              onValueChange={setValidUntil}
              hint="The last day the customer can accept it."
              error={checked ? dayError : undefined}
            />
            <SelectField
              id="quote-contact"
              label="Contact"
              value={contactId}
              onValueChange={setContactId}
              options={[...current, ...contacts]}
              emptyLabel="No contact"
              disabled={save.isPending || deal.isPending}
              hint="One of the deal's contacts."
            />
            <NoteField id="quote-note" label="Note on the quote" hint="The customer reads it. Line breaks are kept." value={note} onChange={setNote} error={noteError} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save changes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SendQuoteDialog({ workspaceId, quote, currency, onClose, onDone, returnFocusTo }: Props & { currency: string }) {
  const send = useQuoteCommand(workspaceId, () => quotesApi.send(workspaceId, quote));
  const failure = quoteFailure(send.error);
  const replaced = quote.versions.find((version) => version.status === "SENT");
  return (
    <Dialog open onOpenChange={(open) => !open && !send.isPending && onClose()}>
      <DialogContent
        title={`Mark ${quote.number} as sent?`}
        description={`${formatMoney(quote.subtotal, currency)}, valid until ${calendarDay(quote.validUntil)}. Folio does not send it for you.`}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current?.isConnected) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
        <p className="m-0 text-sm text-ink">
          A sent quote can't be changed. To change something later, you make a new version. Once it is marked, you can download its PDF, email it or share a link.
          {replaced && ` This version replaces version ${replaced.version}, which is with the customer now.`}
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button disabled={send.isPending}>Cancel</Button>
          </DialogClose>
          <Button variant="primary" pending={send.isPending} pendingLabel="Saving…" onClick={() => send.mutate(undefined, { onSuccess: () => onDone("Quote marked as sent.") })}>
            Mark as sent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What the customer said. The deal's amount can follow the quote while the deal is open; its stage never moves. */
export function QuoteAnswerDialog({ workspaceId, quote, currency, onClose, onDone, returnFocusTo }: Props & { currency: string }) {
  const deal = useDeal(workspaceId, quote.deal.id);
  const [answer, setAnswer] = useState<"accepted" | "declined">("accepted");
  const [note, setNote] = useState("");
  const [setsAmount, setSetsAmount] = useState(true);
  const open = Boolean(deal.data && deal.data.closedAt === null);
  const offersAmount = answer === "accepted" && open;
  const words = quoteFieldRules.note.safeParse(note);
  const noteError = problemOf(words);
  const record = useQuoteCommand(workspaceId, () => {
    const body = words.data ? { note: words.data } : {};
    return answer === "accepted" ? quotesApi.accept(workspaceId, quote, { ...body, updateDealAmount: offersAmount && setsAmount }) : quotesApi.decline(workspaceId, quote, body);
  });
  const failure = quoteFailure(record.error);
  return (
    <Dialog open onOpenChange={(next) => !next && !record.isPending && onClose()}>
      <DialogContent
        title="Record the customer's answer"
        description={`${quote.number}, ${formatMoney(quote.subtotal, currency)}`}
        unsaved={note !== "" && !record.isPending}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current?.isConnected) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          aria-label="Record the customer's answer"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (noteError) return document.getElementById("answer-note")?.focus();
            record.mutate(undefined, { onSuccess: () => onDone(answer === "accepted" ? "Quote accepted." : "Quote declined.") });
          }}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <RadioGroupField
            name="quote-answer"
            legend="Answer"
            required
            value={answer}
            onChange={setAnswer}
            disabled={record.isPending}
            listClassName="grid-cols-2"
            options={[
              { value: "accepted", label: "Accepted" },
              { value: "declined", label: "Declined" },
            ]}
          />
          <fieldset disabled={record.isPending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <NoteField id="answer-note" label="Note" hint="Only your team reads it, such as who confirmed and how." value={note} onChange={setNote} error={noteError} />
            {offersAmount && (
              <div className="flex items-start gap-2 text-sm">
                <Checkbox id="answer-amount" className="mt-0.5" checked={setsAmount} onCheckedChange={(next) => setSetsAmount(next === true)} aria-describedby="answer-amount-hint" />
                <span className="grid gap-0.5">
                  <label htmlFor="answer-amount">Set the deal's amount to {formatMoney(quote.subtotal, currency)}</label>
                  <span id="answer-amount-hint" className="text-ink-muted">
                    The deal stays in its stage. Close it as won on the deal when you're ready.
                  </span>
                </span>
              </div>
            )}
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={record.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={deal.isPending} pending={record.isPending} pendingLabel="Saving…">
              Record answer
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveLineDialog({ workspaceId, quote, line, onClose, onDone, returnFocusTo }: Props & { line: QuoteLine }) {
  const remove = useQuoteCommand(workspaceId, () =>
    quotesApi.setLines(
      workspaceId,
      quote,
      quote.lines.filter((one) => one.id !== line.id).map(({ id }) => ({ id })),
    ),
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Remove ${line.name}?`}
      description="The line leaves this quote and its total. The product itself is kept."
      confirmLabel="Remove line"
      pendingLabel="Removing…"
      pending={remove.isPending}
      error={quoteFailure(remove.error)}
      {...(returnFocusTo ? { returnFocusTo } : {})}
      onConfirm={() => remove.mutate(undefined, { onSuccess: () => onDone("Line removed.") })}
    />
  );
}
