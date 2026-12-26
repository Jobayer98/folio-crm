"use client";
import { Archive, ArrowRight, History, Pencil, Rocket, Trash2 } from "lucide-react";

import { type ReactNode, useState } from "react";
import { ConfirmDialog, Dialog, type MenuEntry, useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, LinkButton, Loading, Skeleton } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useSession } from "../shell/public";
import { type Catalogue, ChangeList, type Plan, type PlanDetail, type PlanIssue, useCatalogue, usePlan, useRefresh, useSummary } from "./data";

type Subject = Pick<Plan, "code" | "name" | "status" | "number" | "draftNumber" | "isDefault" | "version" | "subscribers">;
type Action = "publish" | "discard" | "archive";
export const editLabel = ({ number, draftNumber }: Pick<Plan, "number" | "draftNumber">) => (draftNumber ? `Edit draft v${draftNumber}` : `New draft from v${number}`);
/** What discarding the draft removes for good: the plan too, if nothing of it was ever published. */
const isNew = ({ status }: Pick<Plan, "status">) => status === "DRAFT";

/** What may be done to a plan now, as menu entries, and the dialog of what was chosen. `onGone` runs when the plan itself was deleted. */
export function usePlanActions({ onGone, onPublished, onDiscarded }: { onGone?: () => void; onPublished?: () => void; onDiscarded?: () => void } = {}) {
  const { can } = useSession();
  const [chosen, setChosen] = useState<{ action: Action; plan: Subject }>();
  const open = (action: Action, plan: Subject) => setChosen({ action, plan });
  const allowed = (action: Action, plan: Subject): boolean => {
    if (action === "publish") return can("plans.publish") && plan.draftNumber !== null;
    if (action === "discard") return can("plans.manage") && plan.draftNumber !== null;
    return can("plans.publish") && plan.status === "ACTIVE" && !plan.isDefault;
  };
  const menu = (plan: Subject): MenuEntry[] => {
    const risky: MenuEntry[] = [
      ...(allowed("discard", plan) ? [{ label: isNew(plan) ? "Delete plan" : "Discard draft", icon: Trash2, danger: true, onSelect: () => open("discard", plan) }] : []),
      ...(allowed("archive", plan) ? [{ label: "Archive plan", icon: Archive, danger: true, onSelect: () => open("archive", plan) }] : []),
    ];
    return [
      { label: "View plan", icon: ArrowRight, href: `/plans/${plan.code}` },
      { label: "Version history", icon: History, href: `/plans/${plan.code}/versions` },
      ...(can("plans.manage") && plan.status !== "ARCHIVED" ? [{ label: editLabel(plan), icon: Pencil, href: `/plans/${plan.code}/edit` }] : []),
      ...(allowed("publish", plan) ? [{ label: `Publish v${plan.draftNumber}`, icon: Rocket, onSelect: () => open("publish", plan) }] : []),
      ...(risky.length > 0 ? (["separator", ...risky] as const) : []),
    ];
  };
  const close = () => setChosen(undefined);
  let dialog: ReactNode = null;
  if (chosen?.action === "publish") dialog = <PublishDialog code={chosen.plan.code} close={close} {...(onPublished && { onPublished })} />;
  if (chosen?.action === "discard") dialog = <DiscardDialog plan={chosen.plan} close={close} onDone={(gone) => (gone ? onGone?.() : onDiscarded?.())} />;
  if (chosen?.action === "archive") dialog = <ArchiveDialog plan={chosen.plan} close={close} />;
  return { open, allowed, menu, dialog };
}

/** Sends the change. After a conflict the new state is fetched before the refusal shows, so the next try does not repeat it. */
function useChange() {
  const refresh = useRefresh();
  return async <T,>({ code, version }: Pick<Plan, "code" | "version">, path: string, body: Record<string, unknown> = {}): Promise<T> => {
    try {
      const answer = await api<T>("POST", `plans/${encodeURIComponent(code)}/${path}`, { body: { version, ...body } });
      void refresh();
      return answer;
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 409) await refresh();
      throw error;
    }
  };
}

function PublishDialog({ code, close, onPublished }: { code: string; close: () => void; onPublished?: () => void }) {
  const plan = usePlan(code);
  const catalogue = useCatalogue();
  const summary = useSummary();
  const failed = [plan, catalogue, summary].find((query) => query.isError && !query.data);
  if (plan.data?.draft && catalogue.data && summary.data) {
    return <PublishForm plan={plan.data} draft={plan.data.draft} catalogue={catalogue.data} payments={summary.data.data.payments} close={close} {...(onPublished && { onPublished })} />;
  }
  return (
    <Dialog open onOpenChange={close} title="Publish draft">
      <div className="modal-body">
        {failed ? (
          <ErrorState error={failed.error} onRetry={() => failed.refetch()} retrying={failed.isFetching} />
        ) : plan.data ? (
          <Callout tone="neutral">This plan has no draft any more.</Callout>
        ) : (
          <Loading>
            {[70, 90, 55].map((width) => (
              <Skeleton key={width} width={`${width}%`} />
            ))}
          </Loading>
        )}
      </div>
    </Dialog>
  );
}

