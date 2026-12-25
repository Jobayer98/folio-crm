"use client";
import { Check, CircleCheck, Plus, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { OwnerName } from "../../components/shared/person";
import { ButtonSkeleton } from "../../components/shared/skeletons";
import { Tabs } from "../../components/shared/tabs";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { tasksApi, type Task, type TaskTransition } from "./api";
import { TaskListSkeleton } from "./my-tasks-skeleton";
import { useTaskCommand, useTasks } from "./queries";
import { TaskDialog, taskFailure } from "./task-dialog";
import { PriorityBadge, ReminderLine, TaskCheck, TaskTarget, TaskWhen, isOverdue, useNow } from "./task-parts";
import { UnassignedTasks } from "./unassigned-tasks";
import { dueGroup, formatDay, formatDueFull, zoneAbbreviation, type DueGroup } from "./time";

const groups: ReadonlyArray<{ id: DueGroup; label: string }> = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
];

/** True from 70rem (1120 px), where the selected task's details sit beside the list instead of opening over it. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 70rem)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/**
 * My Tasks (REQ-ENG-006): the member's open tasks grouped Overdue, Today and Upcoming on the workspace time zone's
 * calendar, soonest due first; a High-priority filter and, on request, the completed ones. Tasks are completed and
 * cancelled inline; selecting one shows its details beside the list (or over it on narrow screens), where it can be
 * edited. A task stays here even when its assignee can no longer open its record (AC-ENG-018). Owner and Admin also get
 * a tab with the onboarding tasks nobody has (BR-ENG-021).
 */
