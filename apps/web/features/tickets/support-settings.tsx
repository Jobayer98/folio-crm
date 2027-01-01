"use client";
import { holidayLimit } from "@folio/contracts/tickets";
import { Trash2, TriangleAlert } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { DateField } from "../../components/shared/date-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { ButtonSkeleton, ControlSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { useKeepFocus } from "../../lib/focus";
import { formatDay, zoneAbbreviation, zonedDay } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useModule, useWorkspaceId } from "../tenancy/public";
import { type SaveBusinessHoursBody, type SaveSlaPolicyBody, type SupportSettings as Settings, ticketsApi } from "./api";
import { ticketPriority } from "./labels";
import { useSaveSupportSettings, useSupportSettings } from "./queries";
import { dayFieldId, hoursBody, type HoursDraft, hoursDraft, type Problems, type TargetDraft, targetFieldId, targetFields, targetsBody, targetsDraft, toggleDay, weekdays, withHoliday } from "./support-draft";

export const supportSettingsHeader = { title: "Support", description: "How fast tickets should be answered and solved, and when your team works." };
const copy = {
  targets: { title: "Response targets", text: "Business time allowed for each priority. Leave a field empty for no target." },
  hours: { title: "Business hours", text: "Targets count only during these hours." },
};
const fieldName = { firstResponse: "First reply within", resolution: "Solve within" } as const;

/** Settings → Support: the response targets and the hours they count in. Owners and Admins. */
export function SupportSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const open = useModule(workspaceId, "support");
  const allowed = Boolean(membership.data?.permissions.includes("sla.manage"));
  const settings = useSupportSettings(workspaceId, open && allowed);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  if (membership.data && !allowed) return <HiddenPage />;
  const failed = [membership, settings].find((query) => failureScope(query) === "load");
  return (
    <div className="grid max-w-content min-w-0 gap-8">
      <PageHeader level={2} {...supportSettingsHeader} />
      {failureScope(settings) === "refresh" && <RefreshFailure requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />}
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : settings.data ? (
        <>
          <TargetsForm workspaceId={workspaceId} settings={settings.data} onSaved={setToast} />
          <HoursForm workspaceId={workspaceId} settings={settings.data} onSaved={setToast} />
        </>
      ) : (
        <div aria-busy="true">
          <LoadingStatus label="Loading support settings" />
          <SupportSettingsSkeleton />
        </div>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** A draft over what is stored. `from` is the version it started from: a later one means someone else saved meanwhile. */
function useDraft<D>(version: number, stored: D) {
  const [editing, setEditing] = useState<{ from: number; draft: D } | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const draft = editing?.draft ?? stored;
  const dirty = editing !== null && JSON.stringify(editing.draft) !== JSON.stringify(stored);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return {
    draft,
    dirty,
    problems,
    version: editing?.from ?? version,
    overtaken: dirty && editing.from !== version,
    change: (next: D) => {
      setEditing((previous) => ({ from: previous?.from ?? version, draft: next }));
      setProblems({});
    },
    reset: () => {
      setEditing(null);
      setProblems({});
    },
    /** Marks what is wrong and goes to the first of it. */
    refuse: (found: Problems) => {
      setProblems(found);
      const [first] = Object.keys(found);
      if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
    },
  };
}

function FormShell({
  id,
  title,
  text,
  state,
  pending,
  error,
  onSubmit,
  onReset,
  children,
}: {
  id: string;
  title: string;
  text: string;
  state: { dirty: boolean; overtaken: boolean };
  pending: boolean;
  error: unknown;
  onSubmit: () => void;
  onReset: () => void;
  children: ReactNode;
}) {
  useKeepFocus(pending);
  const overtaken = state.overtaken && !pending;
  const conflict = error instanceof ApiFailure && error.code === "VERSION_CONFLICT";
  return (
    <form
      noValidate
      aria-labelledby={id}
      className="grid min-w-0 gap-4"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (state.dirty && !overtaken && !pending) onSubmit();
      }}
    >
      <div className="grid gap-0.5">
        <h3 id={id} className="m-0 text-base font-semibold text-ink">
          {title}
        </h3>
        <p className="m-0 text-sm text-ink-muted">{text}</p>
      </div>
      {overtaken ? (
        <div role="alert" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            Someone else saved these settings while you were editing. Load them to go on; your unsaved changes will be lost.
            <Button size="sm" onClick={onReset}>
              Load the latest settings
            </Button>
          </div>
        </div>
      ) : (
        Boolean(error) && !conflict && <ErrorState message={failureMessage(error)} requestId={failureReference(error)} />
      )}
      <fieldset disabled={pending} className="m-0 grid min-w-0 gap-4 border-0 p-0">
        <legend className="sr-only">{title}</legend>
        {children}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-5">
        <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…" disabled={!state.dirty || overtaken}>
          Save changes
        </Button>
        {state.dirty && !pending && !overtaken && <Button onClick={onReset}>Discard</Button>}
      </div>
    </form>
  );
}

