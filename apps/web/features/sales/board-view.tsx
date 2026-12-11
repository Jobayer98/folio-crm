"use client";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  TraversalOrder,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CalendarDays, Ellipsis, GripVertical, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Person } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { ApiFailure, failureReference, failureScope } from "../tenancy/public";
import type { BoardColumn, BoardDeal, Pipeline, StageCategory } from "./api";
import { categoryLabel, dealFailure, formatMoney } from "./labels";
import { type BoardMove, useBoard, useBoardMore, useBoardMove } from "./queries";
import { StageDialog, type StageMode } from "./stage-dialog";
import { BoardColumnsSkeleton } from "./board-skeleton";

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
const stillSavingMessage = "Still saving the last move. Try again in a moment.";
/**
 * A card held near the left or right edge scrolls the board towards the columns out of sight: the outer 15% on each
 * side, faster the nearer the edge. The board is tried before the page, so a corner still scrolls sideways.
 */
const autoScroll = { threshold: { x: 0.15, y: 0.15 }, acceleration: 8, order: TraversalOrder.ReversedTreeOrder };
/** The board announces moves itself, with the new position; the library's announcements would repeat them. */
const silent = { onDragStart: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined };

type Dialog = { mode: StageMode; deal: BoardDeal; stageId?: string | undefined };

/**
 * The working board: one column per active Open stage and one Won and one Lost column (deals closed in the last 30
 * days, BR-SAL-028), each with the count and total of the visible deals. Cards move by drag and drop or by keyboard:
 * the grip button takes the arrow keys (up and down within the stage, left and right to the next Open stage), and the
 * card's menu offers "Move to" every Open stage. While dragging, the board scrolls by itself; releasing outside it or
 * pressing Escape leaves the card where it was. Moves between Open stages are optimistic and roll back on a refusal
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
  const sensors = useSensors(
    // A few pixels of travel before a drag starts, so a click on the card's link or menu stays a click.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A short press before a touch drag starts, so a swipe still scrolls the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
  );
  const region = useRef<HTMLElement>(null);
  /** The pointer's height in the viewport, which decides where in a column a card lands. */
  const pointerY = useRef(0);
  const underPointer = useCallback<CollisionDetection>((args) => {
    const point = args.pointerCoordinates;
    const view = region.current?.getBoundingClientRect();
    if (!point || !view) return [];
    pointerY.current = point.y;
    // Columns scrolled out of sight still have a position on the page; a drop beside the board must not reach them.
    if (point.x < view.left || point.x > view.right) return [];
    return pointerWithin(args);
  }, []);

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
  if (!board.data) {
    const open = pipeline.stages.filter((s) => s.category === "OPEN" && s.archivedAt === null).map((s) => s.name);
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the board" />
        <BoardColumnsSkeleton titles={[...open, categoryLabel.WON, categoryLabel.LOST]} />
      </div>
    );
  }
  const columns = board.data.columns;

  /** Someone dragging or using the menu needs to see why nothing moved; keyboard users hear it. */
  const refuseWhileSaving = (via: "keyboard" | "pointer" | "menu") => {
    setAnnouncement(stillSavingMessage);
    if (via !== "keyboard") setProblem({ message: stillSavingMessage });
  };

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
    // One move at a time: the next one needs the version the server returns.
    if (moveCard.isPending) {
      refuseWhileSaving(via);
      return;
    }
    setProblem(null);
    // The card remounts in its new place; focusing it also scrolls an out-of-sight column into view.
    if (via !== "pointer") setFocusId(move.deal.id);
    const where = `${columnTitle(to)}, position ${index + 1} of ${rest.length + 1}`;
    moveCard.mutate(
      { ...move, index, neighbours },
      {
        onSuccess: () => {
          setProblem((shown) => (shown?.message === stillSavingMessage ? null : shown));
          setAnnouncement(`${move.deal.title} moved to ${where}.`);
        },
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

  const closeIn = (deal: BoardDeal, category: "WON" | "LOST") => {
    // Closing the card that is still saving would send its old version.
    if (moveCard.isPending && moveCard.variables.deal.id === deal.id) {
      refuseWhileSaving("menu");
      return;
    }
    setDialog({ mode: "close", deal, stageId: firstActive(category) });
  };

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
    perform({ deal, fromKey: column.key, toKey: target.key, index: target.index }, "keyboard");
  };

  /** The column under the pointer and, in an Open one, the place among its other cards. */
  const placeOf = ({ active, over }: DragMoveEvent) => {
    const column = columns.find((c) => c.key === over?.id);
    if (!column) return null;
    if (column.category !== "OPEN") return { key: column.key, index: 0 };
    const cards = [...document.querySelectorAll<HTMLElement>(`[data-column="${column.key}"] [data-card]`)].filter((el) => el.dataset.card !== active.id);
    const above = cards.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.top + box.height / 2 < pointerY.current;
    });
    return { key: column.key, index: above.length };
  };
  const onDragStart = ({ active }: DragStartEvent) => setDragging({ dealId: String(active.id), fromKey: String(active.data.current?.fromKey) });
  const onDragMove = (event: DragMoveEvent) => {
    const place = placeOf(event);
    if (place?.key !== dropAt?.key || place?.index !== dropAt?.index) setDropAt(place);
  };
  const endDrag = () => {
    setDragging(null);
    setDropAt(null);
  };
  const onDragEnd = (event: DragEndEvent) => {
    const drag = dragging;
    const place = placeOf(event);
    endDrag();
    const column = columns.find((c) => c.key === place?.key);
    const deal = drag && columns.find((c) => c.key === drag.fromKey)?.deals.find((d) => d.id === drag.dealId);
    // Released outside every column: the card stays where it was.
    if (!drag || !place || !column) return;
    if (!deal) {
      // The board refreshed during the drag and the card is no longer where it was picked up.
      setProblem({ message: conflictMessage });
      setAnnouncement(conflictMessage);
      return;
    }
    if (column.category === "OPEN") perform({ deal, fromKey: drag.fromKey, toKey: column.key, index: place.index }, "pointer");
    else closeIn(deal, column.category);
  };
  const dragged = dragging ? columns.find((c) => c.key === dragging.fromKey)?.deals.find((d) => d.id === dragging.dealId) : undefined;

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
      <DndContext
        id="deal-board"
        sensors={sensors}
        collisionDetection={underPointer}
        autoScroll={autoScroll}
        accessibility={{ announcements: silent }}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragOver={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={endDrag}
      >
      {/* Scrolls sideways inside itself only; `relative` keeps visually hidden text clipped to the region. */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1). */}
      <section ref={region} aria-label={`${pipeline.name} board`} tabIndex={0} className="relative min-w-0 overflow-x-auto overscroll-x-contain rounded-surface pb-3">
        <ol className="m-0 flex min-w-max list-none items-stretch gap-3 p-0">
          {columns.map((column) => {
            const title = columnTitle(column);
            const grouped = pipeline.stages.filter((s) => s.category === column.category && s.archivedAt === null);
            const probability = column.category === "OPEN" ? (stages.get(column.key)?.probability ?? 0) : column.category === "WON" ? 100 : 0;
            const target = dragging !== null && dropAt?.key === column.key;
            return (
              <Column
                key={column.key}
                columnKey={column.key}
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
                <ol aria-label={`${title} deals`} className="m-0 grid min-h-80 flex-1 list-none content-start gap-2 px-2 pb-2">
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
              </Column>
            );
          })}
        </ol>
      </section>
        {/* A copy of the card follows the pointer; the original stays, dimmed, until it is dropped. */}
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div className="grid cursor-grabbing gap-2 rounded-control border border-action bg-surface p-3 shadow-drag">
              <span className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{dragged.title}</span>
              <span className="text-sm font-semibold text-ink tabular-nums">{formatMoney(dragged.amount, currency)}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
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

