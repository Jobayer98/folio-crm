"use client";
import { Ellipsis, ListChecks, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton, times, widthAt } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Avatar } from "../../components/ui/avatar";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { tasksApi, type ActivityTarget, type Task, type TaskTransition } from "./api";
import { useTaskCommand, useTasks } from "./queries";
import { TaskDialog, taskFailure } from "./task-dialog";
import { PriorityBadge, TaskCheck, TaskWhen, useNow } from "./task-parts";

/** The worker picks up new events every second. */
const WORKER_DELAY_MS = 2_500;
const finishedAt = (task: Task) => Date.parse(task.completedAt ?? task.cancelledAt ?? task.updatedAt);

/**
 * A record's Tasks panel (BR-ENG-023, BR-ENG-024): open tasks first, soonest due first, each with its complete checkbox,
 * due time with an Overdue badge, priority and assignee; finished tasks after them, struck through, most recent first.
 * Every task on the record is shown to whoever can see the record (BR-ENG-014) and they may act on it; a task without an
 * assignee only to Owner and Admin (BR-ENG-021). When `wonAt` changes while the page is open, the list is read once
 * more a moment later, because the worker adds the deal's onboarding task after the close (BR-ENG-020).
 */
export function TasksPanel({ target, targetName, wonAt = null }: { target: ActivityTarget; targetName: string; wonAt?: string | null }) {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const list = useTasks(workspaceId, { target });
  const { refetch } = list;
  const seenWonAt = useRef(wonAt);
  useEffect(() => {
    if (wonAt === seenWonAt.current) return;
    seenWonAt.current = wonAt;
    if (!wonAt) return;
    const timer = setTimeout(() => void refetch(), WORKER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wonAt, refetch]);
  const now = useNow();
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [dialog, setDialog] = useState<{ taskId: string | null } | null>(null);
  const move = useTaskCommand(workspaceId, ({ task, kind }: { task: Task; kind: TaskTransition }) => tasksApi.transition(workspaceId, task, kind));
  const heading = (
    <h2 id="tasks-heading" className="m-0 text-base font-semibold">
      Tasks
    </h2>
  );
  if (!membership.data || !settings.data) return <TasksPanelSkeleton />;
  const zone = settings.data.timezone;
  const canCreate = membership.data.permissions.includes("tasks.create");
  const canUpdate = membership.data.permissions.includes("tasks.update");
  const failure = failureScope(list);
  const all = list.data?.pages.flatMap((page) => page.data) ?? [];
  const open = all.filter((task) => task.status === "PENDING");
  const finished = all.filter((task) => task.status !== "PENDING").sort((a, b) => finishedAt(b) - finishedAt(a));
  const editing = dialog?.taskId ? (all.find((task) => task.id === dialog.taskId) ?? null) : null;
  const problem = taskFailure(move.error);
  const run = (task: Task, kind: TaskTransition, done: string) => move.mutate({ task, kind }, { onSuccess: () => setToast(done) });

  return (
    <section aria-labelledby="tasks-heading" className="grid min-w-0 gap-3 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {heading}
        {canCreate && (
          <Button variant="ghost" size="sm" onClick={() => setDialog({ taskId: null })}>
            <Plus aria-hidden="true" />
            Add task
          </Button>
        )}
      </div>
      {failure === "refresh" && <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />}
      {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
      {failure === "load" ? (
        <ErrorState message={taskFailure(list.error)?.message ?? ""} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading tasks" />
          <TaskRowsSkeleton />
        </div>
      ) : all.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-control bg-surface-subtle px-4 py-6 text-center">
          <ListChecks className="size-5 text-ink-subtle" aria-hidden="true" />
          <p className="m-0 text-sm font-semibold text-ink">No open tasks</p>
          <p className="m-0 text-sm text-ink-muted">Add a task to remember the next step.</p>
          {canCreate && (
            <Button size="sm" onClick={() => setDialog({ taskId: null })}>
              <Plus aria-hidden="true" />
              Add task
            </Button>
          )}
        </div>
      ) : (
        <>
          {open.length === 0 && <p className="m-0 text-sm text-ink-muted">No open tasks.</p>}
          <ul aria-label="Tasks on this record" className="m-0 grid list-none p-0">
            {[...open, ...finished].map((task) => (
              <li
                key={task.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 border-t border-border-subtle py-3 first:border-t-0 first:pt-0 last:pb-0"
              >
                <TaskCheck
                  task={task}
                  disabled={!canUpdate || move.isPending}
                  onComplete={() => run(task, "complete", "Task completed.")}
                  onReopen={() => run(task, "reopen", "Task reopened.")}
                />
                <div className="grid min-w-0 gap-1">
                  {canUpdate ? (
                    <button
                      type="button"
                      onClick={() => setDialog({ taskId: task.id })}
                      className={cn(
                        "cursor-pointer justify-self-start border-0 bg-transparent p-0 text-left font-sans text-sm font-medium text-ink hover:underline [overflow-wrap:anywhere]",
                        task.status !== "PENDING" && "text-ink-subtle line-through",
                      )}
                    >
                      {task.title}
                    </button>
                  ) : (
                    <span className={cn("text-sm font-medium [overflow-wrap:anywhere]", task.status !== "PENDING" && "text-ink-subtle line-through")}>{task.title}</span>
                  )}
                  <span className="flex flex-wrap items-center gap-2 text-meta text-ink-subtle">
                    <TaskWhen task={task} zone={zone} now={now} />
                    {task.status === "PENDING" && <PriorityBadge priority={task.priority} />}
                  </span>
                </div>
                <span className="flex items-center gap-1">
                  {task.assigneeName ? (
                    <span title={task.assigneeName}>
                      <Avatar name={task.assigneeName} size="xs" />
                      <span className="sr-only">Assigned to {task.assigneeName}</span>
                    </span>
                  ) : (
                    <Badge>Unassigned</Badge>
                  )}
                  {canUpdate && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="-my-1 size-8" aria-label={`Actions for ${task.title}`}>
                          <Ellipsis aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setDialog({ taskId: task.id })}>Edit…</DropdownMenuItem>
                        {task.status === "PENDING" ? (
                          <DropdownMenuItem onSelect={() => run(task, "cancel", "Task cancelled.")}>Cancel task</DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onSelect={() => run(task, "reopen", "Task reopened.")}>Reopen</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div>
              <Button size="sm" pending={list.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
      <TaskDialog
        workspaceId={workspaceId}
        zone={zone}
        open={dialog !== null && (dialog.taskId === null || editing !== null)}
        target={target}
        targetName={targetName}
        task={editing}
        onClose={() => setDialog(null)}
        onSaved={(message) => {
          setDialog(null);
          setToast(message);
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}

/** Task rows as they load: the checkbox, a title and a due line. */
function TaskRowsSkeleton() {
  return (
    <div aria-hidden="true" className="grid">
      {times(3).map((row) => (
        <div key={row} className="flex items-start gap-3 border-t border-border-subtle py-3 first:border-t-0 first:pt-0">
          <Skeleton className="mt-0.5 size-4.5 rounded-inline" />
          <div className="grid min-w-0 flex-1 gap-1">
            <TextSkeleton className={widthAt(row + 1)} />
            <TextSkeleton line="h-4" className="w-32" />
          </div>
          <Skeleton className="size-6 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** The Tasks panel before its record or workspace settings are known. */
export function TasksPanelSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-3 rounded-surface border border-border-subtle bg-surface p-5">
      <p className="m-0 text-base font-semibold text-ink">Tasks</p>
      <TaskRowsSkeleton />
    </div>
  );
}
