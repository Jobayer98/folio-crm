import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { ExportLists, exportsOf } from "../data-transfer/public";
import type { BillingModule } from "./api";
import { listed } from "./labels";

/** Which parts another plan does not have, and the way to export their lists while they are still open (BR-BIL-015). */
export function LostModules({ workspaceId, planName, modules, title, before }: { workspaceId: string; planName: string; modules: readonly BillingModule[]; title: ReactNode; before: string }) {
  const keys = modules.map(({ key }) => key);
  const { nouns, all } = exportsOf(keys);
  return (
    <section aria-labelledby="billing-lost" className="grid min-w-0 gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
      <div className="flex min-w-0 items-start gap-3">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          <h3 id="billing-lost" className="m-0 text-sm font-medium text-ink">
            {title}
          </h3>
          <p id="billing-lost-modules" className="m-0 text-ink">
            {planName} doesn’t include:
          </p>
          <ul aria-labelledby="billing-lost-modules" className="m-0 grid list-disc gap-x-6 gap-y-0.5 pl-5 text-ink md:grid-cols-2">
            {modules.map(({ key, name }) => (
              <li key={key}>{name}</li>
            ))}
          </ul>
          <p className="m-0 text-ink-muted">
            Nothing is deleted, but you can’t open or export these parts until your plan includes them again.{" "}
            {nouns.length > 0
              ? `If you need your ${listed(nouns)} as files, export them ${before}. Archived records are included.${all ? "" : " The other parts have no export."}`
              : "They have no export."}
          </p>
        </div>
      </div>
      {nouns.length > 0 && <ExportLists workspaceId={workspaceId} modules={keys} />}
    </section>
  );
}
