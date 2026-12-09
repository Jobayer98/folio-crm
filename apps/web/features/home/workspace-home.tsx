"use client";
import { ArrowRight, Building2, Check, KanbanSquare, RotateCw, UserPlus, UsersRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useContactTotal } from "../customers/public";
import { usePipelines } from "../sales/public";
import {
  ApiFailure,
  failureMessage,
  failureReference,
  failureScope,
  roleLabel,
  useInvitations,
  useMembers,
  useMembership,
  useSession,
  useWorkspaceId,
  useWorkspaceSettings,
} from "../tenancy/public";

type Status =
  | { kind: "done" }
  | { kind: "todo"; detail?: string }
  | { kind: "loading" }
  | { kind: "error"; requestId?: string | undefined; retry: () => void };

interface StepView {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  status: Status;
  /** Where the next action is, for a caller allowed to take it. */
  href?: string;
  /** Who can take the step, for a caller who cannot. */
  owner?: string;
}

/** A query's state as a step status: a first load that failed is an error with retry; a failed refresh keeps the data. */
function statusOf<T>(
  query: { data: T | undefined; isError: boolean; error: unknown; refetch: () => unknown },
  done: (data: T) => boolean,
  detail?: (data: T) => string | undefined,
): Status {
  if (failureScope(query) === "load") {
    return { kind: "error", requestId: failureReference(query.error), retry: () => void query.refetch() };
  }
  if (query.data === undefined) return { kind: "loading" };
  return done(query.data) ? { kind: "done" } : { kind: "todo", detail: detail?.(query.data) };
}

/**
 * Workspace landing page: who you are here and the first steps, each judged from the workspace's real data and shown
 * only to roles that can see it. A step's link appears only for roles that may take it; the server still decides.
 */
