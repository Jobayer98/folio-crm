"use client";
import { Building2, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Choice, SignOutButton, canOpen, useMfaRefusal, useSession, useWorkspaceId, useWorkspaces } from "../tenancy/public";
import { PlainPage } from "./plain-page";
import { useMfaStatus } from "./queries";
import { TwoStepSignIn } from "./security";

/**
 * Stands before a workspace that requires two-step sign-in while the member has none (BR-IDN-011): the set-up takes the
 * place of the whole workspace, which opens as soon as it is done. The server refuses every request until then.
 */
export function MfaGate({ children }: { children: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const { refused, accepted, reopen } = useMfaRefusal(workspaceId);
  // Held until the set-up ends: asking again whether the workspace opens clears the refusal for a moment, which would
  // take away a key that was just scanned or recovery codes that are shown once.
  const [held, setHeld] = useState<string | null>(null);
  if (refused && held !== workspaceId) setHeld(workspaceId);
  if (held !== workspaceId) return children;
  return (
    <SetUpFirst
      key={workspaceId}
      workspaceId={workspaceId}
      accepted={accepted}
      onReady={() => {
        reopen();
        setHeld(null);
      }}
    />
  );
}

function SetUpFirst({ workspaceId, accepted, onReady }: { workspaceId: string; accepted: boolean; onReady: () => void }) {
  const { identity } = useSession();
  const workspaces = useWorkspaces().data;
  // Read anew: an older answer could say "on" after it was turned off elsewhere, and send the member back and forth.
  const status = useMfaStatus({ fresh: true });
  const [busy, setBusy] = useState(false);
  const on = Boolean(status.data?.enabled) && status.isFetchedAfterMount && !status.isFetching;
  // Set up, here or on another device, or no longer required.
  const ready = !busy && (on || accepted);
  const open = useRef(onReady);
  open.current = onReady;
  useEffect(() => {
    if (ready) open.current();
  }, [ready]);
  // It takes the place of the page someone was on, so a screen reader says what happened.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const name = workspaces?.find((workspace) => workspace.id === workspaceId)?.name ?? "This workspace";
  const others = workspaces?.filter((workspace) => workspace.id !== workspaceId && canOpen(workspace)) ?? [];
  return (
    <PlainPage actions={<SignOutButton />}>
      <div className="grid min-w-0 gap-6">
        <div>
          <span className="mb-4 grid size-11 place-items-center rounded-full bg-surface-muted text-ink-muted" aria-hidden="true">
            <ShieldCheck className="size-5" />
          </span>
          <h1 ref={heading} tabIndex={-1} className="m-0 text-xl font-semibold text-ink outline-none [overflow-wrap:anywhere]">
            {name} requires two-step sign-in
          </h1>
          <p className="mt-2 mb-0 max-w-xl text-ink-muted">
            {identity.demo
              ? "An Owner turned this on. The shared demo account can't use it, so this workspace is closed to the demo."
              : "An Owner turned this on for every member. Set it up once for your account, and the workspace opens."}
          </p>
        </div>
        <TwoStepSignIn onBusy={setBusy} />
        {others.length > 0 && (
          <section aria-labelledby="other-workspaces">
            <h2 id="other-workspaces" className="m-0 text-sm font-medium text-ink">
              Your other workspaces
            </h2>
            <ul className="mt-2 mb-0 grid list-none border-t border-border-subtle p-0">
              {others.map((workspace) => (
                <Choice key={workspace.id} href={`/w/${workspace.id}`} icon={Building2} title={workspace.name} text="Open this workspace" />
              ))}
            </ul>
          </section>
        )}
      </div>
    </PlainPage>
  );
}
