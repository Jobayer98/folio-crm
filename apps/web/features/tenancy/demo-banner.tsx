"use client";
import { Eye } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { usePlatform } from "../../lib/platform-context";
import { useSession } from "./session";

/** Above every page for visitors of the demo: what they can do here, and the way to a workspace of their own, if there is one. */
export function DemoBanner() {
  const { identity, signOut } = useSession();
  const canRegister = usePlatform().registration === "OPEN";
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!identity.demo) return null;
  const leave = () => {
    setLeaving(true);
    setFailed(false);
    signOut(canRegister ? "/register" : "/login").catch(() => {
      setLeaving(false);
      setFailed(true);
    });
  };
  return (
    <section
      aria-label="Demo"
      className="mb-6 flex max-w-work flex-wrap items-center gap-x-4 gap-y-3 rounded-surface border border-info/30 bg-info-tint px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
        <Eye className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-ink">You're in the demo</span>
          <span className="text-ink-muted">Look at everything in this sample company. Nothing can be changed here.</span>
          {failed && (
            <span role="alert" className="text-danger">
              The demo could not be closed. Try again.
            </span>
          )}
        </div>
      </div>
      <Button size="sm" pending={leaving} pendingLabel="Leaving the demo…" onClick={leave}>
        {canRegister ? "Create your own account" : "Leave the demo"}
      </Button>
    </section>
  );
}
