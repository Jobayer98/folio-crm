"use client";
import { ChevronLeft, ChevronRight, CircleCheck, Ellipsis, Plus, Target } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Person } from "../../components/shared/person";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { zonedDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useTeams, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { SalesTarget } from "./api";
import { useTargets } from "./queries";
import { EditTargetDialog, RemoveTargetDialog, SetTargetDialog } from "./target-dialogs";
import { metricLabel, targetAmount, targetProgress, targetsPage } from "./target-labels";
import { periodDays, periodKind, periodLabel, periodOfDay, periodSpan, readTargetPeriod, stepPeriod, switchKind } from "./target-period";
import { TargetsSkeleton, TargetsToolbarSkeleton } from "./targets-skeleton";

const card = "rounded-surface border border-border-subtle bg-surface";
type Action = "edit" | "remove";

/** Targets of one quarter or month with what was won so far; Owners, Admins and Managers of a team set them. */
export function Targets() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const params = useSearchParams();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const teams = useTeams(workspaceId);
  const me = membership.data;
  const allowed = Boolean(me?.permissions.includes("deals.read"));
  const mayManage = Boolean(me?.permissions.includes("targets.manage"));
  // A Manager sets targets only through a team they manage.
  const leads = teams.data?.some((team) => team.members.some((one) => one.membershipId === me?.membershipId && one.isManager));
  const canSet = mayManage && (me?.role !== "MANAGER" || Boolean(leads));

  const today = settings.data ? zonedDay(new Date(), settings.data.timezone) : null;
  const period = today && readTargetPeriod(params.get("period"), today);
  const targets = useTargets(workspaceId, period ?? "", Boolean(period) && allowed && Boolean(me?.modules.includes("sales_operations")));
  const currency = settings.data?.currency ?? "";

  const [setting, setSetting] = useState(false);
  const [chosen, setChosen] = useState<{ target: SalesTarget; action: Action } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const setButton = useRef<HTMLButtonElement>(null);
  // What opened a row's dialog: focus goes back to it, or to "Set target" once the row is gone.
  const opener = useRef<HTMLElement | null>(null);

  if (me && !allowed) return <HiddenPage />;

  const go = (next: string | null) => {
    if (next && today) setUrl(next === periodOfDay("quarter", today) ? pathname : `${pathname}?period=${next}`);
  };
  const blocking = [membership, settings, targets].find((query) => failureScope(query) === "load");
  const refresh = [settings, targets].find((query) => failureScope(query) === "refresh");
  const rows = targets.data?.targets;
  const over = Boolean(period && today && periodDays(period).to < today);
  const showMenus = Boolean(rows?.some((target) => target.manageable));

  const rowMenu = (target: SalesTarget) => {
    const choose = (action: Action) => () => {
      // Of the table's and the phone list's buttons, the one on screen.
      opener.current = [...document.querySelectorAll<HTMLButtonElement>(`[data-target-menu="${target.id}"]`)].find((button) => button.offsetParent !== null) ?? null;
      setChosen({ target, action });
    };
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Actions for ${target.subjectName}, ${metricLabel[target.metric].toLowerCase()}`}
            data-target-menu={target.id}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={choose("edit")}>Change target…</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-danger" onSelect={choose("remove")}>
            Remove…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };
  const who = (target: SalesTarget) =>
    target.subjectType === "TEAM" ? (
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink [overflow-wrap:anywhere]">{target.subjectName}</span>
        <Badge>Team</Badge>
      </span>
    ) : (
      <Person name={target.subjectId === me?.membershipId ? `${target.subjectName} (you)` : target.subjectName} />
    );

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={targetsPage.title}
        description={targetsPage.description}
        actions={
          canSet &&
          period && (
            <Button ref={setButton} variant="primary" onClick={() => setSetting(true)}>
              <Plus aria-hidden="true" />
              Set target
            </Button>
          )
        }
      />

      {period && today ? (
        <PeriodToolbar period={period} today={today} onPeriod={go} />
      ) : (
        !blocking && (
          <div aria-hidden="true">
            <TargetsToolbarSkeleton />
          </div>
        )
      )}

      {!blocking && refresh && <RefreshFailure requestId={failureReference(refresh.error)} onRetry={() => void refresh.refetch()} />}
      {blocking ? (
        <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
      ) : !rows || !period || !me ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading targets" />
          <TargetsSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <div className={cn(card, "grid justify-items-center gap-2 px-6 py-10 text-center")}>
          <Target className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold text-ink">No targets for {periodLabel(period)}</h2>
          <p className="m-0 max-w-md text-sm text-ink-muted">
            {canSet
              ? "Set how much a member or a team should win, and follow here how far along they are."
              : mayManage
                ? "You can set targets once an Owner or Admin makes you the manager of a team."
                : "Your target appears here once an Owner, an Admin or your team's manager sets it."}
          </p>
          {canSet && (
            <Button className="mt-2" onClick={() => setSetting(true)}>
              Set target
            </Button>
          )}
        </div>
      ) : (
        <>
          <section aria-label="Targets" className={cn(card, "hidden min-w-0 md:block")}>
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    {targetsPage.columns[0]}
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    {targetsPage.columns[1]}
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    {over ? "Won" : targetsPage.columns[2]}
                  </th>
                  <th scope="col" className="w-2/5 px-4 py-2.5 font-medium">
                    {targetsPage.columns[3]}
                  </th>
                  {showMenus && (
                    <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((target) => (
                  <tr key={target.id} className="align-middle [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="px-4 py-3">{who(target)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span className="block whitespace-nowrap">{targetAmount(target.metric, target.amount, currency)}</span>
                      <span className="block text-xs text-ink-muted">{metricLabel[target.metric]}</span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{targetAmount(target.metric, target.attained, currency)}</td>
                    <td className="px-4 py-3">
                      <ProgressBar target={target} currency={currency} over={over} />
                    </td>
                    {showMenus && <td className="px-2 py-2">{target.manageable && rowMenu(target)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul aria-label="Targets" className={cn(card, "m-0 grid list-none overflow-hidden p-0 md:hidden")}>
            {rows.map((target) => (
              <li key={target.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 gap-2 text-sm">
                  {who(target)}
                  <span className="text-ink-muted [overflow-wrap:anywhere]">
                    <span className="font-medium text-ink tabular-nums">{targetAmount(target.metric, target.attained, currency)}</span> won, target{" "}
                    <span className="tabular-nums">{targetAmount(target.metric, target.amount, currency)}</span>
                  </span>
                  <ProgressBar target={target} currency={currency} over={over} />
                </div>
                {target.manageable && rowMenu(target)}
              </li>
            ))}
          </ul>
        </>
      )}

      {setting && period && today && (
        <SetTargetDialog
          workspaceId={workspaceId}
          currency={currency}
          period={period}
          today={today}
          onClose={() => setSetting(false)}
          onSaved={(saved) => {
            go(saved.period);
            setToast(`Target set for ${saved.subjectName}, ${periodLabel(saved.period)}.`);
          }}
          returnFocusTo={setButton}
        />
      )}
      {chosen?.action === "edit" && (
        <EditTargetDialog
          workspaceId={workspaceId}
          currency={currency}
          target={chosen.target}
          onClose={() => setChosen(null)}
          onSaved={() => setToast("Target changed.")}
          returnFocusTo={opener}
        />
      )}
      {chosen?.action === "remove" && (
        <RemoveTargetDialog
          workspaceId={workspaceId}
          currency={currency}
          target={chosen.target}
          onClose={() => setChosen(null)}
          onRemoved={() => {
            opener.current = setButton.current;
            setChosen(null);
            setToast("Target removed.");
          }}
          returnFocusTo={opener}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** Quarter or month, and steps to the ones before and after. */
function PeriodToolbar({ period, today, onPeriod }: { period: string; today: string; onPeriod: (period: string | null) => void }) {
  const kind = periodKind(period);
  const current = periodOfDay(kind, today);
  const [before, after] = [stepPeriod(period, -1), stepPeriod(period, 1)];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <fieldset className="segmented">
        <legend className="sr-only">Length of the period</legend>
        {targetsPage.kinds.map(({ value, label }) => (
          <button key={value} type="button" className="segmented-item" aria-pressed={kind === value} onClick={() => kind !== value && onPeriod(switchKind(period, value, today))}>
            {label}
          </button>
        ))}
      </fieldset>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" aria-label={`Previous ${kind}`} disabled={!before} onClick={() => onPeriod(before)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span aria-live="polite" className="grid min-w-40 justify-items-center">
          <span className="text-sm font-medium text-ink">{periodLabel(period)}</span>
          <span className="text-xs text-ink-muted">{periodSpan(period)}</span>
        </span>
        <Button size="icon" variant="ghost" aria-label={`Next ${kind}`} disabled={!after} onClick={() => onPeriod(after)}>
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      {period !== current && <Button onClick={() => onPeriod(current)}>This {kind}</Button>}
    </div>
  );
}

/** The bar only repeats what the text above it says. */
function ProgressBar({ target, currency, over }: { target: SalesTarget; currency: string; over: boolean }) {
  const { percent, fill, reached, rest } = targetProgress(target, currency, over);
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
        <span className="font-medium text-ink tabular-nums">{percent}</span>
        <span className={cn("inline-flex items-center gap-1 tabular-nums", reached ? "text-success" : "text-ink-muted")}>
          {reached && <CircleCheck className="size-3.5" aria-hidden="true" />}
          {rest}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${target.subjectName}, ${metricLabel[target.metric].toLowerCase()}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(fill)}
        aria-valuetext={`${percent} of the target, ${rest.toLowerCase()}`}
        className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
      >
        <div className={cn("h-full rounded-full", reached ? "bg-success" : "bg-action")} style={{ width: `${fill}%` }} />
      </div>
    </div>
  );
}
