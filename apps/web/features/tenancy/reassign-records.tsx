"use client";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Person } from "../../components/shared/person";
import { SelectField } from "../../components/shared/select-field";
import { FieldSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiFailure, failureMessage, failureReference, failureScope, tenancyApi, type Member, type ReassignEntity, type Reassignment } from "./api";
import { useWorkspaceId } from "./app-shell";
import {
  useMembers,
  useMembership,
  useReassignment,
  useReassignmentCommand,
  useReassignmentPreview,
  useReassignments,
  useTeams,
  useWorkspaceSettings,
} from "./queries";

const entityLabel: Record<ReassignEntity, string> = {
  LEAD: "Leads",
  CONTACT: "Contacts",
  COMPANY: "Companies",
  DEAL: "Deals",
  TASK: "Open tasks",
};
const entityNote: Partial<Record<ReassignEntity, string>> = {
  LEAD: "Open only: New, Contacted and Qualified. Converted and disqualified leads keep their owner.",
  TASK: "A task moves only if the new assignee can see its record.",
};
const statusShown: Record<Reassignment["status"], { label: string; tone: "info" | "success" | "neutral" | "danger" }> = {
  QUEUED: { label: "Queued", tone: "info" },
  RUNNING: { label: "Moving", tone: "info" },
  COMPLETED: { label: "Completed", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  FAILED: { label: "Stopped", tone: "danger" },
};
const failureReason: Record<string, string> = {
  ACTOR_INACTIVE: "The member who started it can no longer reassign these records.",
  TARGET_INACTIVE: "The member receiving the records is no longer active.",
  TARGET_NOT_ALLOWED: "The member receiving the records is no longer in your teams.",
  INTERRUPTED: "It was interrupted. Resume it to continue where it stopped; nothing moves twice.",
};
const moving = (job: Reassignment) => job.status === "QUEUED" || job.status === "RUNNING";
const total = (job: Reassignment, key: "preview" | "moved" | "skipped") => job.counts.reduce((sum, c) => sum + c[key], 0);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/**
 * Settings → Members → Reassign records: moves one member's records and open tasks to another in a background job
 * (Tenancy BR-TEN-031 to BR-TEN-033). `?from=` preselects the member; `?job=` shows a job's progress, so a reload or a
 * shared link keeps it. The server checks every rule again; the choices offered here only avoid asking for a refusal.
 */
export function ReassignRecords() {
  const workspaceId = useWorkspaceId();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const jobId = params.get("job");
  const me = membership.data;
  const back = (
    <Link href={`/w/${workspaceId}/settings/members`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Members
    </Link>
  );
  const header = (
    <div className="grid gap-3">
      {back}
      <PageHeader level={2} title="Reassign records" description="Move one member's records and open tasks to a colleague in one step." />
    </div>
  );

  // Members whose records the caller may move, and to whom: everyone for an Owner or Admin, a Manager's own teams.
  const scope = useMemo(() => {
    if (!me || me.role === "OWNER" || me.role === "ADMIN") return null;
    const ids = new Set<string>([me.membershipId]);
    for (const team of teams.data ?? []) {
      if (!team.members.some((m) => m.membershipId === me.membershipId && m.isManager)) continue;
      for (const m of team.members) ids.add(m.membershipId);
    }
    return ids;
  }, [me, teams.data]);

  const failed = [membership, members, teams, settings].find((query) => failureScope(query) === "load");
  if (failed) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  if (!me || !members.data || !teams.data || !settings.data) {
    return (
      <div className="grid min-w-0 gap-6" aria-busy="true">
        {header}
        <LoadingStatus label="Loading members" />
        <ReassignSkeleton />
      </div>
    );
  }
  if (!me.permissions.includes("members.reassign")) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <ErrorState message="Only Owners, Admins and Managers can reassign records." />
      </div>
    );
  }
  const all = members.data.pages.flatMap((page) => page.data);
  const inScope = scope ? all.filter((m) => scope.has(m.membershipId)) : all;
  const show = (job: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (job) next.set("job", job);
    else next.delete("job");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return (
    <div className="grid min-w-0 gap-8">
      {header}
      {jobId ? (
        <JobProgress workspaceId={workspaceId} jobId={jobId} onClose={() => show(null)} />
      ) : (
        <ReassignForm workspaceId={workspaceId} members={inScope} initialFrom={params.get("from") ?? ""} onStarted={(job) => show(job.id)} />
      )}
      <RecentReassignments workspaceId={workspaceId} timezone={settings.data.timezone} current={jobId} onShow={show} />
    </div>
  );
}

function memberLabel(member: Member) {
  return member.status === "ACTIVE" ? member.name : `${member.name} (deactivated)`;
}

function ReassignForm({
  workspaceId,
  members,
  initialFrom,
  onStarted,
}: {
  workspaceId: string;
  members: Member[];
  initialFrom: string;
  onStarted: (job: Reassignment) => void;
}) {
  const [from, setFrom] = useState(members.some((m) => m.membershipId === initialFrom) ? initialFrom : "");
  const [to, setTo] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [excluded, setExcluded] = useState<ReadonlySet<ReassignEntity>>(new Set());
  const [tried, setTried] = useState(false);
  const preview = useReassignmentPreview(workspaceId, from, openOnly);
  const start = useReassignmentCommand(workspaceId, (input: Parameters<typeof tenancyApi.createReassignment>[1]) =>
    tenancyApi.createReassignment(workspaceId, input),
  );
  const targets = members.filter((m) => m.status === "ACTIVE" && m.membershipId !== from);
  // A target that is no longer offered (the source changed to them) is cleared rather than sent.
  useEffect(() => {
    if (to && !targets.some((m) => m.membershipId === to)) setTo("");
  }, [targets, to]);

  const counts = preview.data?.counts ?? [];
  const chosen = counts.filter((c) => !excluded.has(c.entity));
  const moving = chosen.reduce((sum, c) => sum + c.count, 0);
  const source = members.find((m) => m.membershipId === from);
  const toError = tried && !to ? "Choose who receives the records." : start.error instanceof ApiFailure ? start.error.details.targetMembershipId : undefined;
  const nothing = tried && preview.data && chosen.length === 0 ? "Choose at least one kind of record." : undefined;

  return (
    <form
      noValidate
      className="grid min-w-0 max-w-content gap-8"
      aria-label="Reassign records"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!from || !to || chosen.length === 0) return;
        start.mutate(
          { sourceMembershipId: from, targetMembershipId: to, entities: chosen.map((c) => c.entity), openOnly },
          { onSuccess: onStarted },
        );
      }}
    >
      <section aria-labelledby="reassign-who" className="grid min-w-0 gap-4">
        <div className="grid gap-1">
          <h3 id="reassign-who" className="m-0 text-base font-semibold">
            From and to
          </h3>
          <p className="m-0 text-sm text-ink-muted">
            {source && source.status !== "ACTIVE"
              ? `${source.name} is deactivated. Their records stay with them until you move them.`
              : "Records keep their history; only the owner or assignee changes."}
          </p>
        </div>
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <SelectField
            id="reassign-from"
            label="From"
            required
            value={from}
            emptyLabel="Choose a member"
            onValueChange={(value) => {
              setFrom(value);
              setExcluded(new Set());
              start.reset();
            }}
            options={members.map((m) => ({ value: m.membershipId, label: memberLabel(m) }))}
            error={tried && !from ? "Choose whose records move." : undefined}
          />
          <SelectField
            id="reassign-to"
            label="To"
            required
            value={to}
            emptyLabel="Choose a member"
            disabled={!from}
            onValueChange={(value) => {
              setTo(value);
              start.reset();
            }}
            options={targets.map((m) => ({ value: m.membershipId, label: m.name }))}
            hint="Only active members you may assign records to."
            error={toError}
          />
        </div>
      </section>

      {from && (
        <section aria-labelledby="reassign-what" className="grid min-w-0 gap-4">
          <div className="grid gap-1">
            <h3 id="reassign-what" className="m-0 text-base font-semibold">
              What to move
            </h3>
            <p className="m-0 text-sm text-ink-muted">Counts are a preview; nothing has moved yet.</p>
          </div>
          {failureScope(preview) === "load" ? (
            <ErrorState message={failureMessage(preview.error)} requestId={failureReference(preview.error)} onRetry={() => void preview.refetch()} />
          ) : !preview.data ? (
            <div aria-busy="true" className="grid gap-3">
              <LoadingStatus label="Counting records" />
              <div aria-hidden="true" className="grid gap-3">
                {times(5).map((row) => (
                  <Skeleton key={row} className="h-6 rounded-inline" />
                ))}
              </div>
            </div>
          ) : (
            <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={nothing ? "reassign-what-error" : undefined}>
              <legend className="label-required mb-2 p-0 text-meta font-medium text-ink">Records</legend>
              {counts.map((c) => (
                <div key={c.entity} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3">
                  <Checkbox
                    id={`reassign-${c.entity}`}
                    className="mt-0.5"
                    checked={!excluded.has(c.entity)}
                    onCheckedChange={(checked) => {
                      const next = new Set(excluded);
                      if (checked === true) next.delete(c.entity);
                      else next.add(c.entity);
                      setExcluded(next);
                    }}
                    aria-describedby={entityNote[c.entity] ? `reassign-${c.entity}-note` : undefined}
                  />
                  <label htmlFor={`reassign-${c.entity}`} className="grid min-w-0 gap-0.5 text-sm">
                    <span className="font-medium text-ink">{entityLabel[c.entity]}</span>
                    {entityNote[c.entity] && (
                      <span id={`reassign-${c.entity}-note`} className="text-meta text-ink-muted">
                        {entityNote[c.entity]}
                      </span>
                    )}
                  </label>
                  <span className="text-sm tabular-nums text-ink">{c.count.toLocaleString("en")}</span>
                </div>
              ))}
              {nothing && (
                <p id="reassign-what-error" className="m-0 text-meta text-danger">
                  {nothing}
                </p>
              )}
              <div className="mt-2 flex items-center gap-3 border-t border-border-subtle pt-4">
                <Checkbox id="reassign-open-only" checked={openOnly} onCheckedChange={(checked) => setOpenOnly(checked === true)} />
                <label htmlFor="reassign-open-only" className="text-sm text-ink">
                  Move only open deals
                </label>
              </div>
            </fieldset>
          )}
          {failureScope(preview) === "refresh" && <RefreshFailure requestId={failureReference(preview.error)} onRetry={() => void preview.refetch()} />}
        </section>
      )}

      {start.error && !toError && (
        <ErrorState
          tone={start.error instanceof ApiFailure && start.error.status === 409 ? "warning" : "danger"}
          message={failureMessage(start.error)}
          requestId={failureReference(start.error)}
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {preview.data && moving === 0 && chosen.length > 0 && <p className="m-0 text-sm text-ink-muted">Nothing to move right now.</p>}
        <Button type="submit" variant="primary" pending={start.isPending} pendingLabel="Starting…" disabled={Boolean(from && preview.data && moving === 0 && chosen.length > 0)}>
          {from && preview.data ? `Move ${plural(moving, "record", "records")}` : "Move records"}
        </Button>
      </div>
    </form>
  );
}

