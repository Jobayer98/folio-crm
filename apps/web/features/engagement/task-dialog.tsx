"use client";
import { earliestDate } from "@folio/contracts/customers";
import { dueAtMessage, maxReminders, remindAtMessage, remindAtProblem, taskFieldRules, taskPriorities, type TaskPriority } from "@folio/contracts/engagement";
import { Plus, X } from "lucide-react";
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
import { PartlySaved, saveTaskEdit, tasksApi, type ActivityTarget, type CreateTaskBody, type Task, type TaskEdit } from "./api";
import { useTaskCommand } from "./queries";
import { RecordPicker } from "./record-picker";
import { fromZonedInput, toZonedInput, zoneAbbreviation } from "./time";

export const priorityLabel: Record<TaskPriority, string> = { LOW: "Low", NORMAL: "Normal", HIGH: "High" };

const failures: Record<string, string> = {
  VERSION_CONFLICT: "Someone changed this task while you were editing. The latest version is shown.",
  INVALID_TRANSITION: "This task changed since you loaded it. The latest version is shown.",
  NOT_FOUND: "This record or task is no longer available to you.",
  LIMIT_REACHED: "This task already has 5 scheduled reminders. The latest version is shown.",
  TASK_NOT_PENDING: "This task is no longer open, so reminders can't be added. The latest version is shown.",
  FORBIDDEN: "You don't have permission to do this.",
};

/** A task failure in words; conflicts are warnings, because the latest data is shown. */
export function taskFailure(error: unknown): { message: string; requestId?: string | undefined; stale: boolean } | null {
  if (!error) return null;
  if (error instanceof PartlySaved) {
    const rest = taskFailure(error.failure);
    return { message: `${error.message} ${rest?.message ?? ""}`.trim(), requestId: rest?.requestId, stale: rest?.stale ?? false };
  }
  if (error instanceof ApiFailure) {
    return { message: failures[error.code] ?? error.message, requestId: error.requestId, stale: error.status === 409 };
  }
  return { message: failureMessage(error), stale: false };
}

type Fields = { title: string; description: string; due: string; priority: TaskPriority; assignee: string };
type FieldErrors = Partial<Record<keyof Fields | "record" | "reminders", string>>;
/** One reminder row: a Scheduled reminder of the task (`id` and its `saved` time), or a new one. */
interface ReminderRow {
  key: string;
  value: string;
  id?: string;
  saved?: string;
  error?: string | undefined;
}
let rowSerial = 0;

/** Field errors the server returned, under the form's field names. */
function serverErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiFailure)) return {};
  if (error.code === "ASSIGNEE_NOT_ALLOWED") return { assignee: error.details.assigneeMembershipId ?? error.message };
  if (error.code !== "INVALID_INPUT") return {};
  const { title, description, dueAt, priority, assigneeMembershipId, target, reminders, remindAt } = error.details;
  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(dueAt ? { due: dueAt } : {}),
    ...(priority ? { priority } : {}),
    ...(assigneeMembershipId ? { assignee: assigneeMembershipId } : {}),
    ...(target ? { record: target } : {}),
    ...(reminders || remindAt ? { reminders: reminders ?? remindAt ?? "" } : {}),
  };
}

/** A due time an hour from now, on the hour, as a starting point. */
function nextHour(zone: string) {
  const start = new Date(Date.now() + 60 * 60 * 1000);
  start.setUTCMinutes(0, 0, 0);
  return toZonedInput(start, zone);
}

/**
 * A new reminder's starting time: the latest free full hour before the task is due (an hour before, then two…), or the
 * next full hour when none is left.
 */
function suggestedReminder(due: string, taken: readonly string[], zone: string) {
  const dueAt = fromZonedInput(due, zone);
  for (let hours = 1; dueAt && hours <= maxReminders; hours += 1) {
    const before = new Date(Date.parse(dueAt) - hours * 60 * 60 * 1000);
    const value = toZonedInput(before, zone);
    if (!remindAtProblem(before, new Date()) && !taken.includes(value)) return value;
  }
  return nextHour(zone);
}

