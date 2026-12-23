"use client";
import { automationRunStatuses } from "@folio/contracts/automation";
import { Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Tabs } from "../../components/shared/tabs";
import { Button } from "../../components/ui/button";
import { isRecordId } from "../../lib/record-id";
import { setUrl } from "../../lib/url";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { RoutingRules } from "./routing-rules";
import { ruleColumns, RulesList } from "./rules-list";
import { RunHistory } from "./run-history";

export const automationDescription = "Rules that do routine work for you, such as a call task for every new lead, and who gets new leads.";

const tabs = [
  { id: "rules", label: "Rules" },
  { id: "runs", label: "Run history" },
  { id: "routing", label: "Lead routing" },
] as const;
type Tab = (typeof tabs)[number]["id"];

export function AutomationSkeleton() {
  return (
    <div className="grid min-w-0 gap-5" aria-hidden="true">
      <div className="flex gap-1 border-b border-border-subtle">
        {tabs.map((tab) => (
          <span key={tab.id} className="flex h-10 items-center px-3 text-sm font-medium text-ink-muted">
            {tab.label}
          </span>
        ))}
      </div>
      <TableSkeleton columns={ruleColumns} actions rows={4} />
    </div>
  );
}

/** Settings → Automation: the workspace's rules, and what they did. */
export function AutomationSettings() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const params = useSearchParams();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("automation.manage"));
  const tab: Tab = tabs.find(({ id }) => id === params.get("tab"))?.id ?? "rules";
  const go = (next: Record<string, string>) => {
    const text = new URLSearchParams(Object.entries(next).filter(([, value]) => value)).toString();
    setUrl(text ? `${pathname}?${text}` : pathname);
  };

  if (membership.data && !membership.data.permissions.includes("automation.read")) {
    return (
      <div className="grid max-w-content justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
        <h1 className="m-0 text-base font-semibold text-ink">Page not found</h1>
        <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or you don't have access to this page.</p>
      </div>
    );
  }
  const failed = [membership, settings].find((query) => failureScope(query) === "load");
  const rule = params.get("rule") ?? "";
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        level={2}
        title="Automation"
        description={automationDescription}
        actions={
          canManage &&
          tab !== "routing" && (
            <Button asChild variant="primary">
              <Link href={`/w/${workspaceId}/settings/automation/new`}>
                <Plus aria-hidden="true" />
                New rule
              </Link>
            </Button>
          )
        }
      />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !membership.data || !settings.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading automation" />
          <AutomationSkeleton />
        </div>
      ) : (
        <>
          <Tabs idPrefix="automation" label="Automation" tabs={tabs} value={tab} onChange={(next) => go({ tab: next === "rules" ? "" : next })} />
          <div role="tabpanel" id={`automation-panel-${tab}`} aria-labelledby={`automation-tab-${tab}`} className="min-w-0">
            {tab === "rules" ? (
              <RulesList canManage={canManage} />
            ) : tab === "routing" ? (
              <RoutingRules canManage={membership.data.permissions.includes("routing.manage")} />
            ) : (
              <RunHistory
                zone={settings.data.timezone}
                canManage={canManage}
                filters={{ ruleId: isRecordId(rule) ? rule.toLowerCase() : "", status: automationRunStatuses.find((one) => one === params.get("status")) ?? "" }}
                onFilter={(next) => go({ tab: "runs", rule: next.ruleId, status: next.status })}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
