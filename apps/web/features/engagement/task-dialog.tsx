"use client";
import { earliestDate } from "@folio/contracts/customers";
import { dueAtMessage, taskFieldRules, taskPriorities, type TaskPriority } from "@folio/contracts/engagement";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { DateField } from "../../components/shared/date-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { useAssigneeOptions } from "./assignees";
import { ApiFailure, failureMessage } from "../tenancy/public";
import { DescriptionField } from "./activity-timeline";
import { tasksApi, type ActivityTarget, type CreateTaskBody, type Task, type UpdateTaskBody } from "./api";
import { useTaskCommand } from "./queries";
import { RecordPicker } from "./record-picker";
import { fromZonedInput, toZonedInput, zoneAbbreviation } from "./time";

export const priorityLabel: Record<TaskPriority, string> = { LOW: "Low", NORMAL: "Normal", HIGH: "High" };

const failures: Record<string, string> = {
  VERSION_CONFLICT: "Someone changed this task while you were editing. The latest version is shown.",
  INVALID_TRANSITION: "This task changed since you loaded it. The latest version is shown.",
  NOT_FOUND: "This record or task is no longer available to you.",
  FORBIDDEN: "You don't have permission to do this.",
};

/** A task failure in words; conflicts are warnings, because the latest data is shown. */
export function taskFailure(error: unknown): { message: string; requestId?: string | undefined; stale: boolean } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    return { message: failures[error.code] ?? error.message, requestId: error.requestId, stale: error.status === 409 };
  }
  return { message: failureMessage(error), stale: false };
}

type Fields = { title: string; description: string; due: string; priority: TaskPriority; assignee: string };
type FieldErrors = Partial<Record<keyof Fields | "record", string>>;

/** Field errors the server returned, under the form's field names. */
function serverErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiFailure)) return {};
  if (error.code === "ASSIGNEE_NOT_ALLOWED") return { assignee: error.details.assigneeMembershipId ?? error.message };
  if (error.code !== "INVALID_INPUT") return {};
  const { title, description, dueAt, priority, assigneeMembershipId, target } = error.details;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(dueAt ? { due: dueAt } : {}),
    ...(priority ? { priority } : {}),
    ...(assigneeMembershipId ? { assignee: assigneeMembershipId } : {}),
    ...(target ? { record: target } : {}),
  };
}

/** A due time an hour from now, on the hour, as a starting point. */
function nextHour(zone: string) {
  const start = new Date(Date.now() + 60 * 60 * 1000);
  start.setUTCMinutes(0, 0, 0);
  return toZonedInput(start, zone);
}

/**
 * The task dialog (REQ-ENG-004, REQ-ENG-005): title, due date and time in the workspace zone, priority, assignee and
 * description. A new task is on `target`, or, from My Tasks, on a record chosen here. The assignee list holds only the
 * members the caller may assign (BR-ENG-013): themselves for a Rep, their teams for a Manager, everyone active for Owner
 * and Admin. The server also checks that the assignee can see the record and answers in the field. Editing sends only
 * what changed; a conflict keeps the dialog open with the latest version.
 */