export function WorkspaceHome() {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const settings = useWorkspaceSettings(workspaceId);
  const membership = useMembership(workspaceId);
  const permissions = membership.data?.permissions ?? [];
  const can = (permission: string) => permissions.includes(permission);
  const ready = Boolean(membership.data);

  const contacts = useContactTotal(workspaceId, ready && can("contacts.read"));
  const pipelines = usePipelines(workspaceId, false, ready && can("pipelines.read"));
  const members = useMembers(workspaceId);
  const invitations = useInvitations(workspaceId, ready && can("invitations.manage"));

  const scope = failureScope(settings);
  if (scope === "load") {
    return (
      <ErrorState
        message={failureMessage(settings.error)}
        requestId={settings.error instanceof ApiFailure ? settings.error.requestId : undefined}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  if (!settings.data || !membership.data) {
    return (
      // grid-cols-1 (minmax(0, 1fr)) keeps the fixed-width placeholders inside a 288 px column at 320 px.
      <div className="grid max-w-content grid-cols-1 gap-4" aria-busy="true">
        <LoadingStatus label="Loading workspace" />
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <Skeleton className="mt-6 h-72" />
      </div>
    );
  }

  const base = `/w/${workspaceId}`;
  const pendingInvitations = (invitations.data?.pages ?? []).flatMap((page) => page.data).filter((i) => !i.expired).length;
  const steps: StepView[] = [
    {
      id: "workspace",
      icon: Building2,
      title: "Create your workspace",
      description: "Your workspace is ready.",
      status: { kind: "done" },
    },
  ];
  if (can("contacts.read")) {
    steps.push({
      id: "contact",
      icon: UsersRound,
      title: "Add your first contact",
      description: "Build your customer database.",
      status: statusOf(contacts, (total) => total > 0),
      ...(can("contacts.create") ? { href: `${base}/contacts` } : { owner: "Your workspace's admins can add contacts." }),
    });
  }
  if (can("pipelines.read")) {
    steps.push({
      id: "pipeline",
      icon: KanbanSquare,
      title: "Set up your sales pipeline",
      description: "Choose the stages your deals move through.",
      status: statusOf(pipelines, (list) => list.length > 0),
      ...(can("pipelines.manage") ? { href: `${base}/settings/pipelines` } : { owner: "An Owner or Admin sets up pipelines." }),
    });
  }
  if (can("members.read")) {
    steps.push({
      id: "team",
      icon: UserPlus,
      title: "Invite your team",
      description: "Work on customers and deals together.",
      status: statusOf(
        { ...members, data: members.data?.pages.flatMap((page) => page.data) },
        (list) => list.filter((m) => m.status === "ACTIVE").length > 1,
        () =>
          pendingInvitations > 0
            ? `${pendingInvitations} ${pendingInvitations === 1 ? "invitation is" : "invitations are"} waiting to be accepted.`
            : undefined,
      ),
      ...(can("invitations.manage") ? { href: `${base}/settings/members` } : { owner: "An Owner or Admin invites people." }),
    });
  }

  const done = steps.filter((step) => step.status.kind === "done").length;
  const settled = steps.every((step) => step.status.kind !== "loading");
  const complete = settled && done === steps.length;
  const refreshFailed = [contacts, pipelines, members].find((query) => failureScope(query) === "refresh");
  const role = roleLabel[membership.data.role];
  return (
    <div className="grid max-w-content gap-8">
      <PageHeader
        title={`Welcome, ${identity.name}`}
        description={
          <>
            You are {/^[AEIOU]/.test(role) ? "an" : "a"} {role} in <span className="font-medium text-ink">{settings.data.name}</span>.
          </>
        }
      />
      {scope === "refresh" && <RefreshFailure requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />}
      {refreshFailed && (
        <RefreshFailure requestId={failureReference(refreshFailed.error)} onRetry={() => void refreshFailed.refetch()} />
      )}

      <section aria-labelledby="start-title" className="grid gap-5 rounded-control border border-border-subtle bg-surface p-5 md:p-6">
        <div className="grid gap-3">
          <div className="grid gap-1">
            <h2 id="start-title" className="m-0 text-base font-semibold text-ink">
              {complete ? "Your workspace is set up" : "Get started with Folio"}
            </h2>
            <p className="m-0 text-sm text-ink-muted">
              {complete ? "Every first step is done. Your team can work in Leads, Contacts and Deals." : "Take the first steps to organize your business."}
            </p>
          </div>
          <div className="grid gap-1.5" aria-busy={!settled || undefined}>
            <p id="start-progress" className="m-0 text-xs font-medium text-ink-muted">
              {settled ? `${done} of ${steps.length} steps done` : "Checking your workspace…"}
            </p>
            <div
              role="progressbar"
              aria-labelledby="start-progress"
              aria-valuemin={0}
              aria-valuemax={steps.length}
              aria-valuenow={done}
              className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
            >
              <div
                className="h-full rounded-full bg-success transition-[width] duration-(--motion-normal) ease-standard motion-reduce:transition-none"
                style={{ width: `${(done / steps.length) * 100}%` }}
              />
            </div>
          </div>
        </div>
        <ol className="m-0 grid list-none divide-y divide-border-subtle p-0">
          {steps.map((step) => (
            <Step key={step.id} step={step} />
          ))}
        </ol>
      </section>

      <p className="m-0 text-sm text-ink-muted">
        Amounts use <span className="font-medium text-ink">{settings.data.currency}</span> and dates follow{" "}
        <span className="font-medium text-ink">{settings.data.timezone.replaceAll("_", " ")}</span>.{" "}
        <Link href={`${base}/settings`} className="font-semibold">
          {can("workspace.settings.update") ? "Review workspace settings" : "View workspace settings"}
        </Link>
      </p>
    </div>
  );
}

function Step({ step }: { step: StepView }) {
  const { status } = step;
  const Icon = status.kind === "done" ? Check : step.icon;
  const actionable = status.kind === "todo" && step.href;
  const body = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-9 shrink-0 items-center justify-center rounded-control",
          status.kind === "done" ? "bg-success-tint text-success" : "bg-action-tint text-action",
        )}
      >
        <Icon className="size-4.5" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{step.title}</span>
        {status.kind === "done" && <span className="text-sm text-success">Completed</span>}
        {status.kind === "todo" && (
          <span className="text-sm text-ink-muted">
            {status.detail ?? step.description}
            {!step.href && step.owner && <span className="block text-xs text-ink-subtle">{step.owner}</span>}
          </span>
        )}
        {status.kind === "loading" && <Skeleton className="mt-1 h-4 w-40 max-w-full" />}
        {status.kind === "error" && (
          <span className="text-sm text-danger" role="alert">
            Could not check this step.
            {status.requestId && <span className="block text-xs text-ink-muted">Reference: {status.requestId}</span>}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li className="py-1 first:pt-0 last:pb-0" aria-busy={status.kind === "loading" || undefined}>
      {actionable ? (
        <Link
          href={step.href ?? ""}
          className="group -mx-2 flex min-h-14 items-center gap-3 rounded-item px-2 py-2.5 no-underline transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none"
        >
          {body}
          <ArrowRight
            className="size-4 shrink-0 text-action transition-transform duration-(--motion-fast) ease-standard group-hover:translate-x-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </Link>
      ) : (
        <div className="flex min-h-14 items-center gap-3 py-2.5">
          {body}
          {status.kind === "error" && (
            <Button variant="ghost" size="sm" onClick={status.retry}>
              <RotateCw aria-hidden="true" />
              Try again
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