function JobProgress({ workspaceId, jobId, onClose }: { workspaceId: string; jobId: string; onClose: () => void }) {
  const job = useReassignment(workspaceId, jobId);
  const cancel = useReassignmentCommand(workspaceId, (version: number) => tenancyApi.cancelReassignment(workspaceId, jobId, version));
  const resume = useReassignmentCommand(workspaceId, (version: number) => tenancyApi.resumeReassignment(workspaceId, jobId, version));
  if (failureScope(job) === "load") {
    const missing = job.error instanceof ApiFailure && (job.error.status === 404 || job.error.status === 400);
    return (
      <section aria-label="Reassignment" className="grid justify-items-start gap-3">
        <ErrorState
          message={missing ? "This reassignment is not available to you." : failureMessage(job.error)}
          requestId={failureReference(job.error)}
          onRetry={missing ? undefined : () => void job.refetch()}
        />
        <Button onClick={onClose}>Reassign records</Button>
      </section>
    );
  }
  if (!job.data) {
    return (
      <section aria-busy="true" aria-label="Reassignment" className="grid gap-3">
        <LoadingStatus label="Loading the reassignment" />
        <div aria-hidden="true" className="grid gap-3">
          <TextSkeleton line="h-6" className="w-72 max-w-full" />
          {times(5).map((row) => (
            <Skeleton key={row} className="h-8 rounded-inline" />
          ))}
        </div>
      </section>
    );
  }
  const data = job.data;
  const shown = statusShown[data.status];
  const moved = total(data, "moved");
  const skipped = total(data, "skipped");
  const summary = moving(data)
    ? `${plural(moved, "record", "records")} moved so far.`
    : data.status === "COMPLETED"
      ? `${plural(moved, "record", "records")} moved to ${data.target.name}${skipped ? `; ${plural(skipped, "was", "were")} changed by someone else meanwhile and left as they were` : ""}.`
      : data.status === "CANCELLED"
        ? `Cancelled after ${plural(moved, "record", "records")}. Records already moved stay with ${data.target.name}.`
        : (failureReason[data.failureCode ?? ""] ?? "It stopped before it finished.");
  const commandError = cancel.error ?? resume.error;
  return (
    <section aria-labelledby="reassign-job" className="grid min-w-0 max-w-content gap-5 rounded-surface border border-border-subtle bg-surface p-5 max-md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h3 id="reassign-job" className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold">
            <Person name={data.source.name} />
            <span aria-hidden="true">→</span>
            <span className="sr-only">to</span>
            <Person name={data.target.name} />
          </h3>
          <p className="m-0 text-sm text-ink-muted" aria-live="polite">
            {summary}
          </p>
        </div>
        <Badge tone={shown.tone}>{shown.label}</Badge>
      </div>
      {failureScope(job) === "refresh" && <RefreshFailure requestId={failureReference(job.error)} onRetry={() => void job.refetch()} />}
      <ul className="m-0 grid list-none gap-3 p-0" aria-label="Progress by kind of record">
        {data.counts.map((c) => {
          const of = Math.max(c.preview, c.moved + c.skipped);
          const percent = of === 0 ? 100 : Math.round(((c.moved + c.skipped) / of) * 100);
          if (of === 0) {
            return (
              <li key={c.entity} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-medium text-ink">{entityLabel[c.entity]}</span>
                <span className="text-ink-muted">Nothing to move</span>
              </li>
            );
          }
          return (
            <li key={c.entity} className="grid gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="font-medium text-ink">{entityLabel[c.entity]}</span>
                <span className="tabular-nums text-ink-muted">
                  {c.moved.toLocaleString("en")} of {of.toLocaleString("en")} moved
                  {c.skipped > 0 && `, ${c.skipped.toLocaleString("en")} skipped`}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={`${entityLabel[c.entity]} moved`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={c.done ? 100 : percent}
                className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
              >
                <div className="h-full rounded-full bg-action transition-[width] duration-(--motion-base) motion-reduce:transition-none" style={{ width: `${c.done ? 100 : percent}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      {commandError && (
        <ErrorState
          tone={commandError instanceof ApiFailure && commandError.status === 409 ? "warning" : "danger"}
          message={failureMessage(commandError)}
          requestId={failureReference(commandError)}
        />
      )}
      <div className="flex flex-wrap justify-end gap-3">
        {moving(data) ? (
          <Button pending={cancel.isPending} pendingLabel="Cancelling…" onClick={() => cancel.mutate(data.version)}>
            Cancel after this batch
          </Button>
        ) : (
          <Button onClick={onClose}>Reassign more records</Button>
        )}
        {data.status === "FAILED" && (
          <Button variant="primary" pending={resume.isPending} pendingLabel="Resuming…" onClick={() => resume.mutate(data.version)}>
            Resume
          </Button>
        )}
      </div>
    </section>
  );
}

function RecentReassignments({
  workspaceId,
  timezone,
  current,
  onShow,
}: {
  workspaceId: string;
  timezone: string;
  current: string | null;
  onShow: (job: string) => void;
}) {
  const list = useReassignments(workspaceId);
  const format = useMemo(() => new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), [timezone]);
  const jobs = list.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="grid min-w-0 gap-3">
      <h3 id="reassign-recent" className="m-0 text-base font-semibold">
        Recent reassignments
      </h3>
      {failureScope(list) === "refresh" && <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />}
      {failureScope(list) === "load" ? (
        <ErrorState message={failureMessage(list.error)} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <div aria-busy="true" className="grid gap-2">
          <LoadingStatus label="Loading reassignments" />
          <div aria-hidden="true" className="grid gap-2">
            {times(3).map((row) => (
              <Skeleton key={row} className="h-12 rounded-control" />
            ))}
          </div>
        </div>
      ) : jobs.length === 0 ? (
        <p className="m-0 rounded-control border border-border-subtle bg-surface p-4 text-sm text-ink-muted">No reassignments yet.</p>
      ) : (
        <section
          className="relative min-w-0 overflow-x-auto rounded-surface border border-border-subtle bg-surface"
          aria-labelledby="reassign-recent"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
          tabIndex={0}
        >
          <table className="w-full border-collapse text-left text-sm max-md:block md:min-w-[40rem]">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">From → to</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Started</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Progress</th>
                <th scope="col" className="px-4 py-2.5 font-medium">By</th>
                <th scope="col" className="w-20 px-2 py-2.5 font-medium">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {jobs.map((job) => {
                const shown = statusShown[job.status];
                return (
                  <tr
                    key={job.id}
                    aria-current={job.id === current ? "true" : undefined}
                    className="border-t border-border-subtle align-top aria-[current=true]:bg-action-tint max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
                  >
                    <td className="px-4 py-3 max-md:col-start-1 max-md:p-0">
                      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Person name={job.source.name} />
                        <span aria-hidden="true">→</span>
                        <span className="sr-only">to</span>
                        <Person name={job.target.name} />
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums text-ink-muted max-md:col-start-1 max-md:p-0">
                      <time dateTime={job.createdAt}>{format.format(new Date(job.createdAt))}</time>
                    </td>
                    <td className="px-4 py-3 max-md:col-start-1 max-md:p-0">
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <Badge tone={shown.tone}>{shown.label}</Badge>
                        <span className="text-ink-muted tabular-nums">
                          {total(job, "moved").toLocaleString("en")} of {total(job, "preview").toLocaleString("en")} moved
                          {total(job, "skipped") > 0 && `, ${total(job, "skipped").toLocaleString("en")} skipped`}
                        </span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-muted max-md:col-start-1 max-md:p-0 max-md:before:content-['By:_']">{job.createdBy.name}</td>
                    <td className="px-2 py-2 text-right max-md:col-start-2 max-md:row-start-1 max-md:p-0">
                      <Button size="sm" variant="ghost" onClick={() => onShow(job.id)} aria-label={`Open the reassignment from ${job.source.name} to ${job.target.name}`}>
                        Open
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {list.hasNextPage && (
        <div>
          <Button size="sm" variant="ghost" pending={list.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void list.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}

/** The form's shape before the members arrive, for the page and the route's placeholder. */
export function ReassignSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-8">
      <div className="grid gap-4">
        <TextSkeleton line="h-6" className="w-32" />
        <div className="grid gap-4 md:grid-cols-2">
          <FieldSkeleton label="From" required kind="select" />
          <FieldSkeleton label="To" required kind="select" />
        </div>
      </div>
      <div className="grid gap-2">
        <TextSkeleton line="h-6" className="w-48" />
        {times(3).map((row) => (
          <Skeleton key={row} className="h-12 rounded-control" />
        ))}
      </div>
    </div>
  );
}
