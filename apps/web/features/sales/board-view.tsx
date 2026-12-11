"use client";
import { CalendarDays, Ellipsis, GripVertical, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState, type DragEvent, type KeyboardEvent } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Person } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { ApiFailure, failureReference, failureScope } from "../tenancy/public";
import type { BoardColumn, BoardDeal, Pipeline, StageCategory } from "./api";
import { categoryLabel, dealFailure, formatMoney } from "./labels";
import { type BoardMove, useBoard, useBoardMore, useBoardMove } from "./queries";
import { StageDialog, type StageMode } from "./stage-dialog";

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const formatDay = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`));

const emptyText: Record<StageCategory, string> = {
  OPEN: "No deals in this stage",
  WON: "No deals won in the last 30 days",
  LOST: "No deals lost in the last 30 days",
};
/** The column meter shows the win probability: accent for open stages, success for won, neutral for lost. */
const meterTone: Record<StageCategory, string> = { OPEN: "bg-action", WON: "bg-success", LOST: "bg-ink-subtle" };
const categoryText: Record<StageCategory, string> = { OPEN: "text-ink-muted", WON: "text-success", LOST: "text-danger" };
const conflictMessage = "This deal changed. The board was refreshed.";

type Dialog = { mode: StageMode; deal: BoardDeal; stageId?: string | undefined };

/**
 * The working board: one column per active Open stage and one Won and one Lost column (deals closed in the last 30
 * days, BR-SAL-028), each with the count and total of the visible deals. Cards move by drag and drop or by keyboard:
 * the grip button takes the arrow keys (up and down within the stage, left and right to the next Open stage), and the
 * card's menu offers "Move to" every Open stage. Moves between Open stages are optimistic and roll back on a refusal
 * with an explanation; a drop on Won or Lost opens the close dialog first, never optimistic. Results are announced to
 * screen readers.
 */
export default function BoardView({
  workspaceId,
  pipeline,
  owner,
  currency,
  myMembershipId,
  canMove,
  canCreate,
  onCreate,
  onToast,
}: {
  workspaceId: string;
  pipeline: Pipeline;
  owner: string;
  currency: string;
  myMembershipId: string;
  canMove: boolean;
  canCreate: boolean;
  onCreate: (stageId: string) => void;
  onToast: (message: string) => void;
}) {
  const board = useBoard(workspaceId, pipeline.id, owner);
  const more = useBoardMore(workspaceId, pipeline.id, owner);
  const moveCard = useBoardMove(workspaceId, pipeline.id, owner);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dragging, setDragging] = useState<{ dealId: string; fromKey: string } | null>(null);
  const [dropAt, setDropAt] = useState<{ key: string; index: number } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [problem, setProblem] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

  const stages = useMemo(() => new Map(pipeline.stages.map((s) => [s.id, s])), [pipeline.stages]);
  const firstActive = useCallback(
    (category: StageCategory) => pipeline.stages.find((s) => s.category === category && s.archivedAt === null)?.id,
    [pipeline.stages],
  );
  const columnTitle = useCallback(
    (column: Pick<BoardColumn, "key" | "category">) => {
      if (column.category === "OPEN") return stages.get(column.key)?.name ?? "";
      const named = pipeline.stages.filter((s) => s.category === column.category && s.archivedAt === null);
      return named.length === 1 ? (named[0]?.name ?? categoryLabel[column.category]) : categoryLabel[column.category];
    },
    [pipeline.stages, stages],
  );

  const scope = failureScope(board);
  if (scope === "load") {
    const failure = dealFailure(board.error);
    return <ErrorState message={failure?.message ?? ""} requestId={failure?.requestId} onRetry={() => void board.refetch()} />;
  }
  if (!board.data) return <BoardSkeleton />;
  const columns = board.data.columns;

  /** Sends a card to `index` of an Open column, with the cards around that place as its neighbours. */
  const perform = (move: BoardMove, via: "keyboard" | "pointer" | "menu") => {
    const from = columns.find((c) => c.key === move.fromKey);
    const to = columns.find((c) => c.key === move.toKey);
    if (!from || !to || to.category !== "OPEN") return;
    const rest = to.deals.filter((d) => d.id !== move.deal.id);
    const index = Math.min(Math.max(move.index, 0), rest.length);
    if (move.fromKey === move.toKey && from.deals.findIndex((d) => d.id === move.deal.id) === index) return;
    const after = rest[index - 1];
    const before = rest[index];
    const neighbours = { ...(after ? { afterDealId: after.id } : {}), ...(before ? { beforeDealId: before.id } : {}) };
    if (move.fromKey === move.toKey && !after && !before) return;
    setProblem(null);
    if (via === "keyboard") setFocusId(move.deal.id);
    const where = `${columnTitle(to)}, position ${index + 1} of ${rest.length + 1}`;
    moveCard.mutate(
      { ...move, index, neighbours },
      {
        onSuccess: () => setAnnouncement(`${move.deal.title} moved to ${where}.`),
        onError: (error) => {
          const conflict = error instanceof ApiFailure && error.status === 409;
          const failure = dealFailure(error);
          const message = conflict ? conflictMessage : (failure?.message ?? conflictMessage);
          setProblem({ message, requestId: failure?.requestId });
          setAnnouncement(`${move.deal.title} was not moved. ${message}`);
        },
      },
    );
  };

  const closeIn = (deal: BoardDeal, category: "WON" | "LOST") => setDialog({ mode: "close", deal, stageId: firstActive(category) });

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, column: BoardColumn, deal: BoardDeal) => {
    const index = column.deals.findIndex((d) => d.id === deal.id);
    const open = columns.filter((c) => c.category === "OPEN");
    const at = open.findIndex((c) => c.key === column.key);
    let target: { key: string; index: number } | null = null;
    if (event.key === "ArrowUp" && index > 0) target = { key: column.key, index: index - 1 };
    else if (event.key === "ArrowDown" && index < column.deals.length - 1) target = { key: column.key, index: index + 1 };
    else if (event.key === "ArrowLeft" && at > 0) target = { key: open[at - 1]?.key ?? "", index };
    else if (event.key === "ArrowRight" && at < open.length - 1) target = { key: open[at + 1]?.key ?? "", index };
    else if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    if (!target) {
      setAnnouncement(`${deal.title} can't move further that way.`);
      return;
    }
    // One move at a time: the next one needs the version the server returns.
    if (moveCard.isPending) {
      setAnnouncement("Still saving the last move. Try again in a moment.");
      return;
    }
    perform({ deal, fromKey: column.key, toKey: target.key, index: target.index }, "keyboard");
  };

  const onDragOver = (event: DragEvent<HTMLOListElement>, column: BoardColumn) => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-card]")].filter((el) => el.dataset.card !== dragging.dealId);
    const index = column.category === "OPEN" ? cards.filter((el) => el.getBoundingClientRect().top + el.offsetHeight / 2 < event.clientY).length : 0;
    if (dropAt?.key !== column.key || dropAt.index !== index) setDropAt({ key: column.key, index });
  };
  const onDrop = (event: DragEvent<HTMLOListElement>, column: BoardColumn) => {
    event.preventDefault();
    const drag = dragging;
    const index = dropAt?.key === column.key ? dropAt.index : column.deals.length;
    setDragging(null);
    setDropAt(null);
    const deal = drag && columns.find((c) => c.key === drag.fromKey)?.deals.find((d) => d.id === drag.dealId);
    if (!drag || !deal) return;
    if (column.category === "OPEN") perform({ deal, fromKey: drag.fromKey, toKey: column.key, index }, "pointer");
    else closeIn(deal, column.category);
  };

  return (
    <>
      <p id="board-keyboard-help" className="sr-only">
        Use the arrow keys to move this deal: up and down within its stage, left and right to the next stage.
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {scope === "refresh" && <RefreshFailure requestId={failureReference(board.error)} onRetry={() => void board.refetch()} />}
      {problem && <ErrorState tone="warning" message={problem.message} requestId={problem.requestId} />}
      {/* Scrolls sideways inside itself only; `relative` keeps visually hidden text clipped to the region. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1). */}
      <section aria-label={`${pipeline.name} board`} tabIndex={0} className="relative min-w-0 overflow-x-auto overscroll-x-contain rounded-surface pb-3">
        <ol className="m-0 flex min-w-max list-none items-stretch gap-3 p-0">
          {columns.map((column) => {
            const title = columnTitle(column);
            const grouped = pipeline.stages.filter((s) => s.category === column.category && s.archivedAt === null);
            const probability = column.category === "OPEN" ? (stages.get(column.key)?.probability ?? 0) : column.category === "WON" ? 100 : 0;
            const target = dragging !== null && dropAt?.key === column.key;
            return (
              <li
                key={column.key}
                aria-labelledby={`board-column-${column.key}`}
                className={cn(
                  "flex w-66 shrink-0 flex-col rounded-surface bg-surface-subtle transition-shadow duration-(--motion-fast) ease-standard motion-reduce:transition-none",
                  target && "shadow-[inset_0_0_0_1px_var(--action)]",
                )}
              >
                <header className="grid gap-2 px-3 pt-3 pb-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 id={`board-column-${column.key}`} className="m-0 min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
                      {title}
                    </h2>
                    <span className="flex shrink-0 items-baseline gap-2 text-xs text-ink-subtle">
                      {column.category !== "OPEN" && title !== categoryLabel[column.category] && (
                        <span className={cn("font-medium", categoryText[column.category])}>{categoryLabel[column.category]}</span>
                      )}
                      <span className="tabular-nums">
                        <span className="sr-only">Win probability </span>
                        {probability} %
                      </span>
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 text-base font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
                      <span className="sr-only">Total </span>
                      {formatMoney(column.total, currency)}
                    </span>
                    <span className="shrink-0 text-xs text-ink-subtle tabular-nums">
                      {column.count} {column.count === 1 ? "deal" : "deals"}
                    </span>
                  </div>
                  <div aria-hidden="true" className="h-[3px] overflow-hidden rounded-full bg-border-subtle">
                    <div className={cn("h-full rounded-full", meterTone[column.category])} style={{ width: `${probability}%` }} />
                  </div>
                  {column.category !== "OPEN" && grouped.length > 1 && (
                    <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">Stages: {grouped.map((s) => s.name).join(", ")}</p>
                  )}
                </header>
                <ol
                  aria-label={`${title} deals`}
                  className="m-0 grid min-h-80 flex-1 list-none content-start gap-2 px-2 pb-2"
                  onDragOver={(event) => onDragOver(event, column)}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropAt(null);
                  }}
                  onDrop={(event) => onDrop(event, column)}
                >
                  {column.deals.length === 0 && !target && (
                    <li className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-3 py-6 text-center text-xs text-ink-subtle">
                      {emptyText[column.category]}
                      {column.category === "OPEN" && canCreate && (
                        <Button size="sm" onClick={() => onCreate(column.key)}>
                          <Plus aria-hidden="true" />
                          New deal
                        </Button>
                      )}
                    </li>
                  )}
                  {column.deals.map((deal, index) => (
                    <DropSlot key={deal.id} show={target && dropAt?.index === index && dragging?.dealId !== deal.id}>
                      <Card
                        workspaceId={workspaceId}
                        deal={deal}
                        column={column}
                        currency={currency}
                        myMembershipId={myMembershipId}
                        canMove={canMove}
                        openColumns={columns.filter((c) => c.category === "OPEN" && c.key !== column.key)}
                        columnTitle={columnTitle}
                        dragging={dragging?.dealId === deal.id}
                        keepFocus={focusId === deal.id}
                        onFocusLeave={() => setFocusId(null)}
                        onDragStart={() => setDragging({ dealId: deal.id, fromKey: column.key })}
                        onDragEnd={() => {
                          setDragging(null);
                          setDropAt(null);
                        }}
                        onKey={(event) => onKey(event, column, deal)}
                        onMoveTo={(key) => {
                          const to = columns.find((c) => c.key === key);
                          perform({ deal, fromKey: column.key, toKey: key, index: to?.deals.length ?? 0 }, "menu");
                        }}
                        onClose={(category) => closeIn(deal, category)}
                        onReopen={() => setDialog({ mode: "reopen", deal })}
                      />
                    </DropSlot>
                  ))}
                  {target && dropAt.index >= column.deals.filter((d) => d.id !== dragging?.dealId).length && column.category === "OPEN" && (
                    <li aria-hidden="true" className="h-0.5 rounded-full bg-action" />
                  )}
                  {target && column.category !== "OPEN" && (
                    <li aria-hidden="true" className="rounded-control border border-dashed border-action px-3 py-4 text-center text-xs text-action">
                      Drop to close as {categoryLabel[column.category].toLowerCase()}
                    </li>
                  )}
                  {column.nextCursor && (
                    <li>
                      <Button
                        size="sm"
                        className="w-full"
                        pending={more.isPending && more.variables?.key === column.key}
                        pendingLabel="Loading…"
                        onClick={() => more.mutate(column)}
                      >
                        {`Show more (${column.count - column.deals.length})`}
                      </Button>
                    </li>
                  )}
                </ol>
              </li>
            );
          })}
        </ol>
      </section>
      {dialog && (
        <StageDialog
          workspaceId={workspaceId}
          deal={{ ...dialog.deal, archivedAt: null, stage: { id: dialog.deal.stage.id, name: dialog.deal.stage.name } }}
          pipeline={pipeline}
          stagesFailed={null}
          currency={currency}
          mode={dialog.mode}
          initialStageId={dialog.stageId}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null);
            setAnnouncement(message);
            onToast(message);
          }}
        />
      )}
    </>
  );
}

