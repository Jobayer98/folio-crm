"use client";
import { DateField } from "../../components/shared/date-field";
import { RadioGroup, RadioGroupOption } from "../../components/ui/radio-group";
import { Textarea } from "../../components/ui/textarea";
import { earliestDate, tooEarlyMessage } from "@folio/contracts/customers";
import { activityFieldRules, activityFutureLimitMs, activityTypes, futureMessage, occurredAtMessage } from "@folio/contracts/engagement";
import { Ellipsis, Info, Mail, NotebookPen, Phone, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { activitiesApi, type Activity, type ActivityTarget, type ActivityType, type TimelineActivity, type TimelineEmail } from "./api";
import { useActivityCommand, useTimeline } from "./queries";
import { formatInZone, fromZonedInput, toZonedInput, zoneAbbreviation } from "./time";
import { ButtonSkeleton, FieldSkeleton, TextSkeleton, times, widthAt } from "../../components/shared/skeletons";
import { Skeleton } from "../../components/ui/skeleton";

const typeLabel: Record<ActivityType, string> = { CALL: "Call", EMAIL: "Email", MEETING: "Meeting", NOTE: "Note" };
const typeIcon: Record<ActivityType, LucideIcon> = { CALL: Phone, EMAIL: Mail, MEETING: Users, NOTE: NotebookPen };
/** Where a related record's activity was logged, for activities shown on another record's timeline. */
const relatedRecord: Record<ActivityTarget["type"], { badge: string; noun: string; path: string }> = {
  lead: { badge: "From lead", noun: "lead", path: "leads" },
  contact: { badge: "Contact", noun: "contact", path: "contacts" },
  company: { badge: "Company", noun: "company", path: "companies" },
  deal: { badge: "Deal", noun: "deal", path: "deals" },
};

const failures: Record<string, string> = {
  VERSION_CONFLICT: "Someone changed this activity while you were editing. The latest version is shown.",
  ACTIVITY_ARCHIVED: "This activity was archived, so it can't be changed.",
  ALREADY_ARCHIVED: "This activity was already archived.",
  NOT_FOUND: "This record or activity is no longer available to you.",
  FORBIDDEN: "You don't have permission to do this.",
};

/** An Engagement failure in words; conflicts are warnings, because the latest data is shown. */
function activityFailure(error: unknown): { message: string; requestId?: string | undefined; stale: boolean } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    return { message: failures[error.code] ?? error.message, requestId: error.requestId, stale: error.status === 409 };
  }
  return { message: failureMessage(error), stale: false };
}

type Fields = { subject: string; description: string; when: string };
type FieldErrors = Partial<Record<keyof Fields, string>>;

/** Client checks for quick response; the API repeats every one and owns the 5-minute limit against its own clock. */
function check(fields: Fields, zone: string, whenTouched: boolean): { errors: FieldErrors; occurredAt?: string } {
  const errors: FieldErrors = {};
  const subject = activityFieldRules.subject.safeParse(fields.subject);
  if (!subject.success) errors.subject = subject.error.issues[0]?.message ?? "Enter a subject.";
  const description = activityFieldRules.description.safeParse(fields.description);
  if (!description.success) errors.description = description.error.issues[0]?.message ?? "Use up to 5,000 characters.";
  if (!whenTouched) return { errors };
  const occurredAt = fromZonedInput(fields.when, zone);
  if (!occurredAt) errors.when = occurredAtMessage;
  else if (fields.when < earliestDate) errors.when = tooEarlyMessage;
  else if (Date.parse(occurredAt) > Date.now() + activityFutureLimitMs) errors.when = futureMessage;
  return occurredAt ? { errors, occurredAt } : { errors };
}

/** Field errors the server returned, under the form's field names. */
function serverErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiFailure) || error.code !== "INVALID_INPUT") return {};
  const { subject, description, occurredAt } = error.details;
  return { ...(subject ? { subject } : {}), ...(description ? { description } : {}), ...(occurredAt ? { when: occurredAt } : {}) };
}

