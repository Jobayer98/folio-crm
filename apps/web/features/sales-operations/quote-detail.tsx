"use client";
import { quoteLineLimit } from "@folio/contracts/sales-operations";
import { ChevronLeft, CircleCheck, CircleX, Clock, Ellipsis, History, Info, Plus, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Fact } from "../../components/shared/record-layout";
import { ButtonSkeleton, FactsSkeleton, RecordHeaderSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { isRecordId } from "../../lib/record-id";
import { useRecordTitle } from "../../lib/title";
import { formatDay, zonedDay } from "../engagement/public";
import { formatMoney } from "../sales/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { quotesApi, type Quote, type QuoteLine } from "./api";
import { useQuote, useQuoteCommand } from "./queries";
import { QuoteAnswerDialog, QuoteDetailsDialog, RemoveLineDialog, SendQuoteDialog } from "./quote-dialogs";
import { calendarDay, plainNumber, quantityText, quoteFailure, quoteStatus } from "./quote-labels";
import { QuoteLineDialog } from "./quote-line-dialog";
import { QuoteSharing } from "./quote-sharing";

type Open = { quote: Quote } & ({ kind: "details" | "send" | "answer" | "add" } | { kind: "edit" | "remove"; line: QuoteLine });

/**
 * One version of a quote: its lines and total, what it says and where it stands. A draft is edited here; a sent one is
 * read-only and is revised into the next version. Every total comes from the server.
 */
export function QuoteDetail() {
  const workspaceId = useWorkspaceId();
  const { quoteId } = useParams<{ quoteId: string }>();
  const router = useRouter();
  const quote = useQuote(workspaceId, quoteId);
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  useRecordTitle(quote.data && `Quote ${quote.data.number}`);
  const [open, setOpen] = useState<Open | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const opener = useRef<HTMLElement | null>(null);
  const revise = useQuoteCommand(workspaceId, (target: Quote) => quotesApi.revise(workspaceId, target));
  const move = useQuoteCommand(workspaceId, ({ target, lines }: { target: Quote; lines: QuoteLine[] }) =>
    quotesApi.setLines(
      workspaceId,
      target,
      lines.map(({ id }) => ({ id })),
    ),
  );

  const failure = failureScope(quote);
  if (failure === "load") {
    const missing = !isRecordId(quoteId) || (quote.error instanceof ApiFailure && quote.error.status === 404);
    return (
      <div className="grid max-w-record gap-6">
        <BackLink href={`/w/${workspaceId}/deals`} label="Deals" />
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Quote not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may belong to a deal you don't have access to.</p>
          </div>
        ) : (
          <ErrorState message={failureMessage(quote.error)} requestId={failureReference(quote.error)} onRetry={() => void quote.refetch()} />
        )}
      </div>
    );
  }
  // Without the workspace's currency and time zone no amount or day can be shown.
  if (failureScope(settings) === "load") {
    return (
      <div className="grid max-w-record gap-6">
        <BackLink href={`/w/${workspaceId}/deals`} label="Deals" />
        <ErrorState message={failureMessage(settings.error)} requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />
      </div>
    );
  }
  if (!quote.data || !membership.data || !settings.data) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading quote" />
        <BackLink href={`/w/${workspaceId}/deals`} label="Deals" />
        <QuoteSkeleton />
      </div>
    );
  }

  const data = quote.data;
  const { currency, timezone } = settings.data;
  const canEdit = membership.data.permissions.includes("deals.update") && !data.deal.archived;
  const isDraft = data.status === "DRAFT";
  const editable = canEdit && isDraft;
  const overdue = data.validUntil < zonedDay(new Date(), timezone);
  const draft = data.versions.find((version) => version.status === "DRAFT");
  const problem = quoteFailure(revise.error ?? move.error);
  const show = (next: Open) => {
    opener.current = document.activeElement as HTMLElement | null;
    setOpen(next);
  };
  const close = () => setOpen(null);
  const done = (message: string) => {
    close();
    setToast(message);
  };
  const shift = (index: number, by: 1 | -1) => {
    // The menus stay usable meanwhile, so the keyboard keeps its place; a second move waits for the first.
    if (move.isPending) return;
    const lines = [...data.lines];
    const [line] = lines.splice(index, 1);
    if (!line) return;
    lines.splice(index + by, 0, line);
    move.mutate({ target: data, lines }, { onSuccess: () => setToast(`${line.name} moved ${by === 1 ? "down" : "up"}.`) });
  };
  const menu = (line: QuoteLine, index: number) => (
    <LineMenu
      line={line}
      first={index === 0}
      last={index === data.lines.length - 1}
      onMove={(by) => shift(index, by)}
      onOpen={(kind, button) => {
        opener.current = button;
        setOpen({ kind, line, quote: data });
      }}
    />
  );
  const dialog = { workspaceId, onClose: close, onDone: done, returnFocusTo: opener };

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      <BackLink href={`/w/${workspaceId}/deals/${data.deal.id}`} label={data.deal.title} />
      {failure === "refresh" && <RefreshFailure requestId={failureReference(quote.error)} onRetry={() => void quote.refetch()} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
            Quote {data.number} <span className="font-normal text-ink-muted">version {data.version}</span>
          </h1>
          <p className="m-0 text-2xl font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">{formatMoney(data.subtotal, currency)}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <Badge tone={quoteStatus[data.status].tone}>{quoteStatus[data.status].label}</Badge>
            <span className="[overflow-wrap:anywhere]">{data.contact && !data.contact.restricted ? `For ${data.contact.name}` : data.contact ? "For a contact you can't see" : "No contact"}</span>
            {data.deal.archived && <Badge tone="warning">Deal archived</Badge>}
          </div>
        </div>
        {canEdit && (
          <div className="flex max-w-full min-w-0 flex-wrap gap-2">
            {isDraft && (
              <Button variant="primary" disabled={data.lines.length === 0} onClick={() => show({ kind: "send", quote: data })}>
                Mark as sent…
              </Button>
            )}
            {data.status === "SENT" && !overdue && (
              <>
                {draft ? (
                  <Button asChild>
                    <Link href={`/w/${workspaceId}/quotes/${draft.id}`}>Open version {draft.version}</Link>
                  </Button>
                ) : (
                  <Button
                    pending={revise.isPending || revise.isSuccess}
                    pendingLabel="Revising…"
                    onClick={() => revise.mutate(data, { onSuccess: (next) => router.push(`/w/${workspaceId}/quotes/${next.id}`) })}
                  >
                    Revise
                  </Button>
                )}
                <Button variant="primary" onClick={() => show({ kind: "answer", quote: data })}>
                  Record answer…
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {problem && <ErrorState tone={problem.tone} message={problem.message.replace(" Close this window to see the latest version.", " The latest version is shown.")} requestId={problem.requestId} />}
      <StateNotice workspaceId={workspaceId} quote={data} zone={timezone} overdue={overdue} canEdit={canEdit} />

      <QuoteSharing
        workspaceId={workspaceId}
        quote={data}
        zone={timezone}
        overdue={overdue}
        canEdit={membership.data.permissions.includes("deals.update")}
        canEmail={membership.data.permissions.includes("conversations.reply")}
        onDone={setToast}
      />

      <section aria-labelledby="quote-lines" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-5 py-3">
          <h2 id="quote-lines" className="m-0 text-base font-semibold">
            Lines
          </h2>
          {editable && data.lines.length > 0 && (
            <Button size="sm" disabled={data.lines.length >= quoteLineLimit} onClick={() => show({ kind: "add", quote: data })}>
              <Plus aria-hidden="true" />
              Add a line
            </Button>
          )}
        </div>
        {data.lines.length === 0 ? (
          <div className="grid justify-items-center gap-2 px-6 py-10 text-center">
            <h3 className="m-0 text-base font-semibold text-ink">No lines yet</h3>
            <p className="m-0 max-w-md text-sm text-ink-muted">{editable ? "Add what you offer, from your products or typed by hand. A quote needs at least one line before you send it." : "Nothing was added to this quote."}</p>
            {editable && (
              <Button variant="primary" className="mt-2" onClick={() => show({ kind: "add", quote: data })}>
                Add a line
              </Button>
            )}
          </div>
        ) : (
          <>
            <table aria-labelledby="quote-lines" aria-busy={move.isPending || undefined} className="hidden w-full border-separate border-spacing-0 text-left text-sm md:table">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:border-b [&_th]:border-border-subtle [&_th]:font-medium">
                <tr>
                  <th scope="col" className="px-5 py-2.5">
                    Item
                  </th>
                  {["Quantity", "Unit price", "Discount", "Total"].map((label) => (
                    <th key={label} scope="col" className={cn("px-4 py-2.5 text-right", label === "Total" && !editable && "pr-5")}>
                      {label}
                    </th>
                  ))}
                  {editable && (
                    <th scope="col" className="w-14 px-2 py-2.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line, index) => (
                  <tr key={line.id} className="align-top [&>td]:border-b [&>td]:border-border-subtle">
                    <td className="max-w-md px-5 py-3 [overflow-wrap:anywhere]">
                      <LineName line={line} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums [overflow-wrap:anywhere]">{quantityText(line)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{formatMoney(line.unitPrice, currency)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{discountText(line)}</td>
                    <td className={cn("px-4 py-3 text-right font-medium whitespace-nowrap tabular-nums", !editable && "pr-5")}>{formatMoney(line.lineTotal, currency)}</td>
                    {editable && <td className="px-2 py-1.5">{menu(line, index)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <ul aria-labelledby="quote-lines" aria-busy={move.isPending || undefined} className="m-0 grid list-none p-0 md:hidden">
              {data.lines.map((line, index) => (
                <li key={line.id} className="flex items-start gap-2 border-b border-border-subtle px-5 py-3">
                  <div className="grid min-w-0 flex-1 gap-1 [overflow-wrap:anywhere]">
                    <LineName line={line} />
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                      <span className="text-ink-muted tabular-nums">
                        {quantityText(line)} × {formatMoney(line.unitPrice, currency)}
                        {Number(line.discountPercent) > 0 && `, less ${discountText(line)}`}
                      </span>
                      <span className="font-medium tabular-nums">{formatMoney(line.lineTotal, currency)}</span>
                    </span>
                  </div>
                  {editable && menu(line, index)}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 py-4">
              <span className="text-sm text-ink-muted">Prices exclude tax.</span>
              <span className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">Total {formatMoney(data.subtotal, currency)}</span>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="quote-details" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
          <h2 id="quote-details" className="m-0 text-base font-semibold">
            Details
          </h2>
          {editable && (
            <Button size="sm" onClick={() => show({ kind: "details", quote: data })}>
              Edit details
            </Button>
          )}
        </div>
        <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2">
          <Fact label="Valid until">{calendarDay(data.validUntil)}</Fact>
          <Fact label="Contact">
            {data.contact &&
              (data.contact.restricted ? <span className="text-ink-muted">Restricted contact</span> : <Link href={`/w/${workspaceId}/contacts/${data.contact.id}`}>{data.contact.name}</Link>)}
          </Fact>
          <Fact label="Note on the quote">{data.note && <span className="whitespace-pre-line">{data.note}</span>}</Fact>
          <Fact label="Created">
            {formatDay(data.createdAt, timezone)} by {data.createdBy.name ?? "a former member"}
          </Fact>
        </dl>
      </section>

      {data.versions.length > 1 && (
        <section aria-labelledby="quote-versions" className="grid gap-3 rounded-surface border border-border-subtle bg-surface p-5">
          <h2 id="quote-versions" className="m-0 text-base font-semibold">
            Versions
          </h2>
          <ol className="m-0 grid list-none p-0 text-sm">
            {[...data.versions].reverse().map((version) => (
              <li key={version.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle py-2.5 first:border-t-0 first:pt-0 last:pb-0">
                {version.id === data.id ? (
                  <span aria-current="page" className="font-medium">
                    Version {version.version}
                  </span>
                ) : (
                  <Link href={`/w/${workspaceId}/quotes/${version.id}`} className="record-link">
                    Version {version.version}
                  </Link>
                )}
                <Badge tone={quoteStatus[version.status].tone}>{quoteStatus[version.status].label}</Badge>
                <span className="text-ink-muted">{version.sentAt ? `Sent ${formatDay(version.sentAt, timezone)}` : "Not sent"}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {open?.kind === "add" && <QuoteLineDialog workspaceId={workspaceId} quote={open.quote} currency={currency} onClose={close} onSaved={setToast} returnFocusTo={opener} />}
      {open?.kind === "edit" && <QuoteLineDialog workspaceId={workspaceId} quote={open.quote} line={open.line} currency={currency} onClose={close} onSaved={setToast} returnFocusTo={opener} />}
      {open?.kind === "remove" && <RemoveLineDialog {...dialog} quote={open.quote} line={open.line} />}
      {open?.kind === "details" && <QuoteDetailsDialog {...dialog} quote={open.quote} zone={timezone} />}
      {open?.kind === "send" && <SendQuoteDialog {...dialog} quote={open.quote} currency={currency} />}
      {open?.kind === "answer" && <QuoteAnswerDialog {...dialog} quote={open.quote} currency={currency} />}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

const discountText = (line: QuoteLine) => `${plainNumber(line.discountPercent)}%`;

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex min-w-0 items-center gap-1 justify-self-start text-sm font-medium no-underline">
      <ChevronLeft className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{label}</span>
    </Link>
  );
}

function LineName({ line }: { line: QuoteLine }) {
  return (
    <span className="grid gap-0.5">
      <span className="font-medium text-ink">{line.name}</span>
      {line.sku && <span className="text-ink-muted">{line.sku}</span>}
      {line.description && <span className="whitespace-pre-line text-ink-muted">{line.description}</span>}
    </span>
  );
}

function LineMenu({
  line,
  first,
  last,
  onMove,
  onOpen,
}: {
  line: QuoteLine;
  first: boolean;
  last: boolean;
  onMove: (by: 1 | -1) => void;
  onOpen: (kind: "edit" | "remove", button: HTMLButtonElement | null) => void;
}) {
  const button = useRef<HTMLButtonElement | null>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={button} variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${line.name}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onOpen("edit", button.current)}>Edit…</DropdownMenuItem>
        {!first && <DropdownMenuItem onSelect={() => onMove(-1)}>Move up</DropdownMenuItem>}
        {!last && <DropdownMenuItem onSelect={() => onMove(1)}>Move down</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-danger" onSelect={() => onOpen("remove", button.current)}>
          Remove…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Where the quote stands and what that means for the reader. A draft in time needs no words. */
function StateNotice({ workspaceId, quote, zone, overdue, canEdit }: { workspaceId: string; quote: Quote; zone: string; overdue: boolean; canEdit: boolean }) {
  const latest = quote.versions.at(-1);
  const decided = quote.decidedAt ? formatDay(quote.decidedAt, zone) : "";
  const by = quote.decidedBy ? `, recorded by ${quote.decidedBy.name ?? "a former member"}` : "";
  const note = quote.decisionNote && <span className="whitespace-pre-line">{quote.decisionNote}</span>;
  if (quote.deal.archived && (quote.status === "DRAFT" || quote.status === "SENT")) {
    return <Notice icon={Info} title="The deal is archived.">Restore the deal to go on with this quote.</Notice>;
  }
  switch (quote.status) {
    case "DRAFT":
      return overdue ? (
        <Notice icon={Clock} tone="warning" title={`The last day was ${calendarDay(quote.validUntil)}.`}>
          {canEdit ? "Choose a later day under Details before you send this quote." : "It needs a later day before it can be sent."}
        </Notice>
      ) : null;
    case "SENT":
      return overdue ? (
        <Notice icon={Clock} tone="warning" title={`Expired. It was valid until ${calendarDay(quote.validUntil)}.`}>
          Create a new quote on the deal if the customer is still interested.
        </Notice>
      ) : (
        <Notice icon={Info} tone="info" title={`Sent on ${quote.sentAt ? formatDay(quote.sentAt, zone) : ""}. Valid until ${calendarDay(quote.validUntil)}.`}>
          A sent quote can't be changed. Revise it to make a new version; this one stays valid until you send that.
        </Notice>
      );
    case "ACCEPTED":
      return (
        <Notice icon={CircleCheck} tone="success" title={`Accepted on ${decided}${by}.`}>
          {note}
        </Notice>
      );
    case "DECLINED":
      return (
        <Notice icon={CircleX} tone="danger" title={`Declined on ${decided}${by}.`}>
          {note}
        </Notice>
      );
    case "EXPIRED":
      return (
        <Notice icon={Clock} tone="warning" title={`Expired. It was valid until ${calendarDay(quote.validUntil)}.`}>
          Create a new quote on the deal if the customer is still interested.
        </Notice>
      );
    case "SUPERSEDED":
      return (
        <Notice icon={History} title="A newer version replaced this one.">
          {latest && <Link href={`/w/${workspaceId}/quotes/${latest.id}`}>Open version {latest.version}</Link>}
        </Notice>
      );
  }
}

const noticeTone = {
  neutral: ["bg-surface-muted", "text-ink-muted"],
  info: ["bg-info-tint", "text-info"],
  success: ["bg-success-tint", "text-success"],
  warning: ["bg-warning-tint", "text-warning"],
  danger: ["bg-danger-tint", "text-danger"],
} as const;

function Notice({ icon: Icon, tone = "neutral", title, children }: { icon: LucideIcon; tone?: keyof typeof noticeTone; title: string; children?: ReactNode }) {
  const [surface, ink] = noticeTone[tone];
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-control px-4 py-3 text-sm text-ink", surface)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", ink)} aria-hidden="true" />
      <div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
        <strong className="font-semibold">{title}</strong>
        {children}
      </div>
    </div>
  );
}

/** The quote page before the quote arrives: number and total, the lines, then the details. */
export function QuoteSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        amount
        actions={
          <>
            <ButtonSkeleton className="w-20" />
            <ButtonSkeleton primary className="w-32" />
          </>
        }
      />
      <div className="rounded-surface border border-border-subtle bg-surface">
        <p className="m-0 flex min-h-14 items-center border-b border-border-subtle px-5 text-base font-semibold text-ink">Lines</p>
        {times(3).map((row) => (
          <div key={row} className="flex items-start justify-between gap-6 border-b border-border-subtle px-5 py-3">
            <div className="grid min-w-0 flex-1 gap-1">
              <TextSkeleton className={widthAt(row)} />
              <TextSkeleton className={shortWidthAt(row)} />
            </div>
            <TextSkeleton className="w-24" />
          </div>
        ))}
        <div className="flex justify-between gap-3 px-5 py-4">
          <TextSkeleton className="w-32" />
          <TextSkeleton className="w-32" />
        </div>
      </div>
      <FactsSkeleton wide title="Details" labels={["Valid until", "Contact", "Note on the quote", "Created"]} />
    </div>
  );
}
