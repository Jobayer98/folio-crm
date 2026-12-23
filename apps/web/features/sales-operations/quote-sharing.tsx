"use client";
import { createQuoteLinkInput, quoteLinkExtraDays, quoteLinkLimit } from "@folio/contracts/sales-operations";
import { Download, FileText, Link2, Mail } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { CopyField } from "../../components/shared/copy-field";
import { DateField } from "../../components/shared/date-field";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { NewEmailDialog, useSendingAccounts } from "../communication/public";
import { useContact } from "../customers/public";
import { formatDay, formatInZone, zonedDay } from "../engagement/public";
import { fileSize } from "../files/public";
import { quotesApi, type Quote, type QuoteLink } from "./api";
import { useQuoteLinkCommand } from "./queries";
import { calendarDay, quoteFailure } from "./quote-labels";

const DAY_MS = 86_400_000;
const later = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** A link ends as its last day does, at midnight. */
const lastDay = (link: QuoteLink, zone: string) => formatDay(new Date(Date.parse(link.expiresAt) - 1).toISOString(), zone);
const opened = ({ viewCount, lastViewedAt }: QuoteLink, zone: string) =>
  viewCount === 0 || !lastViewedAt ? "Not opened yet" : `Opened ${viewCount === 1 ? "once" : `${viewCount} times`}, last ${formatInZone(lastViewedAt, zone)}`;

type Open = { kind: "email" | "share" } | { kind: "stop"; link: QuoteLink };