/** A column. All of it takes a dropped card, header included. */
function Column({ columnKey, ...props }: { columnKey: string } & ComponentProps<"li">) {
  const { setNodeRef } = useDroppable({ id: columnKey });
  return <li ref={setNodeRef} data-column={columnKey} {...props} />;
}

/** A card's place, with the drop marker drawn above it while a card is dragged over that place. */
function DropSlot({ show, children }: { show: boolean; children: ReactNode }) {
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
  onKey: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onMoveTo: (key: string) => void;
  onClose: (category: "WON" | "LOST") => void;
  onReopen: () => void;
}) {
  const open = column.category === "OPEN";
  const draggable = useDraggable({ id: deal.id, data: { fromKey: column.key }, disabled: !(canMove && open) });
  const ownerText = deal.ownerName ? `${deal.ownerName}${deal.ownerMembershipId === myMembershipId ? " (you)" : ""}` : "Unassigned";
  return (
    <li data-card={deal.id}>
      <article
        ref={draggable.setNodeRef}
        // Only the pointer listeners: the grip button below is the keyboard way to move a card.
        {...draggable.listeners}
        aria-labelledby={`card-${deal.id}`}
        className={cn(
          "grid gap-2 rounded-control border border-border-subtle bg-surface p-3 transition-[border-color,opacity] duration-(--motion-fast) ease-standard hover:border-border motion-reduce:transition-none",
          canMove && open && "cursor-grab touch-manipulation select-none active:cursor-grabbing",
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