/**
 * A record's activities with the "Log activity" quick form (REQ-ENG-001, REQ-ENG-002): newest first, each with its type,
 * subject, author and time in the workspace time zone, and a description that clamps to three lines. The author edits
 * their own activities; Owner and Admin archive. Every value is rendered as text. Activities of related records (a
 * contact's converted lead, a company's contacts and deals, a deal's lead) carry a badge and a link to that record.
 */
export function ActivityTimeline({ target }: { target: ActivityTarget }) {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const timeline = useTimeline(workspaceId, target);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  // By ID, so a dialog always acts on the latest loaded version of its activity.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const archive = useActivityCommand(workspaceId, (activity: Activity) => activitiesApi.archive(workspaceId, activity));

  const heading = (
    <h2 id="activity-heading" className="m-0 text-base font-semibold">
      Activity
    </h2>
  );
  if (!membership.data || !settings.data) {
    return (
      <section aria-labelledby="activity-heading" aria-busy="true" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
        <LoadingStatus label="Loading activity" />
        {heading}
        <QuickLogSkeleton />
        <ActivityItemsSkeleton />
      </section>
    );
  }
  const me = membership.data;
  const zone = settings.data.timezone;
  const can = (permission: string) => me.permissions.includes(permission);
  const failure = failureScope(timeline);
  const items = timeline.data?.pages.flatMap((page) => page.data) ?? [];
  // Both lists of a page are cut from one order, so together they are the timeline.
  const entries = [...items.map((activity) => ({ activity, at: activity.occurredAt })), ...(timeline.data?.pages.flatMap((page) => page.emails) ?? []).map((email) => ({ email, at: email.occurredAt }))].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  );
  const truncated = timeline.data?.pages.some((page) => page.relatedHistoryTruncated) ?? false;
  const editing = items.find((activity) => activity.id === editingId) ?? null;
  const archiving = items.find((activity) => activity.id === archivingId) ?? null;

  const renderActivity = (activity: TimelineActivity) => (
    <ActivityItem
      key={activity.id}
      workspaceId={workspaceId}
      root={target}
      activity={activity}
      zone={zone}
      mine={activity.authorMembershipId === me.membershipId}
      canEdit={can("activities.update") && activity.authorMembershipId === me.membershipId}
      canArchive={can("activities.archive")}
      onEdit={() => setEditingId(activity.id)}
      onArchive={() => setArchivingId(activity.id)}
    />
  );

  return (
    <section aria-labelledby="activity-heading" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      {heading}
      {can("activities.log") && <QuickLog workspaceId={workspaceId} target={target} zone={zone} onLogged={() => setToast("Activity logged.")} />}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(timeline.error)} onRetry={() => void timeline.refetch()} />}
      {failure === "load" ? (
        <ErrorState
          message={activityFailure(timeline.error)?.message ?? ""}
          requestId={failureReference(timeline.error)}
          onRetry={() => void timeline.refetch()}
        />
      ) : !timeline.data ? (
        <div className="grid gap-3" aria-busy="true">
          <LoadingStatus label="Loading activities" />
          <ActivityItemsSkeleton />
        </div>
      ) : (
        <>
          {/* BR-ENG-022: the server composed from at most 500 related records and says when there were more. */}
          {truncated && (
            <p role="note" className="m-0 flex items-start gap-2 rounded-control bg-info-tint px-4 py-3 text-sm text-ink [&>svg]:text-info">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>Some related history is not shown. This timeline includes activity from up to 500 related records.</span>
            </p>
          )}
          {entries.length === 0 ? (
            <p className="m-0 rounded-control bg-surface-subtle px-4 py-6 text-center text-sm text-ink-muted">
              No activity yet. Log the first call or note.
            </p>
          ) : (
            <ol aria-label="Activities, newest first" className="m-0 grid list-none gap-0 p-0">
              {entries.map((entry) =>
                "email" in entry ? <EmailItem key={entry.email.id} workspaceId={workspaceId} email={entry.email} zone={zone} /> : renderActivity(entry.activity),
              )}
            </ol>
          )}
        </>
      )}
      {timeline.hasNextPage && (
        <div>
          <Button pending={timeline.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void timeline.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
      <EditActivityDialog
        workspaceId={workspaceId}
        activity={editing}
        zone={zone}
        onClose={() => setEditingId(null)}
        onSaved={() => {
          setEditingId(null);
          setToast("Activity saved.");
        }}
      />
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => {
          if (open) return;
          setArchivingId(null);
          archive.reset();
        }}
        title="Archive this activity?"
        description="It will be hidden from the timeline. It is kept, not deleted."
        confirmLabel="Archive activity"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={activityFailure(archive.error)}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving, {
            onSuccess: () => {
              setArchivingId(null);
              setToast("Activity archived.");
            },
          })
        }
      />
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}