/** How a sent quote reaches the customer: its PDF, an email with it, and links that open it without signing in. */
export function QuoteSharing({ workspaceId, quote, zone, overdue, canEdit, canEmail, onDone }: { workspaceId: string; quote: Quote; zone: string; overdue: boolean; canEdit: boolean; canEmail: boolean; onDone: (message: string) => void }) {
  const [open, setOpen] = useState<Open | null>(null);
  const share = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const accounts = useSendingAccounts(workspaceId, canEmail);
  const contactId = quote.contact && !quote.contact.restricted ? quote.contact.id : "";
  const contact = useContact(workspaceId, contactId, contactId !== "");
  const { pdf } = quote;
  const offered = (quote.status === "SENT" && !overdue) || quote.status === "ACCEPTED";
  const shareable = canEdit && !quote.deal.archived && (offered || quote.status === "DECLINED");
  const today = zonedDay(new Date(), zone);
  const last = later(quote.validUntil, quoteLinkExtraDays);
  const full = quote.links.length >= quoteLinkLimit;
  const close = () => setOpen(null);
  if (!pdf) return null;
  return (
    <section aria-labelledby="quote-sharing" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-5 py-3">
        <h2 id="quote-sharing" ref={heading} tabIndex={-1} className="m-0 text-base font-semibold">
          PDF and links
        </h2>
        <div className="flex flex-wrap gap-2">
          {offered && pdf.status === "READY" && accounts.data && accounts.data.length > 0 && (
            <Button size="sm" disabled={contact.isLoading} onClick={() => setOpen({ kind: "email" })}>
              <Mail aria-hidden="true" />
              Email…
            </Button>
          )}
          {shareable && last >= today && (
            <Button ref={share} size="sm" disabled={full} aria-describedby={full ? "quote-links-full" : undefined} onClick={() => setOpen({ kind: "share" })}>
              <Link2 aria-hidden="true" />
              Share link…
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
        <PdfState pdf={pdf} />
        {pdf.fileId && (
          <Button asChild size="sm">
            <a href={quotesApi.pdfHref(workspaceId, pdf.fileId)} download={pdf.name ?? undefined}>
              <Download aria-hidden="true" />
              Download PDF
            </a>
          </Button>
        )}
      </div>
      {quote.links.length > 0 && (
        <ul aria-label="Links that work" className="m-0 grid list-none border-t border-border-subtle p-0">
          {quote.links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border-subtle px-5 py-3 text-sm last:border-b-0">
              <span className="flex min-w-0 items-start gap-3">
                <Link2 className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                  <span className="font-medium text-ink">Link until {lastDay(link, zone)}</span>
                  <span className="text-ink-muted">{opened(link, zone)}</span>
                  <span className="text-ink-muted">
                    Made on {formatDay(link.createdAt, zone)} by {link.createdBy.name ?? "a former member"}
                  </span>
                </span>
              </span>
              {canEdit && (
                <Button size="sm" variant="ghost" className="ml-4 md:ml-0" aria-label={`Stop the link until ${lastDay(link, zone)}`} onClick={() => setOpen({ kind: "stop", link })}>
                  Stop link…
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {full && shareable && (
        <p id="quote-links-full" className="m-0 border-t border-border-subtle px-5 py-3 text-sm text-ink-muted">
          A quote can have {quoteLinkLimit} working links. Stop one to make another.
        </p>
      )}
      {open?.kind === "share" && <ShareDialog workspaceId={workspaceId} quote={quote} today={today} last={last} onClose={close} returnFocusTo={share} fallback={heading} />}
      {open?.kind === "stop" && <StopDialog workspaceId={workspaceId} quote={quote} link={open.link} zone={zone} onClose={close} onDone={onDone} returnFocusTo={heading} />}
      {open?.kind === "email" && accounts.data && pdf.fileId && (
        <NewEmailDialog
          workspaceId={workspaceId}
          accounts={accounts.data}
          to={contact.data?.email ?? ""}
          subject={`Quote ${quote.number}`}
          attach={{ id: pdf.fileId, name: pdf.name ?? "The PDF" }}
          {...(contactId ? { record: { recordType: "CONTACT", recordId: contactId } as const } : {})}
          sources={[{ type: "deals", id: quote.deal.id, label: "This deal" }]}
          onClose={close}
          onSent={() => {
            close();
            onDone("Email queued.");
          }}
        />
      )}
    </section>
  );
}

function PdfState({ pdf }: { pdf: NonNullable<Quote["pdf"]> }) {
  const row = "flex min-w-0 flex-1 items-start gap-3";
  if (pdf.status === "READY") {
    return (
      <span className={row}>
        <FileText className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
        <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
          <span className="font-medium text-ink">{pdf.name}</span>
          <span className="text-ink-muted">{fileSize(pdf.size ?? 0)}</span>
        </span>
      </span>
    );
  }
  return (
    <span role="status" className={`${row} text-ink-muted`}>
      {pdf.status === "PREPARING" ? <Spinner className="mt-0.5 size-4 shrink-0" /> : <FileText className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />}
      {pdf.status === "PREPARING"
        ? "The PDF is being made. This takes a few seconds."
        : pdf.status === "DELAYED"
          ? "The PDF could not be made yet. Folio keeps trying. If this stays, check in Settings that the workspace's file storage is not full."
          : "This server makes no PDFs. You can still share the quote with a link."}
    </span>
  );
}

/** Makes a link, then shows its address the only time it can be shown. */
function ShareDialog({ workspaceId, quote, today, last, onClose, returnFocusTo, fallback }: { workspaceId: string; quote: Quote; today: string; last: string; onClose: () => void; returnFocusTo: RefObject<HTMLButtonElement | null>; fallback: RefObject<HTMLElement | null> }) {
  const [day, setDay] = useState(last);
  const [checked, setChecked] = useState(false);
  const create = useQuoteLinkCommand(workspaceId, () => quotesApi.createLink(workspaceId, quote.id, day));
  const parsed = createQuoteLinkInput.shape.expiresOn.safeParse(day);
  const error = !parsed.success ? parsed.error.issues[0]?.message : day < today ? "Choose today or a later day." : day > last ? `Choose ${calendarDay(last)} or an earlier day.` : undefined;
  const failure = quoteFailure(create.error);
  // The button goes with the form, so the address takes the focus, ready to be copied.
  const made = Boolean(create.data);
  useEffect(() => {
    if (made) document.getElementById("quote-link")?.focus();
  }, [made]);
  return (
    <Dialog open onOpenChange={(open) => !open && !create.isPending && onClose()}>
      <DialogContent
        title={create.data ? "Copy the link" : `Share ${quote.number}`}
        description={create.data ? "Folio keeps no copy, so this is the only time you can see it." : "Anyone who has the link can see this quote and download its PDF, without signing in. They see nothing else in Folio."}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // With the last link allowed, the button that opened this can't take the focus any more.
          (returnFocusTo.current && !returnFocusTo.current.disabled ? returnFocusTo : fallback).current?.focus();
        }}
      >
        {create.data ? (
          <>
            <CopyField id="quote-link" label="Link" value={create.data.url} hint={`It works until ${calendarDay(day)}. You can stop it sooner on this page.`} />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="primary">Done</Button>
              </DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            aria-label="Share this quote"
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              setChecked(true);
              if (error) return document.getElementById("quote-link-day")?.focus();
              create.mutate(undefined);
            }}
          >
            {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
            <DateField
              id="quote-link-day"
              label="Works until"
              required
              min={today}
              value={day}
              onValueChange={setDay}
              disabled={create.isPending}
              hint={`At most until ${calendarDay(last)}, ${quoteLinkExtraDays} days after the quote's last day.`}
              error={checked ? error : undefined}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={create.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={create.isPending} pendingLabel="Creating…">
                Create link
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StopDialog({ workspaceId, quote, link, zone, onClose, onDone, returnFocusTo }: { workspaceId: string; quote: Quote; link: QuoteLink; zone: string; onClose: () => void; onDone: (message: string) => void; returnFocusTo: RefObject<HTMLElement | null> }) {
  const stop = useQuoteLinkCommand(workspaceId, () => quotesApi.stopLink(workspaceId, quote.id, link.id));
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Stop this link?"
      description={`The link until ${lastDay(link, zone)} stops working at once, and whoever has it can no longer open the quote. This can't be undone, but you can make a new link.`}
      confirmLabel="Stop link"
      pendingLabel="Stopping…"
      pending={stop.isPending}
      error={quoteFailure(stop.error)}
      returnFocusTo={returnFocusTo}
      onConfirm={() =>
        stop.mutate(undefined, {
          onSuccess: () => {
            onClose();
            onDone("Link stopped.");
          },
        })
      }
    />
  );
}
