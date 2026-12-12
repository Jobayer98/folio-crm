"use client";
import { CircleCheck, Info } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureReference, failureScope } from "../tenancy/public";
import { tasksApi, type Task } from "./api";
import { useAssigneeOptions } from "./assignees";
import { TaskListSkeleton } from "./my-tasks-skeleton";
import { useTaskCommand, type useTasks } from "./queries";
import { taskFailure } from "./task-dialog";
import { PriorityBadge, TaskTarget, TaskWhen } from "./task-parts";

/**
 * Onboarding tasks without an assignee (BR-ENG-021), for Owner and Admin: a won deal whose owner is gone leaves its
 * task here until someone assigns it. An assigned task leaves the list and appears in that member's My Tasks.
 */
export function UnassignedTasks({
  workspaceId,
  zone,
  now,
  list,
  onAssigned,
}: {
  workspaceId: string;
  zone: string;
  now: Date;
  list: ReturnType<typeof useTasks>;
  onAssigned: (message: string) => void;
}) {
  const [assigning, setAssigning] = useState<Task | null>(null);
  const tasks = list.data?.pages.flatMap((page) => page.data) ?? [];
  const failure = failureScope(list);
  return (
    <div className="grid min-w-0 gap-4">
      <p role="note" className="m-0 flex items-start gap-2 rounded-control bg-info-tint px-4 py-3 text-sm text-ink [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-info">
        <Info aria-hidden="true" />
        Folio creates an onboarding task when a deal is first won. If the deal has no owner, or the owner is no longer active, the task waits here for an Owner or Admin to assign it.
      </p>
      {failure === "refresh" && <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />}
      {failure === "load" ? (
        <div className="rounded-surface border border-border-subtle bg-surface p-5">
          <ErrorState message={taskFailure(list.error)?.message ?? ""} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
        </div>
      ) : !list.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading unassigned tasks" />
          <TaskListSkeleton rows={2} />
        </div>
      ) : tasks.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-success-tint text-success" aria-hidden="true">
            <CircleCheck className="size-5" />
          </span>
          <h2 className="m-0 text-base font-semibold">Every task has an assignee</h2>
          <p className="m-0 max-w-sm text-sm text-ink-muted">Onboarding tasks that nobody owns show here.</p>
        </div>
      ) : (
        <>
          <ul aria-label="Unassigned tasks" className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
            {tasks.map((task) => (
              <li
                key={task.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-t border-border-subtle px-4 py-3 first:border-t-0 md:grid-cols-[minmax(0,1fr)_auto_auto]"
              >
                <div className="grid min-w-0 gap-1">
                  <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{task.title}</span>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-subtle">
                    <span className="flex flex-wrap items-center gap-2 md:hidden">
                      <TaskWhen task={task} zone={zone} now={now} />
                    </span>
                    <TaskTarget workspaceId={workspaceId} task={task} />
                    <PriorityBadge priority={task.priority} />
                  </span>
                </div>
                <span className="hidden items-center gap-2 text-meta text-ink-subtle md:flex">
                  <TaskWhen task={task} zone={zone} now={now} />
                </span>
                <Button size="sm" aria-label={`Assign: ${task.title}`} onClick={() => setAssigning(task)}>
                  Assign
                </Button>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div>
              <Button pending={list.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void list.fetchNextPage()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
      <AssignDialog
        workspaceId={workspaceId}
        // The newest version of the task, so a retry after a conflict uses it; the opened one once it left the list.
        task={assigning && (tasks.find((task) => task.id === assigning.id) ?? assigning)}
        onClose={() => setAssigning(null)}
        onAssigned={(name) => {
          setAssigning(null);
          onAssigned(`Task assigned to ${name}.`);
        }}
      />
    </div>
  );
}

function AssignDialog({
  workspaceId,
  task,
  onClose,
  onAssigned,
}: {
  workspaceId: string;
  task: Task | null;
  onClose: () => void;
  onAssigned: (name: string) => void;
}) {
  const { options, ready } = useAssigneeOptions(workspaceId);
  const [choice, setChoice] = useState("");
  const [missing, setMissing] = useState(false);
  const assign = useTaskCommand(workspaceId, ({ current, to }: { current: Task; to: string }) =>
    tasksApi.update(workspaceId, current, { assigneeMembershipId: to }),
  );
  const { reset } = assign;
  const taskId = task?.id;
  // Each task starts with no choice and no earlier error.
  useEffect(() => {
    if (!taskId) return;
    setChoice("");
    setMissing(false);
    reset();
  }, [taskId, reset]);
  const refused = assign.error instanceof ApiFailure && assign.error.code === "ASSIGNEE_NOT_ALLOWED" ? (assign.error.details.assigneeMembershipId ?? assign.error.message) : undefined;
  const problem = assign.error && !refused ? taskFailure(assign.error) : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!task) return;
    setMissing(!choice);
    if (!choice) return document.getElementById("assign-task-assignee")?.focus();
    assign.mutate({ current: task, to: choice }, { onSuccess: (saved) => onAssigned(saved.assigneeName ?? "the member") });
  };
  return (
    <Dialog open={task !== null} onOpenChange={(next) => !next && !assign.isPending && onClose()}>
      {task && (
        <DialogContent title="Assign task" description={task.title} className="w-[min(28rem,calc(100vw-2rem))]">
          <form noValidate className="grid gap-5" onSubmit={submit}>
            {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
            <SelectField
              id="assign-task-assignee"
              label="Assignee"
              required
              value={choice}
              onValueChange={(value) => {
                setChoice(value);
                setMissing(false);
                reset();
              }}
              options={options}
              disabled={!ready || assign.isPending}
              hint="They must be able to see the deal."
              error={missing ? "Choose an assignee." : refused}
            />
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={assign.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={assign.isPending} pendingLabel="Assigning…">
                Assign task
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