/** A card's place, with the drop marker drawn above it while a card is dragged over that place. */
function DropSlot({ show, children }: { show: boolean; children: React.ReactNode }) {
  return (
    <>
      {show && <li aria-hidden="true" className="h-0.5 rounded-full bg-action" />}
      {children}
    </>
  );
}

function Card({
  workspaceId,
  deal,
  column,
  currency,
  myMembershipId,
  canMove,
  openColumns,
  columnTitle,
  dragging,
  keepFocus,
  onFocusLeave,
  onDragStart,
  onDragEnd,
  onKey,
  onMoveTo,
  onClose,
  onReopen,
}: {
  workspaceId: string;
  deal: BoardDeal;
  column: BoardColumn;
  currency: string;
  myMembershipId: string;
  canMove: boolean;
  openColumns: BoardColumn[];
  columnTitle: (column: Pick<BoardColumn, "key" | "category">) => string;
  dragging: boolean;
  /** After a keyboard move the card remounts in its new place; its grip takes the focus back until focus moves on. */
  keepFocus: boolean;
  onFocusLeave: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onKey: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onMoveTo: (key: string) => void;
  onClose: (category: "WON" | "LOST") => void;
  onReopen: () => void;
}) {
  const open = column.category === "OPEN";
  const ownerText = deal.ownerName ? `${deal.ownerName}${deal.ownerMembershipId === myMembershipId ? " (you)" : ""}` : "Unassigned";
  return (
    <li data-card={deal.id}>
      <article
        aria-labelledby={`card-${deal.id}`}
        draggable={canMove && open}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", deal.id);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        className={cn(
          "grid gap-2 rounded-control border border-border-subtle bg-surface p-3 transition-[border-color,opacity] duration-(--motion-fast) ease-standard hover:border-border motion-reduce:transition-none",
          canMove && open && "cursor-grab active:cursor-grabbing",
          dragging && "opacity-50",
        )}
      >
        <div className="flex items-start gap-1">
          {canMove && open && (
            <button
              type="button"
              data-card-handle={deal.id}
              ref={
                keepFocus
                  ? (element) => {
                      if (element && document.activeElement !== element) element.focus();
                    }
                  : undefined
              }
              onBlur={(event) => event.relatedTarget && onFocusLeave()}
              aria-label={`Reorder ${deal.title}`}
              aria-describedby="board-keyboard-help"
              onKeyDown={onKey}
              className="-ml-1 grid size-6 shrink-0 cursor-grab place-items-center rounded-sm border-0 bg-transparent p-0 text-ink-subtle hover:text-ink focus-visible:text-ink"
            >
              <GripVertical className="size-4" aria-hidden="true" />
            </button>
          )}
          <Link
            id={`card-${deal.id}`}
            href={`/w/${workspaceId}/deals/${deal.id}`}
            draggable={false}
            className="record-link min-w-0 flex-1 text-sm"
          >
            {deal.title}
          </Link>
          {canMove && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="-mr-1 size-6 shrink-0" aria-label={`Actions for ${deal.title}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {open ? (
                  <>
                    {openColumns.map((c) => (
                      <DropdownMenuItem key={c.key} onSelect={() => onMoveTo(c.key)}>
                        Move to {columnTitle(c)}
                      </DropdownMenuItem>
                    ))}
                    {openColumns.length > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => onClose("WON")}>Close as won…</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onClose("LOST")}>Close as lost…</DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem onSelect={onReopen}>Reopen…</DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <p className="m-0 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-sm font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">
            {formatMoney(!open && deal.closingAmount !== null ? deal.closingAmount : deal.amount, currency)}
          </span>
          {open && deal.expectedCloseDate && (
            <span className="inline-flex items-center gap-1 text-meta text-ink-subtle tabular-nums">
              <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Expected close </span>
              {formatDay(deal.expectedCloseDate)}
            </span>
          )}
          {!open && deal.closedAt && (
            <span className="text-meta text-ink-subtle tabular-nums">Closed {dayFormat.format(new Date(deal.closedAt))}</span>
          )}
        </p>
        <p className="m-0 text-meta text-ink-muted">{deal.ownerName ? <Person name={ownerText} /> : "Unassigned"}</p>
        {!open && (deal.stage.archived || deal.stage.name !== categoryLabel[column.category]) && (
          <p className="m-0 flex flex-wrap items-center gap-1 text-meta text-ink-subtle">
            <span className="[overflow-wrap:anywhere]">{deal.stage.name}</span>
            {deal.stage.archived && <Badge tone="warning">Archived</Badge>}
          </p>
        )}
      </article>
    </li>
  );
}

/** Shaped like the board: columns with a header and an empty body. */
function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden" aria-busy="true">
      <LoadingStatus label="Loading the board" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} aria-hidden="true" className="grid w-66 shrink-0 content-start gap-3 rounded-surface bg-surface-subtle p-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <div className="h-40" />
        </div>
      ))}
    </div>
  );
}