const paymentLines: Record<Schema["OperatorPlanCounts"]["payments"], string> = {
  LIVE: "Its prices are created at Stripe, and customers are charged real money for it.",
  TEST: "Its prices are created in Stripe's test mode. Nobody is charged real money.",
  OFF: "This server has no Stripe keys, so nobody can buy it yet. Its prices are created once the keys are there.",
};

function PublishForm({ plan, draft, catalogue, payments, close, onPublished }: { plan: PlanDetail; draft: NonNullable<PlanDetail["draft"]>; catalogue: Catalogue; payments: Schema["OperatorPlanCounts"]["payments"]; close: () => void; onPublished?: () => void }) {
  const change = useChange();
  const toast = useToast();
  const { contents, issues, changes } = draft;
  const title = `Publish ${contents.name} v${contents.number}?`;
  if (issues.errors.length > 0) {
    return (
      <Dialog open onOpenChange={close} title={`${contents.name} v${contents.number} can't be published yet`}>
        <div className="modal-body">
          <Callout tone="danger">
            <strong>{plural(issues.errors.length, "error")} to fix first</strong>
            <Issues issues={issues.errors} />
          </Callout>
        </div>
        <footer className="modal-foot">
          <Button onClick={close}>Close</Button>
          <LinkButton variant="primary" href={`/plans/${plan.code}/edit`} onClick={close}>
            Open the editor
          </LinkButton>
        </footer>
      </Dialog>
    );
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={title}
      confirmLabel={`Publish v${contents.number}`}
      impact={[
        plan.published ? `New subscribers get v${contents.number} instead of v${plan.published.number}.` : "Customers can choose the plan from now on.",
        ...(plan.subscribers > 0 ? [`${plural(plan.subscribers, "business keeps", "businesses keep")} the version and price they have.`] : []),
        paymentLines[payments],
        "A published version can't be changed. A later change needs a new version.",
      ]}
      type={contents.name}
      onConfirm={async ({ typed }) => {
        await change(plan, "publish", { confirmName: typed });
        toast(`${contents.name} v${contents.number} published`);
        onPublished?.();
      }}
    >
      {issues.warnings.length > 0 && (
        <Callout tone="neutral">
          <strong>Worth a second look</strong>
          <Issues issues={issues.warnings} />
        </Callout>
      )}
      {plan.published && (
        <section className="stack-sm" aria-label="Changes">
          <h3 className="small medium">
            Changes from v{plan.published.number}
          </h3>
          {changes.length > 0 ? <ChangeList changes={changes} catalogue={catalogue} currency={plan.currency} /> : <p className="small muted">Nothing but the note.</p>}
        </section>
      )}
    </ConfirmDialog>
  );
}
const Issues = ({ issues }: { issues: readonly PlanIssue[] }) => (
  <ul>
    {issues.map(({ field, message }) => (
      <li key={`${field}-${message}`}>{message}</li>
    ))}
  </ul>
);

function DiscardDialog({ plan, close, onDone }: { plan: Subject; close: () => void; onDone: (gone: boolean) => void }) {
  const change = useChange();
  const toast = useToast();
  const whole = isNew(plan);
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={whole ? `Delete ${plan.name}?` : `Discard draft v${plan.draftNumber} of ${plan.name}?`}
      confirmLabel={whole ? "Delete plan" : "Discard draft"}
      danger
      impact={whole ? ["The plan was never published, so it is deleted with its draft."] : ["Everything in the draft is lost.", `Version ${plan.number} stays as it is.`]}
      onConfirm={async () => {
        const { data } = await change<Schema["OperatorPlanDiscardedResponse"]>(plan, "discard-draft");
        toast(data.planDeleted ? `${plan.name} deleted` : "Draft discarded");
        onDone(data.planDeleted);
      }}
    />
  );
}

function ArchiveDialog({ plan, close }: { plan: Subject; close: () => void }) {
  const change = useChange();
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Archive ${plan.name}?`}
      confirmLabel="Archive plan"
      danger
      impact={[
        "Nobody can choose the plan any more. This can't be undone.",
        plan.subscribers > 0 ? `${plural(plan.subscribers, "business keeps", "businesses keep")} it, at the same price, until someone changes their plan.` : "Nobody has it now.",
        ...(plan.draftNumber ? [`Draft v${plan.draftNumber} is discarded.`] : []),
      ]}
      reason
      reasonLabel="Why it is no longer sold"
      onConfirm={async ({ reason }) => {
        await change(plan, "archive", { reason });
        toast(`${plan.name} archived`);
      }}
    />
  );
}

