"use client";
import { ArrowLeft, Briefcase, Building2, ChevronRight, Download, LifeBuoy, Lock, LogOut, Mail, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { AuthLayout, authReference } from "../auth/public";
import { ApiFailure, failureMessage, failureReference, failureScope } from "./api";
import { canOpen } from "./entry";
import { useMembership, useSuspension, useWorkspaces } from "./queries";
import { useSession } from "./session";
import { WorkspacesLoading } from "./workspace-entry";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const names = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** What an Owner may still open while the workspace is suspended (BR-OPS-014); the server decides the same. */
const ownerPages = ["/settings/billing", "/exports", "/settings/erase", "/support"];
const isOwnerPage = (path: string) => ownerPages.includes(path) || path.startsWith("/support/");

/**
 * A workspace that Folio suspended: what that means and who can help. An Owner also reaches the pages for the
 * subscription, the data and the erasure from here, without the rest of the workspace around them.
 */
export function SuspendedWorkspace({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const path = usePathname().slice(`/w/${workspaceId}`.length);
  const suspension = useSuspension(workspaceId);
  const workspaces = useWorkspaces();
  const { refetch } = workspaces;
  const membership = useMembership(workspaceId);
  const { refetch: refetchMembership } = membership;
  // The answer that there is no suspension: it was lifted meanwhile, and the workspace opens again.
  const lifted = suspension.error instanceof ApiFailure && suspension.error.status === 404;
  useEffect(() => {
    if (!lifted) return;
    void refetch();
    void refetchMembership();
  }, [lifted, refetch, refetchMembership]);

  if (!lifted && failureScope(suspension) === "load") {
    return (
      <AuthLayout>
        <h1>This workspace is suspended</h1>
        <div className="mt-6">
          <ErrorState message={failureMessage(suspension.error)} requestId={failureReference(suspension.error)} onRetry={() => void suspension.refetch()} />
        </div>
      </AuthLayout>
    );
  }
  const data = suspension.data;
  if (lifted || !data) return <WorkspacesLoading label="Loading workspace" />;
  if (data.role === "OWNER" && isOwnerPage(path)) {
    return (
      <OwnerPage workspaceId={workspaceId} name={data.name}>
        {children}
      </OwnerPage>
    );
  }

  const others = workspaces.data?.filter((workspace) => workspace.id !== workspaceId && canOpen(workspace)) ?? [];
  return (
    <AuthLayout>
      <Notice name={data.name} />
      <p className="auth-intro">
        Folio suspended this workspace on {dateFormat.format(new Date(data.suspendedAt))}. Nobody can open its records, and automations, reminders and emails are paused.
      </p>
      <p className="mt-3 mb-0">
        <strong className="font-semibold">Nothing was deleted.</strong> Everything will be here when the workspace is reactivated.
      </p>
      {data.role !== "OWNER" && (
        <p className="mt-3 mb-0 text-ink-muted">
          {data.owners.length === 0 ? "Its Owner" : data.owners.length === 1 ? `The Owner, ${data.owners[0]},` : `The Owners, ${names.format(data.owners)},`} can sort this out with Folio.
        </p>
      )}
      <ul className="mt-6 mb-0 grid list-none border-t border-border-subtle p-0 empty:hidden">
        {data.role === "OWNER" && (
          <>
            <Choice href={`/w/${workspaceId}/support`} icon={LifeBuoy} title="Contact support" text="Ask why, and read the answers" />
            {data.supportEmail && (
              <Choice href={`mailto:${data.supportEmail}?subject=${encodeURIComponent(`Suspended workspace: ${data.name}`)}`} icon={Mail} title="Write an email" text={`To ${data.supportEmail}`} />
            )}
            {membership.data?.billingEnabled && (
              <Choice href={`/w/${workspaceId}/settings/billing`} icon={Briefcase} title="Open billing" text="Your subscription continues while the workspace is suspended" />
            )}
            <Choice href={`/w/${workspaceId}/exports`} icon={Download} title="Export your data" text="Download contacts, companies, leads and deals" />
          </>
        )}
        {others.map((workspace) => (
          <Choice key={workspace.id} href={`/w/${workspace.id}`} icon={Building2} title={workspace.name} text={others.length === 1 ? "Open your other workspace" : "Open this workspace"} />
        ))}
      </ul>
      {data.role === "OWNER" && (
        <p className="mt-4 mb-0 text-sm text-ink-muted">
          You can also <Link href={`/w/${workspaceId}/settings/erase`}>erase this workspace</Link>.
        </p>
      )}
      <div className="mt-6 -ml-3">
        <SignOutButton />
      </div>
    </AuthLayout>
  );
}

/** The heading takes the focus when the notice replaces the page someone was on, so a screen reader says what happened. */
function Notice({ name }: { name: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <span className="mb-4 grid size-11 place-items-center rounded-full bg-warning-tint text-warning" aria-hidden="true">
        <Lock className="size-5" />
      </span>
      <h1 ref={heading} tabIndex={-1} className="[overflow-wrap:anywhere]">
        {name} is suspended
      </h1>
    </>
  );
}

function Choice({ href, icon: Icon, title, text }: { href: string; icon: LucideIcon; title: string; text: string }) {
  const look = "group flex min-h-14 w-full items-center gap-3 border-b border-border-subtle py-3 text-ink no-underline hover:text-ink";
  const inner = (
    <>
      <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="font-medium [overflow-wrap:anywhere] group-hover:text-action">{title}</span>
        <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{text}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
    </>
  );
  return (
    <li className="grid min-w-0">
      {href.startsWith("mailto:") ? (
        <a href={href} className={look}>
          {inner}
        </a>
      ) : (
        <Link href={href} className={look}>
          {inner}
        </Link>
      )}
    </li>
  );
}

/** One of the pages an Owner keeps: no navigation to pages that are closed, but a way back to the notice. */
function OwnerPage({ workspaceId, name, children }: { workspaceId: string; name: string; children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-surface text-sm text-ink">
      <header className="flex min-h-header items-center justify-between gap-3 border-b border-border-subtle px-4 md:px-6">
        <Link href={`/w/${workspaceId}`} className="inline-flex min-h-10 min-w-0 items-center gap-2 text-ink-muted no-underline hover:text-ink">
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{name} is suspended</span>
        </Link>
        <SignOutButton />
      </header>
      <main className="mx-auto w-full max-w-record min-w-0 flex-1 px-4 pt-6 pb-12 md:px-6 lg:pt-7">{children}</main>
    </div>
  );
}

function SignOutButton() {
  const { signOut } = useSession();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const leave = () => {
    setFailure(null);
    signOut().catch((cause: unknown) => setFailure({ cause }));
  };
  if (failure) return <ErrorState message="Could not sign out. Try again." requestId={authReference(failure.cause)} onRetry={leave} />;
  return (
    <Button variant="ghost" size="sm" className="shrink-0" onClick={leave}>
      <LogOut aria-hidden="true" />
      Sign out
    </Button>
  );
}