const Problem = ({ id, text }: { id: string; text: string | undefined }) =>
  text && (
    <span role="alert" id={`${id}-error`} className="text-meta text-danger">
      {text}
    </span>
  );

function TargetsForm({ workspaceId, settings, onSaved }: { workspaceId: string; settings: Settings; onSaved: (message: string) => void }) {
  const state = useDraft<TargetDraft[]>(settings.policy.version, targetsDraft(settings));
  const save = useSaveSupportSettings(workspaceId, (body: SaveSlaPolicyBody) => ticketsApi.saveTargets(workspaceId, body));
  const change = (next: TargetDraft[]) => {
    state.change(next);
    save.reset();
  };
  const reset = () => {
    state.reset();
    save.reset();
  };
  const submit = () => {
    const result = targetsBody(state.draft, state.version);
    if ("problems" in result) return state.refuse(result.problems);
    save.mutate(result.body, {
      onSuccess: () => {
        state.reset();
        onSaved("Targets saved. They count for tickets from now on.");
      },
    });
  };
  const waiting = settings.businessHours.version === 0 && settings.policy.targets.some((target) => target.firstResponseMinutes !== null || target.resolutionMinutes !== null);
  return (
    <FormShell id="support-targets" {...copy.targets} state={state} pending={save.isPending} error={save.error} onSubmit={submit} onReset={reset}>
      {waiting && (
        <p role="status" className="m-0 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm text-ink">
          Targets don't count yet. Set your business hours below to start them.
        </p>
      )}
      <ul className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
        {state.draft.map((row) => (
          <li key={row.priority} className="grid gap-x-4 gap-y-3 border-t border-border-subtle px-4 py-3 first:border-t-0 md:grid-cols-[6rem_1fr_1fr] md:items-start">
            <span className="md:pt-7">
              <Badge tone={ticketPriority[row.priority].tone}>{ticketPriority[row.priority].label}</Badge>
            </span>
            {targetFields.map((field) => {
              const id = targetFieldId(row.priority, field);
              return (
                <div key={field} className="grid min-w-0 content-start gap-1.5">
                  <label htmlFor={id} className="text-meta font-medium text-ink">
                    <span className="sr-only">{ticketPriority[row.priority].label}: </span>
                    {fieldName[field]}
                  </label>
                  <Input
                    id={id}
                    autoComplete="off"
                    maxLength={30}
                    placeholder="No target"
                    value={row[field]}
                    aria-invalid={Boolean(state.problems[id])}
                    aria-describedby={state.problems[id] ? `${id}-error` : "support-targets-hint"}
                    onChange={(event) => change(state.draft.map((one) => (one.priority === row.priority ? { ...one, [field]: event.target.value } : one)))}
                  />
                  <Problem id={id} text={state.problems[id]} />
                </div>
              );
            })}
          </li>
        ))}
      </ul>
      <p id="support-targets-hint" className="m-0 text-sm text-ink-muted">
        Write hours and minutes, such as 4 h or 1 h 30 min. The assignee and the team's managers are told at 80% of a target and when it is missed. Tickets you already have keep their target until their priority changes.
      </p>
    </FormShell>
  );
}