/** An email among the activities: who it is with, its subject and the way to its conversation. */
function EmailItem({ workspaceId, email, zone }: { workspaceId: string; email: TimelineEmail; zone: string }) {
  const who = email.correspondent?.name || email.correspondent?.address;
  return (
    <li className="relative flex min-w-0 gap-3 pb-5 last:pb-0 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:-translate-x-1/2 before:bg-border-subtle last:before:hidden">
      <span className="relative grid size-8 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface text-ink-muted" aria-hidden="true">
        <Mail className="size-4" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1 pt-1">
        <p className="m-0 min-w-0 text-sm [overflow-wrap:anywhere]">
          <span className="font-semibold text-ink">{email.direction === "INBOUND" ? "Email received" : "Email sent"}</span>
          <span className="text-ink-subtle" aria-hidden="true">{" · "}</span>
          <Link href={`/w/${workspaceId}/inbox?conversation=${email.conversationId}`} prefetch={false} className="record-link">
            {email.subject || "(no subject)"}
          </Link>
        </p>
        <p className="m-0 text-meta text-ink-subtle [overflow-wrap:anywhere]">
          {who && `${email.direction === "INBOUND" ? "From" : "To"} ${who} · `}
          <time dateTime={email.occurredAt}>{formatInZone(email.occurredAt, zone)}</time>
        </p>
        {email.preview && <p className="m-0 mt-0.5 line-clamp-2 text-sm text-ink-muted [overflow-wrap:anywhere]">{email.preview}</p>}
      </div>
    </li>
  );
}