export function TaskDialog({
  workspaceId,
  zone,
  open,
  target,
  targetName,
  task,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  zone: string;
  open: boolean;
  /** The record a new task is about; without one (and without `task`), the dialog asks for it. */
  target?: ActivityTarget | undefined;
  targetName?: string | undefined;
  /** The task being edited; a new task when absent. */
  task?: Task | null | undefined;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const owners = useAssigneeOptions(workspaceId);
  const me = owners.me;
  const [fields, setFields] = useState<Fields>({ title: "", description: "", due: "", priority: "NORMAL", assignee: "" });
  const [record, setRecord] = useState<{ target: ActivityTarget; name: string } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const titleRef = useRef<HTMLInputElement>(null);
  const create = useTaskCommand(workspaceId, (body: CreateTaskBody) => tasksApi.create(workspaceId, body));
  const update = useTaskCommand(workspaceId, ({ current, changes }: { current: Task; changes: UpdateTaskBody }) =>
    tasksApi.update(workspaceId, current, changes),
  );
  const save = task ? update : create;
  const resetCreate = create.reset;
  const resetUpdate = update.reset;
  const shown = useRef<{ key: string; version: number } | null>(null);
  // The fields load when the dialog opens, and again when a newer version of the task arrives (after a conflict the
  // lists are refetched): the conflict message stays, so the member sees why the fields changed.
  useEffect(() => {
    if (!open) {
      shown.current = null;
      return;
    }
    const key = task?.id ?? "new";
    const fresh = shown.current?.key !== key;
    if (!fresh && shown.current?.version === (task?.version ?? 0)) return;
    if (!task && !me) return;
    shown.current = { key, version: task?.version ?? 0 };
    setFields(
      task
        ? {
            title: task.title,
            description: task.description ?? "",
            due: toZonedInput(new Date(task.dueAt), zone),
            priority: task.priority,
            assignee: task.assigneeMembershipId,
          }
        : { title: "", description: "", due: nextHour(zone), priority: "NORMAL", assignee: me?.membershipId ?? "" },
    );
    setErrors({});
    if (fresh) {
      setRecord(null);
      resetCreate();
      resetUpdate();
    }
  }, [open, task, me, zone, resetCreate, resetUpdate]);

  const set = <K extends keyof Fields>(field: K, value: Fields[K]) => {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const fixedTarget = task ? undefined : target;
  const chooseRecord = !task && !target;
  // The current assignee stays listed when editing, even if the caller could not choose them now.
  const options = [...owners.options];
  if (task && !options.some((option) => option.value === task.assigneeMembershipId)) {
    options.unshift({ value: task.assigneeMembershipId, label: task.assigneeName });
  }
  const fieldProblem = save.error && Object.keys(serverErrors(save.error)).length === 0 ? taskFailure(save.error) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: FieldErrors = {};
    const title = taskFieldRules.title.safeParse(fields.title);
    if (!title.success) found.title = title.error.issues[0]?.message ?? "Enter a title.";
    const description = taskFieldRules.description.safeParse(fields.description);
    if (!description.success) found.description = description.error.issues[0]?.message ?? "Use up to 5,000 characters.";
    const dueAt = fromZonedInput(fields.due, zone);
    if (!dueAt) found.due = dueAtMessage;
    if (!fields.assignee) found.assignee = "Choose an assignee.";
    if (chooseRecord && !record) found.record = "Choose the record this task is about.";
    setErrors(found);
    if (Object.values(found).some(Boolean) || !dueAt) {
      if (found.title) titleRef.current?.focus();
      return;
    }
    const descriptionText = fields.description.replace(/\r\n?/g, "\n").trim();
    if (task) {
      const changes = {
        ...(fields.title.trim() !== task.title ? { title: fields.title.trim() } : {}),
        ...(descriptionText !== (task.description ?? "") ? { description: descriptionText || null } : {}),
        ...(Date.parse(dueAt) !== Date.parse(task.dueAt) ? { dueAt } : {}),
        ...(fields.priority !== task.priority ? { priority: fields.priority } : {}),
        ...(fields.assignee !== task.assigneeMembershipId ? { assigneeMembershipId: fields.assignee } : {}),
      };
      if (Object.keys(changes).length === 0) {
        onClose();
        return;
      }
      update.mutate({ current: task, changes }, { onSuccess: () => onSaved("Task saved."), onError: (error) => setErrors(serverErrors(error)) });
      return;
    }
    const on = fixedTarget ?? record?.target;
    if (!on) return;
    create.mutate(
      {
        title: fields.title.trim(),
        ...(descriptionText ? { description: descriptionText } : {}),
        dueAt,
        priority: fields.priority,
        assigneeMembershipId: fields.assignee,
        target: on,
      },
      { onSuccess: () => onSaved("Task added."), onError: (error) => setErrors(serverErrors(error)) },
    );
  };

  const onName = task?.targetName ?? (fixedTarget ? targetName : undefined);
  const dirty = task
    ? fields.title !== task.title || fields.description !== (task.description ?? "") || fields.priority !== task.priority
    : fields.title.trim() !== "" || fields.description.trim() !== "";
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent
        title={task ? "Edit task" : "New task"}
        description={onName ? `On ${onName}` : chooseRecord ? "On a record you choose" : undefined}
        unsaved={dirty}
        className="w-[min(34rem,calc(100vw-2rem))]"
      >
        <form noValidate className="grid gap-5" onSubmit={submit}>
          {fieldProblem && <ErrorState tone={fieldProblem.stale ? "warning" : "danger"} message={fieldProblem.message} requestId={fieldProblem.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            {chooseRecord && (
              <RecordPicker
                workspaceId={workspaceId}
                value={record}
                onChange={(next) => {
                  setRecord(next);
                  setErrors((current) => ({ ...current, record: undefined, assignee: undefined }));
                }}
                error={errors.record}
              />
            )}
            <FormField
              ref={titleRef}
              id="task-title"
              label="Title"
              required
              autoComplete="off"
              placeholder="For example Send the pilot contract"
              value={fields.title}
              error={errors.title}
              onChange={(event) => set("title", event.target.value)}
            />
            <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_10rem]">
              <DateField
                id="task-due"
                label="Due"
                required
                withTime
                min={earliestDate}
                value={fields.due}
                error={errors.due}
                hint={`${zoneAbbreviation(zone)}, the workspace time zone.`}
                onValueChange={(value) => set("due", value)}
              />
              <SelectField
                id="task-priority"
                label="Priority"
                value={fields.priority}
                onValueChange={(value) => set("priority", value as TaskPriority)}
                options={taskPriorities.map((value) => ({ value, label: priorityLabel[value] }))}
                error={errors.priority}
              />
            </div>
            <SelectField
              id="task-assignee"
              label="Assignee"
              required
              value={fields.assignee}
              onValueChange={(value) => set("assignee", value)}
              options={options}
              disabled={!owners.ready || options.length <= 1}
              hint={me?.role === "REP" ? "You can assign tasks to yourself only." : "Only members you can assign are listed. They must be able to see the record."}
              error={errors.assignee}
            />
            <DescriptionField id="task-description" value={fields.description} error={errors.description} onChange={(value) => set("description", value)} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              {task ? "Save task" : "Add task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