export function MyTasks() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const [highOnly, setHighOnly] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const priority = highOnly ? ("HIGH" as const) : undefined;
  const pending = useTasks(workspaceId, { assignee: "me", status: "PENDING", priority });
  const completed = useTasks(workspaceId, { assignee: "me", status: "COMPLETED", priority }, showCompleted);
  const assigns = membership.data?.role === "OWNER" || membership.data?.role === "ADMIN";
  const [tab, setTab] = useState<"mine" | "unassigned">("mine");
  const unassigned = useTasks(workspaceId, { unassigned: true, status: "PENDING" }, assigns);
  const now = useNow();
  const wide = useWide();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Narrow screens show the details over the list only when a task is chosen there, never on a resize.
  const [overlay, setOverlay] = useState(false);
  const [dialog, setDialog] = useState<{ taskId: string | null } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const move = useTaskCommand(workspaceId, ({ task, kind }: { task: Task; kind: TaskTransition }) => tasksApi.transition(workspaceId, task, kind));

  if (!membership.data || !settings.data) return <MyTasksSkeleton />;
  const zone = settings.data.timezone;
  const abbreviation = zoneAbbreviation(zone);
  const canCreate = membership.data.permissions.includes("tasks.create");
  const open = pending.data?.pages.flatMap((page) => page.data) ?? [];
  const done = showCompleted ? (completed.data?.pages.flatMap((page) => page.data) ?? []) : [];
  const all = [...open, ...done];
  const selected = all.find((task) => task.id === selectedId) ?? null;
  const editing = dialog?.taskId ? (all.find((task) => task.id === dialog.taskId) ?? null) : null;
  const failure = failureScope(pending);
  const problem = taskFailure(move.error);
  const grouped = new Map<DueGroup, Task[]>(groups.map((group) => [group.id, []]));
  for (const task of open) grouped.get(dueGroup(task.dueAt, now, zone))?.push(task);
  const run = (task: Task, kind: TaskTransition, message: string) => move.mutate({ task, kind }, { onSuccess: () => setToast(message) });
  const count = `${open.length}${pending.hasNextPage ? "+" : ""}`;
  const waiting = unassigned.data ? `${unassigned.data.pages.flatMap((page) => page.data).length}${unassigned.hasNextPage ? "+" : ""}` : undefined;
  // Someone who stops being an Owner or Admin while the page is open is back on their own tasks.
  const view = assigns ? tab : "mine";
  // On wide screens the details panel always shows a task: the chosen one, else the first in the list.
  const focus = selected ?? (wide ? (groups.flatMap((group) => grouped.get(group.id) ?? [])[0] ?? done[0] ?? null) : null);

  const detail = (task: Task, titled: boolean) => (
    <TaskDetail
      workspaceId={workspaceId}
      task={task}
      zone={zone}
      now={now}
      busy={move.isPending}
      titled={titled}
      onEdit={() => setDialog({ taskId: task.id })}
      onComplete={() => run(task, "complete", "Task completed.")}
      onReopen={() => run(task, "reopen", "Task reopened.")}
      onCancel={() => run(task, "cancel", "Task cancelled.")}
    />
  );

  const row = (task: Task, group: DueGroup | "completed") => (
    <TaskRow
      key={task.id}
      workspaceId={workspaceId}
      task={task}
      zone={zone}
      now={now}
      today={group === "today"}
      selected={task.id === focus?.id}
      busy={move.isPending}
      onSelect={() => {
        setSelectedId(task.id);
        setOverlay(!wide);
      }}
      onComplete={() => run(task, "complete", "Task completed.")}
      onReopen={() => run(task, "reopen", "Task reopened.")}
      onCancel={() => run(task, "cancel", "Task cancelled.")}
    />
  );

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="My tasks"
        description={pending.data ? `${count} open ${open.length === 1 && !pending.hasNextPage ? "task" : "tasks"} assigned to you. Times in ${abbreviation}.` : `Times in ${abbreviation}.`}
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => setDialog({ taskId: null })}>
              <Plus aria-hidden="true" />
              New task
            </Button>
          )
        }
      />
      {assigns && (
        <Tabs
          idPrefix="tasks"
          label="Whose tasks"
          tabs={[
            { id: "mine", label: "Mine", count: pending.data ? count : undefined },
            { id: "unassigned", label: "Unassigned", count: waiting },
          ]}
          value={view}
          onChange={setTab}
        />
      )}
      {view === "unassigned" ? (
        <div id="tasks-panel-unassigned" role="tabpanel" aria-labelledby="tasks-tab-unassigned">
          <UnassignedTasks workspaceId={workspaceId} zone={zone} now={now} list={unassigned} onAssigned={setToast} />
        </div>
      ) : (
        <div {...(assigns ? { id: "tasks-panel-mine", role: "tabpanel", "aria-labelledby": "tasks-tab-mine" } : {})} className="grid min-w-0 gap-6">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0">
              <legend className="sr-only">Filter by priority</legend>
              {([false, true] as const).map((high) => (
                <button
                  key={String(high)}
                  type="button"
                  aria-pressed={highOnly === high}
                  onClick={() => setHighOnly(high)}
                  className={cn(
                    "h-8 cursor-pointer rounded-control border border-border-subtle bg-surface px-3 font-sans text-meta font-medium text-ink-muted transition-colors duration-(--motion-fast) ease-standard hover:border-border hover:text-ink motion-reduce:transition-none max-md:h-10",
                    highOnly === high && "border-action bg-action-tint text-action-ink hover:border-action hover:text-action-ink",
                  )}
                >
                  {high ? "High" : "Any priority"}
                </button>
              ))}
            </fieldset>
            <label htmlFor="tasks-show-completed" className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
              <Checkbox id="tasks-show-completed" checked={showCompleted} onCheckedChange={(checked) => setShowCompleted(checked === true)} />
              Show completed
            </label>
          </div>
          {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
          <div className="grid min-w-0 items-start gap-6 min-[70rem]:grid-cols-[minmax(0,1fr)_24rem]">
            <div className="grid min-w-0 gap-6">
              {failure === "refresh" && <RefreshFailure requestId={failureReference(pending.error)} onRetry={() => void pending.refetch()} />}
              {failure === "load" ? (
                <div className="rounded-surface border border-border-subtle bg-surface p-5">
                  <ErrorState
                    message={taskFailure(pending.error)?.message ?? ""}
                    requestId={failureReference(pending.error)}
                    onRetry={() => void pending.refetch()}
                  />
                </div>
              ) : !pending.data ? (
                <div aria-busy="true">
                  <LoadingStatus label="Loading tasks" />
                  <TaskListSkeleton />
                </div>
              ) : open.length === 0 && done.length === 0 && !completed.isFetching ? (
                <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
                  <span className="grid size-10 place-items-center rounded-full bg-success-tint text-success" aria-hidden="true">
                    <CircleCheck className="size-5" />
                  </span>
                  <h2 className="m-0 text-base font-semibold">Nothing due. Nice.</h2>
                  <p className="m-0 max-w-sm text-sm text-ink-muted">
                    {highOnly ? "No open high-priority tasks are assigned to you." : "Tasks assigned to you show here, grouped into overdue, today and upcoming."}
                  </p>
                </div>
              ) : (
                <>
                  {groups.map((group) => {
                    const items = grouped.get(group.id) ?? [];
                    if (items.length === 0) return null;
                    return (
                      <TaskGroup key={group.id} id={group.id} label={group.label} count={items.length} danger={group.id === "overdue"}>
                        {items.map((task) => row(task, group.id))}
                      </TaskGroup>
                    );
                  })}
                  {pending.hasNextPage && (
                    <div>
                      <Button pending={pending.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void pending.fetchNextPage()}>
                        Show more
                      </Button>
                    </div>
                  )}
                  {showCompleted &&
                    (completed.isError ? (
                      <ErrorState message={taskFailure(completed.error)?.message ?? ""} requestId={failureReference(completed.error)} onRetry={() => void completed.refetch()} />
                    ) : !completed.data ? (
                      <div aria-busy="true">
                        <LoadingStatus label="Loading completed tasks" />
                        <TaskListSkeleton rows={2} />
                      </div>
                    ) : (
                      done.length > 0 && (
                        <TaskGroup id="completed" label="Completed" count={done.length}>
                          {done.map((task) => row(task, "completed"))}
                        </TaskGroup>
                      )
                    ))}
                </>
              )}
            </div>
            {wide && (
              <aside aria-label="Selected task" className="rounded-surface border border-border-subtle bg-surface min-[70rem]:sticky min-[70rem]:top-4">
                {focus ? detail(focus, true) : <p className="m-0 p-5 text-sm text-ink-muted">Select a task to see its details.</p>}
              </aside>
            )}
          </div>
        </div>
      )}
      {!wide && (
        <Dialog open={overlay && selected !== null && dialog === null} onOpenChange={(next) => !next && setOverlay(false)}>
          {selected && (
            <DialogContent title={selected.title} className="w-[min(32rem,calc(100vw-2rem))]">
              {detail(selected, false)}
            </DialogContent>
          )}
        </Dialog>
      )}
      <TaskDialog
        workspaceId={workspaceId}
        zone={zone}
        open={dialog !== null && (dialog.taskId === null || editing !== null)}
        task={editing}
        onClose={() => setDialog(null)}
        onSaved={(message) => {
          setDialog(null);
          setToast(message);
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function TaskGroup({ id, label, count, danger, children }: { id: string; label: string; count: number; danger?: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby={`task-group-${id}`} className="grid gap-2">
      <div className="flex items-baseline gap-2">
        <h2 id={`task-group-${id}`} className={cn("m-0 text-base font-semibold", danger && "text-danger")}>
          {label}
        </h2>
        <span className="text-sm text-ink-subtle tabular-nums">{count}</span>
      </div>
      <ul aria-labelledby={`task-group-${id}`} className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
        {children}
      </ul>
    </section>
  );
}

function TaskRow({
  workspaceId,
  task,
  zone,
  now,
  today,
  selected,
  busy,
  onSelect,
  onComplete,
  onReopen,
  onCancel,
}: {
  workspaceId: string;
  task: Task;
  zone: string;
  now: Date;
  today: boolean;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onComplete: () => void;
  onReopen: () => void;
  onCancel: () => void;
}) {
  const finished = task.status !== "PENDING";
  return (
    <li
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0 hover:bg-surface-subtle md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:items-center",
        selected && "bg-action-tint hover:bg-action-tint",
      )}
    >
      <TaskCheck task={task} disabled={busy} onComplete={onComplete} onReopen={onReopen} />
      <div className="grid min-w-0 gap-1">
        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={cn(
            "cursor-pointer justify-self-start border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink hover:underline [overflow-wrap:anywhere]",
            finished && "font-medium text-ink-subtle line-through",
          )}
        >
          {task.title}
        </button>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-subtle">
          <span className="flex flex-wrap items-center gap-2 md:hidden">
            <TaskWhen task={task} zone={zone} now={now} today={today} />
          </span>
          <TaskTarget workspaceId={workspaceId} task={task} />
        </span>
      </div>
      <span className="hidden items-center gap-2 text-meta text-ink-subtle md:flex">
        <TaskWhen task={task} zone={zone} now={now} today={today} />
      </span>
      <span className="flex items-center gap-2">
        {!finished && <PriorityBadge priority={task.priority} />}
        {!finished && (
          <Button variant="ghost" size="icon" className="size-8" disabled={busy} aria-label={`Cancel task: ${task.title}`} onClick={onCancel}>
            <X aria-hidden="true" />
          </Button>
        )}
      </span>
    </li>
  );
}

/** The selected task's facts and actions. */
function TaskDetail({
  workspaceId,
  task,
  zone,
  now,
  titled,
  busy,
  onEdit,
  onComplete,
  onReopen,
  onCancel,
}: {
  workspaceId: string;
  task: Task;
  zone: string;
  now: Date;
  /** False inside the narrow-screen dialog, whose own title names the task. */
  titled: boolean;
  busy: boolean;
  onEdit: () => void;
  onComplete: () => void;
  onReopen: () => void;
  onCancel: () => void;
}) {
  const late = isOverdue(task, now);
  const fact = (label: string, value: ReactNode) => (
    <div className="grid gap-1">
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="m-0 text-sm text-ink [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
  // Reminders a member removed, or that ended with the task, say nothing the status does not.
  const reminders = task.reminders.filter(
    (reminder) => reminder.status !== "CANCELLED" || reminder.cancelReason === "assignee_inactive" || reminder.cancelReason === "target_not_visible" || reminder.cancelReason === "workspace_suspended",
  );
  const kind = { lead: "lead", contact: "contact", company: "company", deal: "deal" }[task.target.type];
  return (
    <div className="grid">
      {/* As the mockup's panel: the title in a header row above a rule, then the facts. */}
      {titled && (
        <div className="border-b border-border-subtle px-5 py-4">
          <h2 className="m-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{task.title}</h2>
        </div>
      )}
      <div className={cn("grid gap-4", titled && "p-5")}>
        <dl className="m-0 grid gap-4">
          {fact(
            "On",
            task.targetName === null ? (
              <TaskTarget workspaceId={workspaceId} task={task} />
            ) : (
              <span>
                <TaskTarget workspaceId={workspaceId} task={task} plain />, {kind}
              </span>
            ),
          )}
          {fact(
            "Due",
            <span className={cn("tabular-nums", late && "text-danger")}>
              {formatDueFull(task.dueAt, zone)}
              {late && ", overdue"}
            </span>,
          )}
          {fact("Priority", task.priority === "NORMAL" ? "Normal" : <PriorityBadge priority={task.priority} />)}
          {fact("Assignee", <OwnerName name={task.assigneeName} />)}
          {task.status !== "PENDING" && fact("Status", <TaskWhen task={task} zone={zone} now={now} />)}
          {task.description && fact("Description", <span className="whitespace-pre-line">{task.description}</span>)}
          {reminders.length > 0 &&
            fact(
              "Reminders",
              <ul className="m-0 grid list-none gap-2.5 p-0">
                {reminders.map((reminder) => (
                  <ReminderLine key={reminder.id} reminder={reminder} zone={zone} />
                ))}
              </ul>,
            )}
          {fact("Created", `${formatDay(task.createdAt, zone)}${task.createdByName ? ` by ${task.createdByName}` : ""}`)}
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          {task.status === "PENDING" ? (
            <>
              <Button variant="primary" size="sm" disabled={busy} onClick={onComplete}>
                <Check aria-hidden="true" />
                Complete
              </Button>
              <Button size="sm" onClick={onEdit}>
                Edit
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
                Cancel task
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" disabled={busy} onClick={onReopen}>
                Reopen
              </Button>
              <Button variant="ghost" size="sm" onClick={onEdit}>
                Edit
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** My Tasks before the member and workspace are known; also the route's loading content. */
export function MyTasksSkeleton() {
  return (
    <div className="grid min-w-0 gap-6" aria-busy="true">
      <LoadingStatus label="Loading tasks" />
      <PageHeader
        title="My tasks"
        actions={
          <div aria-hidden="true">
            <ButtonSkeleton primary className="w-28" />
          </div>
        }
      />
      <div aria-hidden="true" className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-28 rounded-control" />
        <Skeleton className="h-8 w-16 rounded-control" />
      </div>
      <TaskListSkeleton />
    </div>
  );
}