/**
 * The task dialog (REQ-ENG-004, REQ-ENG-005): title, due date and time in the workspace zone, priority, assignee and
 * description. A new task is on `target`, or, from My Tasks, on a record chosen here. The assignee list holds only the
 * members the caller may assign (BR-ENG-013): themselves for a Rep, their teams for a Manager, everyone active for Owner
 * and Admin. The server also checks that the assignee can see the record and answers in the field. Editing sends only
 * what changed; a conflict keeps the dialog open with the latest version. An open task carries up to five reminders
 * (BR-ENG-017), saved with the rest; choosing another assignee cancels the ones already scheduled.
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
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const titleRef = useRef<HTMLInputElement>(null);
  const addReminderRef = useRef<HTMLButtonElement>(null);
  const create = useTaskCommand(workspaceId, (body: CreateTaskBody) => tasksApi.create(workspaceId, body));
  const update = useTaskCommand(workspaceId, ({ current, edit }: { current: Task; edit: TaskEdit }) =>
    saveTaskEdit(workspaceId, current, edit),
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
            assignee: task.assigneeMembershipId ?? "",
          }
        : { title: "", description: "", due: nextHour(zone), priority: "NORMAL", assignee: me?.membershipId ?? "" },
    );
    setReminders(
      (task?.reminders ?? [])
        .filter((reminder) => reminder.status === "SCHEDULED")
        .map((reminder) => {
          const value = toZonedInput(new Date(reminder.remindAt), zone);
          return { key: reminder.id, id: reminder.id, value, saved: value };
        }),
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
  const reassigned = Boolean(task && fields.assignee !== (task.assigneeMembershipId ?? ""));
  // An onboarding task may wait without an assignee (BR-ENG-021), and can be edited while it does.
  const mayWait = Boolean(task && task.assigneeMembershipId === null);
  // Reassigning cancels what was scheduled, so only reminders added here still count.
  const rows = reassigned ? reminders.filter((row) => !row.id) : reminders;
  // Reminders go to the assignee, so a task without one takes none.
  const takesReminders = (!task || task.status === "PENDING") && !(mayWait && !fields.assignee);
  const fixedTarget = task ? undefined : target;
  const chooseRecord = !task && !target;
  // The current assignee stays listed when editing, even if the caller could not choose them now.
  const options = [...owners.options];
  if (task?.assigneeMembershipId && !options.some((option) => option.value === task.assigneeMembershipId)) {
    options.unshift({ value: task.assigneeMembershipId, label: task.assigneeName ?? "Unknown member" });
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
    if (!fields.assignee && !mayWait) found.assignee = "Choose an assignee.";
    if (chooseRecord && !record) found.record = "Choose the record this task is about.";
    setErrors(found);
    // A saved reminder left as it is needs no check: it may be due within the minute.
    const times = (takesReminders ? rows : []).map((row) => {
      const changed = row.value !== row.saved;
      const remindAt = changed ? fromZonedInput(row.value, zone) : null;
      const error = !changed ? undefined : remindAt ? (remindAtProblem(new Date(remindAt), new Date()) ?? undefined) : remindAtMessage;
      return { row, changed, remindAt, error };
    });
    setReminders((current) => current.map((row) => ({ ...row, error: times.find((time) => time.row.key === row.key)?.error })));
    const wrong = times.find((time) => time.error);
    if (Object.values(found).some(Boolean) || !dueAt || wrong) {
      if (found.title) titleRef.current?.focus();
      else if (wrong && !Object.values(found).some(Boolean)) document.getElementById(`task-reminder-${wrong.row.key}`)?.focus();
      return;
    }
    const added = times.flatMap((time) => (!time.row.id && time.remindAt ? [time.remindAt] : []));
    const descriptionText = fields.description.replace(/\r\n?/g, "\n").trim();
    if (task) {
      const changes = {
        ...(fields.title.trim() !== task.title ? { title: fields.title.trim() } : {}),
        ...(descriptionText !== (task.description ?? "") ? { description: descriptionText || null } : {}),
        ...(Date.parse(dueAt) !== Date.parse(task.dueAt) ? { dueAt } : {}),
        ...(fields.priority !== task.priority ? { priority: fields.priority } : {}),
        ...(reassigned ? { assigneeMembershipId: fields.assignee } : {}),
      };
      const edit: TaskEdit = {
        fields: changes,
        cancel:
          reassigned || !takesReminders
            ? []
            : task.reminders.filter((saved) => saved.status === "SCHEDULED" && !rows.some((row) => row.id === saved.id)).map((saved) => saved.id),
        move: times.flatMap((time) => (time.row.id && time.remindAt ? [{ id: time.row.id, remindAt: time.remindAt }] : [])),
        add: added,
      };
      if (Object.keys(changes).length + edit.cancel.length + edit.move.length + added.length === 0) {
        onClose();
        return;
      }
      update.mutate({ current: task, edit }, { onSuccess: () => onSaved("Task saved."), onError: (error) => setErrors(serverErrors(error)) });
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
        ...(added.length > 0 ? { reminders: added } : {}),
      },
      { onSuccess: () => onSaved("Task added."), onError: (error) => setErrors(serverErrors(error)) },
    );
  };

  const onName = task?.targetName ?? (fixedTarget ? targetName : undefined);
  const remindersTouched = rows.some((row) => row.value !== row.saved) || reminders.filter((row) => row.id).length !== (task?.reminders ?? []).filter((saved) => saved.status === "SCHEDULED").length;
  const dirty = remindersTouched || (task
    ? fields.title !== task.title || fields.description !== (task.description ?? "") || fields.priority !== task.priority
    : fields.title.trim() !== "" || fields.description.trim() !== "");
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
              required={!mayWait}
              emptyLabel={mayWait ? "Unassigned" : undefined}
              value={fields.assignee}
              onValueChange={(value) => set("assignee", value)}
              options={options}
              disabled={!owners.ready || options.length <= 1}
              hint={me?.role === "REP" ? "You can assign tasks to yourself only." : "Only members you can assign are listed. They must be able to see the record."}
              error={errors.assignee}
            />
            <DescriptionField id="task-description" value={fields.description} error={errors.description} onChange={(value) => set("description", value)} />
            {takesReminders && (
              <fieldset aria-describedby="task-reminders-hint" className="m-0 grid min-w-0 gap-2 border-0 p-0">
                <legend className="mb-1 p-0 text-meta font-medium text-ink">Reminders</legend>
                <span id="task-reminders-hint" className="text-meta text-ink-subtle">
                  {reassigned && reminders.length > rows.length
                    ? "Changing the assignee cancels the reminders already scheduled. Add reminders for the new assignee here."
                    : `Up to ${maxReminders}. Sent by email to the assignee at these times (${zoneAbbreviation(zone)}).`}
                </span>
                {rows.map((row, place) => (
                  <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <DateField
                      id={`task-reminder-${row.key}`}
                      label={`Reminder ${place + 1}`}
                      hideLabel
                      withTime
                      min={toZonedInput(new Date(), zone).slice(0, 10)}
                      value={row.value}
                      error={row.error}
                      onValueChange={(value) => {
                        setReminders((current) => current.map((item) => (item.key === row.key ? { ...item, value, error: undefined } : item)));
                        setErrors((current) => ({ ...current, reminders: undefined }));
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove reminder ${place + 1}`}
                      onClick={() => {
                        setReminders((current) => current.filter((item) => item.key !== row.key));
                        setErrors((current) => ({ ...current, reminders: undefined }));
                        addReminderRef.current?.focus();
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                {errors.reminders && (
                  <span role="alert" className="text-meta text-danger">
                    {errors.reminders}
                  </span>
                )}
                <div>
                  <Button
                    ref={addReminderRef}
                    variant="ghost"
                    size="sm"
                    // Stays focusable at the limit, so removing a reminder can hand focus to it.
                    aria-disabled={rows.length >= maxReminders}
                    className={rows.length >= maxReminders ? "cursor-not-allowed opacity-60" : undefined}
                    onClick={() => {
                      if (rows.length >= maxReminders) return;
                      rowSerial += 1;
                      setReminders((current) => [...current, { key: `new-${rowSerial}`, value: suggestedReminder(fields.due, rows.map((row) => row.value), zone) }]);
                    }}
                  >
                    <Plus aria-hidden="true" />
                    Add reminder
                  </Button>
                </div>
              </fieldset>
            )}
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