function ActivityItem({
  workspaceId,
  root,
  activity,
  zone,
  mine,
  canEdit,
  canArchive,
  onEdit,
  onArchive,
}: {
  workspaceId: string;
  root: ActivityTarget;
  activity: TimelineActivity;
  zone: string;
  mine: boolean;
  canEdit: boolean;
  canArchive: boolean;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const Icon = typeIcon[activity.type];
  const description = activity.description;
  // Long text clamps to three lines; the toggle appears only when there is more to show.
  const long = description !== null && (description.split("\n").length > 3 || description.length > 240);
  const descriptionId = `activity-${activity.id}-description`;
  // Logged on another record than the one whose page this is: say which kind, and link to it.
  const related = activity.target.type !== root.type || activity.target.id !== root.id ? relatedRecord[activity.target.type] : null;
  return (
    <li className="relative flex min-w-0 gap-3 pb-5 last:pb-0 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:-translate-x-1/2 before:bg-border-subtle last:before:hidden">
      <span className="relative grid size-8 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface text-ink-muted" aria-hidden="true">
        <Icon className="size-4" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1 pt-1">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <p className="m-0 min-w-0 text-sm [overflow-wrap:anywhere]">
            <span className="font-semibold text-ink">{typeLabel[activity.type]}</span>
            <span className="text-ink-subtle" aria-hidden="true">{" · "}</span>
            <span className="text-ink">{activity.subject}</span>
          </p>
          {(canEdit || canArchive) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="-mt-1.5 size-8" aria-label={`Actions for ${activity.subject}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && <DropdownMenuItem onSelect={onEdit}>Edit…</DropdownMenuItem>}
                {canArchive && (
                  <DropdownMenuItem className="text-danger" onSelect={onArchive}>
                    Archive…
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <p className="m-0 text-meta text-ink-subtle [overflow-wrap:anywhere]">
          {activity.authorName}
          {activity.loggedByRule ? ` · by rule ${activity.loggedByRule}` : mine && " (you)"} · <time dateTime={activity.occurredAt}>{formatInZone(activity.occurredAt, zone)}</time>
        </p>
        {related && (
          <p className="m-0 flex flex-wrap items-center gap-2 text-xs">
            <Badge tone={activity.fromLead ? "accent" : "neutral"}>{activity.fromLead ? "From lead" : related.badge}</Badge>
            <Link href={`/w/${workspaceId}/${related.path}/${activity.target.id}`} className="font-medium">
              Open {related.noun}
              <span className="sr-only"> for {activity.subject}</span>
            </Link>
          </p>
        )}
        {description !== null && (
          <>
            <p id={descriptionId} className={cn("m-0 mt-0.5 text-sm whitespace-pre-line text-ink-muted [overflow-wrap:anywhere]", !expanded && "line-clamp-3")}>
              {description}
            </p>
            {long && (
              <div>
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={descriptionId}
                  onClick={() => setExpanded((open) => !open)}
                  className="cursor-pointer border-0 bg-transparent p-0 font-sans text-meta font-medium text-action hover:underline"
                >
                  {expanded ? "Show less" : "Show more"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** The four types as segmented tabs: a radio group, so arrow keys move between them and the group is announced. */
function TypeTabs({ name, value, onChange, disabled }: { name: string; value: ActivityType; onChange: (type: ActivityType) => void; disabled?: boolean }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">Activity type</legend>
      {/* Two by two on narrow screens, so no label is squeezed onto its icon; one row from md up. */}
      <RadioGroup
        name={name}
        value={value}
        onValueChange={(next) => onChange(next as ActivityType)}
        disabled={disabled}
        aria-label="Activity type"
        className="grid grid-cols-2 gap-0.5 rounded-control bg-surface-muted p-0.5 md:inline-grid md:grid-cols-4"
      >
        {activityTypes.map((type) => {
          const Icon = typeIcon[type];
          return (
            <RadioGroupOption
              key={type}
              value={type}
              className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-inline border-0 bg-transparent px-3 font-sans text-meta font-medium text-ink-muted transition-colors duration-(--motion-fast) ease-standard hover:text-ink data-[state=checked]:bg-surface data-[state=checked]:text-ink data-[state=checked]:shadow-[0_0_0_1px_var(--border-subtle)] motion-reduce:transition-none max-md:h-10"
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {typeLabel[type]}
            </RadioGroupOption>
          );
        })}
      </RadioGroup>
    </fieldset>
  );
}

export function DescriptionField({ id, value, error, onChange }: { id: string; value: string; error?: string | undefined; onChange: (value: string) => void }) {
  const length = Array.from(value.replace(/\r\n?/g, "\n").trim()).length;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-meta font-medium text-ink">
        Description
      </label>
      <Textarea
        id={id}
        rows={3}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-20 leading-normal"
      />
      {error ? (
        <span role="alert" id={`${id}-error`} className="text-meta text-danger">
          {error}
        </span>
      ) : (
        <span id={`${id}-hint`} className="flex justify-between gap-3 text-meta text-ink-subtle tabular-nums">
          <span>Optional. Plain text; line breaks are kept.</span>
          <span className={length > 5000 ? "shrink-0 whitespace-nowrap text-danger" : "shrink-0 whitespace-nowrap"}>{length} / 5000</span>
        </span>
      )}
    </div>
  );
}

/** "Log activity": type tabs, a subject, an optional description and when it happened (now unless changed). */
function QuickLog({ workspaceId, target, zone, onLogged }: { workspaceId: string; target: ActivityTarget; zone: string; onLogged: () => void }) {
  const [type, setType] = useState<ActivityType>("CALL");
  const [fields, setFields] = useState<Fields>(() => ({ subject: "", description: "", when: toZonedInput(new Date(), zone) }));
  const [whenTouched, setWhenTouched] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const subjectRef = useRef<HTMLInputElement>(null);
  const log = useActivityCommand(workspaceId, activitiesApi.log.bind(null, workspaceId));
  const set = (field: keyof Fields, value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const problem = log.error && Object.keys(serverErrors(log.error)).length === 0 ? activityFailure(log.error) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const checked = check(fields, zone, whenTouched);
    setErrors(checked.errors);
    if (Object.values(checked.errors).some(Boolean)) {
      if (checked.errors.subject) subjectRef.current?.focus();
      return;
    }
    const description = fields.description.trim();
    log.mutate(
      {
        type,
        subject: fields.subject.trim(),
        ...(description ? { description } : {}),
        ...(checked.occurredAt ? { occurredAt: checked.occurredAt } : {}),
        target,
      },
      {
        onSuccess: () => {
          setFields({ subject: "", description: "", when: toZonedInput(new Date(), zone) });
          setWhenTouched(false);
          setErrors({});
          onLogged();
        },
        onError: (error) => setErrors(serverErrors(error)),
      },
    );
  };

  return (
    <form noValidate aria-labelledby="quick-log-heading" className="grid gap-4 border-b border-border-subtle pb-5" onSubmit={submit}>
      <h3 id="quick-log-heading" className="m-0 text-sm font-semibold">
        Log activity
      </h3>
      {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
      <fieldset disabled={log.isPending} className="m-0 grid min-w-0 gap-4 border-0 p-0">
        <TypeTabs name="quick-log-type" value={type} onChange={setType} />
        {/* Subject and time side by side from 768 px, as one line of what happened and when. */}
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
          <FormField
            ref={subjectRef}
            id="quick-log-subject"
            label="Subject"
            required
            autoComplete="off"
            value={fields.subject}
            error={errors.subject}
            onChange={(event) => set("subject", event.target.value)}
          />
          <DateField
            id="quick-log-when"
            label="When"
            withTime
            min={earliestDate}
            value={fields.when}
            error={errors.when}
            hint={`${whenTouched ? "" : "Now, unless you change it. "}Time zone: ${zoneAbbreviation(zone)} (${zone.replaceAll("_", " ")}).`}
            onValueChange={(value) => {
              set("when", value);
              setWhenTouched(true);
            }}
          />
        </div>
        <DescriptionField id="quick-log-description" value={fields.description} error={errors.description} onChange={(value) => set("description", value)} />
      </fieldset>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" pending={log.isPending} pendingLabel="Logging…">
          Log {typeLabel[type].toLowerCase()}
        </Button>
      </div>
    </form>
  );
}

/** The author's edit: type, subject, description and time (BR-ENG-012). A conflict keeps the dialog open with the latest version. */
function EditActivityDialog({
  workspaceId,
  activity,
  zone,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  activity: Activity | null;
  zone: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [type, setType] = useState<ActivityType>("CALL");
  const [fields, setFields] = useState<Fields>({ subject: "", description: "", when: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useActivityCommand(workspaceId, ({ target, changes }: { target: Activity; changes: Parameters<typeof activitiesApi.update>[2] }) =>
    activitiesApi.update(workspaceId, target, changes),
  );
  const { reset } = save;
  const shown = useRef<{ id: string; version: number } | null>(null);
  // The fields load when the dialog opens, and again when a newer version arrives (after a conflict, the timeline is
  // refetched): the conflict message stays, so the member sees why the fields changed.
  useEffect(() => {
    if (!activity) {
      shown.current = null;
      return;
    }
    const fresh = shown.current?.id !== activity.id;
    if (!fresh && shown.current?.version === activity.version) return;
    shown.current = { id: activity.id, version: activity.version };
    setType(activity.type);
    setFields({ subject: activity.subject, description: activity.description ?? "", when: toZonedInput(new Date(activity.occurredAt), zone) });
    setErrors({});
    if (fresh) reset();
  }, [activity, zone, reset]);
  const problem = save.error && Object.keys(serverErrors(save.error)).length === 0 ? activityFailure(save.error) : null;
  const set = (field: keyof Fields, value: string) => {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!activity) return;
    const original = toZonedInput(new Date(activity.occurredAt), zone);
    const checked = check(fields, zone, fields.when !== original);
    setErrors(checked.errors);
    if (Object.values(checked.errors).some(Boolean)) return;
    const description = fields.description.replace(/\r\n?/g, "\n").trim();
    const changes = {
      ...(type !== activity.type ? { type } : {}),
      ...(fields.subject.trim() !== activity.subject ? { subject: fields.subject.trim() } : {}),
      ...(description !== (activity.description ?? "") ? { description: description || null } : {}),
      ...(checked.occurredAt ? { occurredAt: checked.occurredAt } : {}),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    save.mutate({ target: activity, changes }, { onSuccess: onSaved, onError: (error) => setErrors(serverErrors(error)) });
  };

  return (
    <Dialog open={activity !== null} onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent title="Edit activity" className="w-[min(32rem,calc(100vw-2rem))]">
        <form noValidate className="grid gap-5" onSubmit={submit}>
          {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            <TypeTabs name="edit-activity-type" value={type} onChange={setType} />
            <FormField
              id="edit-activity-subject"
              label="Subject"
              required
                  autoComplete="off"
              value={fields.subject}
              error={errors.subject}
              onChange={(event) => set("subject", event.target.value)}
            />
            <DescriptionField id="edit-activity-description" value={fields.description} error={errors.description} onChange={(value) => set("description", value)} />
            <DateField
              id="edit-activity-when"
              label="When"
              withTime
              min={earliestDate}
              value={fields.when}
              error={errors.when}
              hint={`Time zone: ${zoneAbbreviation(zone)} (${zone.replaceAll("_", " ")}).`}
              onValueChange={(value) => set("when", value)}
            />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save activity
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The activity card before its record is known, for a record page's placeholder. */
export function ActivityCardSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <p className="m-0 text-base font-semibold text-ink">Activity</p>
      <QuickLogSkeleton />
      <ActivityItemsSkeleton />
    </div>
  );
}

/** The quick log form as it opens: the first type chosen, every field empty. */
function QuickLogSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-4 border-b border-border-subtle pb-5">
      <p className="m-0 text-sm font-semibold text-ink">Log activity</p>
      <div className="grid grid-cols-2 gap-0.5 rounded-control bg-surface-muted p-0.5 md:grid-cols-4 md:justify-self-start">
        {activityTypes.map((type, place) => {
          const Icon = typeIcon[type];
          return (
            <span
              key={type}
              className={cn(
                "inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-inline px-3 text-meta font-medium text-ink-muted max-md:h-10",
                place === 0 && "bg-surface text-ink shadow-[0_0_0_1px_var(--border-subtle)]",
              )}
            >
              <Icon className="size-4 shrink-0" />
              {typeLabel[type]}
            </span>
          );
        })}
      </div>
      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_15rem]">
        <FieldSkeleton label="Subject" required />
        <FieldSkeleton label="When" hint />
      </div>
      <FieldSkeleton label="Description" multiline hint />
      <div className="flex justify-end">
        <ButtonSkeleton primary />
      </div>
    </div>
  );
}

/** Timeline entries: the type's mark on its connecting line, the subject, who and when, and some description. */
function ActivityItemsSkeleton() {
  return (
    <div aria-hidden="true" className="grid">
      {times(3).map((row) => (
        <div
          key={row}
          className="relative flex min-w-0 gap-3 pb-5 last:pb-0 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:-translate-x-1/2 before:bg-border-subtle last:before:hidden"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface">
            <Skeleton className="size-3.5 rounded-full" />
          </span>
          <div className="grid min-w-0 flex-1 gap-1 pt-1">
            <TextSkeleton className={widthAt(row + 2)} />
            <TextSkeleton line="h-4" className="w-40" />
            {row !== 1 && <TextSkeleton className="w-4/5" />}
          </div>
        </div>
      ))}
    </div>
  );
}