function HoursForm({ workspaceId, settings, onSaved }: { workspaceId: string; settings: Settings; onSaved: (message: string) => void }) {
  const state = useDraft<HoursDraft>(settings.businessHours.version, hoursDraft(settings));
  const save = useSaveSupportSettings(workspaceId, (body: SaveBusinessHoursBody) => ticketsApi.saveBusinessHours(workspaceId, body));
  const [typed, setTyped] = useState("");
  const [holidayProblem, setHolidayProblem] = useState<string>();
  const { draft, problems } = state;
  const change = (next: HoursDraft) => {
    state.change(next);
    save.reset();
  };
  const reset = () => {
    state.reset();
    save.reset();
    setTyped("");
    setHolidayProblem(undefined);
  };
  const focusHoliday = () => document.getElementById("support-holiday")?.focus();
  const add = () => {
    const result = withHoliday(draft.holidays, typed, holidayLimit);
    if ("problem" in result) setHolidayProblem(result.problem);
    else {
      change({ ...draft, holidays: result.holidays });
      setTyped("");
      setHolidayProblem(undefined);
    }
    focusHoliday();
  };
  const submit = () => {
    if (typed.trim()) {
      setHolidayProblem("Add this day to the list, or clear the field.");
      return focusHoliday();
    }
    const result = hoursBody(draft, state.version);
    if ("problems" in result) return state.refuse(result.problems);
    save.mutate(result.body, {
      onSuccess: () => {
        state.reset();
        onSaved("Business hours saved. Open tickets follow in a moment.");
      },
    });
  };
  const none = problems[dayFieldId(1, "open")];
  const short = zoneAbbreviation(settings.timezone);
  const zone = short === settings.timezone ? short : `${settings.timezone} (${short})`;
  return (
    <FormShell
      id="support-hours"
      {...copy.hours}
      text={`${copy.hours.text} Times are in your workspace's time zone, ${zone}.`}
      state={state}
      pending={save.isPending}
      error={save.error}
      onSubmit={submit}
      onReset={reset}
    >
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className="label-required mb-2 p-0 text-meta font-medium text-ink">Open days and hours, at least one day</legend>
        {none && (
          <p role="alert" id={`${dayFieldId(1, "open")}-error`} className="m-0 text-sm text-danger">
            {none}
          </p>
        )}
        <ul className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
          {draft.days.map((day) => {
            const name = weekdays[day.weekday - 1];
            const openId = dayFieldId(day.weekday, "open");
            return (
              <li key={day.weekday} className="grid min-h-14 grid-cols-1 items-start gap-x-4 gap-y-2 border-t border-border-subtle px-4 py-2 first:border-t-0 md:grid-cols-[9rem_1fr]">
                <span className="flex min-h-10 items-center gap-2 text-sm">
                  <Checkbox
                    id={openId}
                    checked={day.open}
                    aria-describedby={none ? `${dayFieldId(1, "open")}-error` : undefined}
                    onCheckedChange={(next) => change({ ...draft, days: toggleDay(draft.days, day.weekday, next === true) })}
                  />
                  <label htmlFor={openId}>{name}</label>
                </span>
                {day.open ? (
                  <span className="flex flex-wrap items-start gap-2">
                    {(["from", "to"] as const).map((field) => {
                      const id = dayFieldId(day.weekday, field);
                      return (
                        <span key={field} className="flex items-start gap-2">
                          {field === "to" && (
                            <span aria-hidden="true" className="pt-2.5 text-sm text-ink-muted">
                              to
                            </span>
                          )}
                          <span className="grid w-32 gap-1.5">
                            <Input
                              id={id}
                              required
                              autoComplete="off"
                              maxLength={8}
                              placeholder="h:mm AM"
                              aria-label={`${name} ${field === "from" ? "opens at" : "closes at"}`}
                              value={day[field]}
                              aria-invalid={Boolean(problems[id])}
                              aria-describedby={problems[id] ? `${id}-error` : undefined}
                              onChange={(event) => change({ ...draft, days: draft.days.map((one) => (one.weekday === day.weekday ? { ...one, [field]: event.target.value } : one)) })}
                            />
                            <Problem id={id} text={problems[id]} />
                          </span>
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  <span className="flex min-h-10 items-center text-sm text-ink-muted max-md:hidden">Closed</span>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>

      <section aria-labelledby="support-holidays" className="grid min-w-0 gap-3">
        <div className="grid gap-0.5">
          <h4 id="support-holidays" className="m-0 text-sm font-semibold text-ink">
            Closed days
          </h4>
          <p className="m-0 text-sm text-ink-muted">Holidays and other days you don't work. Targets skip them.</p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <DateField
            id="support-holiday"
            label="Date"
            className="w-full md:w-56"
            min={zonedDay(new Date(), settings.timezone)}
            value={typed}
            onValueChange={(next) => {
              setTyped(next);
              setHolidayProblem(undefined);
            }}
            // Enter adds the day instead of saving the form.
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              add();
            }}
            error={holidayProblem}
          />
          <Button className="md:mt-6.5" onClick={add}>Add day</Button>
        </div>
        {draft.holidays.length === 0 ? (
          <p className="m-0 text-sm text-ink-muted">No closed days yet.</p>
        ) : (
          <ul aria-label="Closed days" className="m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 text-sm">
            {draft.holidays.map((day) => {
              const name = formatDay(`${day}T12:00:00Z`, "UTC");
              return (
                <li key={day} className="flex min-h-11 items-center justify-between gap-3 border-t border-border-subtle px-4 py-1 first:border-t-0">
                  <time dateTime={day}>{name}</time>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${name}`}
                    onClick={() => {
                      change({ ...draft, holidays: draft.holidays.filter((one) => one !== day) });
                      focusHoliday();
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </FormShell>
  );
}

export function SupportSettingsSkeleton() {
  const section = (title: string, text: string, rows: readonly string[]) => (
    <div className="grid gap-4">
      <div className="grid gap-0.5">
        <p className="m-0 text-base font-semibold text-ink">{title}</p>
        <p className="m-0 text-sm text-ink-muted">{text}</p>
      </div>
      <div className="grid overflow-hidden rounded-surface border border-border-subtle bg-surface">
        {rows.map((row) => (
          <div key={row} className="grid min-h-14 items-center gap-x-4 gap-y-3 border-t border-border-subtle px-4 py-2 first:border-t-0 md:grid-cols-[6rem_1fr_1fr]">
            <TextSkeleton className="w-16" />
            <ControlSkeleton />
            <ControlSkeleton />
          </div>
        ))}
      </div>
      <div className="border-t border-border-subtle pt-5">
        <ButtonSkeleton primary className="w-32" />
      </div>
    </div>
  );
  return (
    <div aria-hidden="true" className="grid gap-8">
      {section(copy.targets.title, copy.targets.text, ["URGENT", "HIGH", "NORMAL", "LOW"])}
      {section(copy.hours.title, copy.hours.text, weekdays)}
    </div>
  );
}
