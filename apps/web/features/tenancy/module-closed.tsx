import Link from "next/link";
import { Button } from "../../components/ui/button";
import type { Schema } from "./api";

/**
 * What stands at the address of a page whose module the workspace doesn't have. One text for a plan without it and for
 * a module Folio withdrew: which of the two it is, is not the browser's to say.
 */
export function ModuleClosed({ workspaceId, membership }: { workspaceId: string; membership: Schema["MyMembership"] }) {
  const seesPlan = membership.billingEnabled && membership.permissions.includes("billing.read");
  return (
    <section className="grid justify-items-center gap-4 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <div className="grid max-w-md gap-2">
        <h1 className="m-0 text-base font-semibold text-ink">This isn't part of your plan</h1>
        <p className="m-0 text-sm text-ink-muted">
          Your workspace doesn't have this feature at the moment. Anything you saved with it before is kept.
          {!seesPlan && " An Owner or Admin of your workspace can tell you more."}
        </p>
      </div>
      <Button variant={seesPlan ? "primary" : "secondary"} asChild>
        <Link href={seesPlan ? `/w/${workspaceId}/settings/billing` : `/w/${workspaceId}`}>{seesPlan ? "See your plan" : "Go to Home"}</Link>
      </Button>
    </section>
  );
}
