"use client";
import { Clock, Lock, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { formatDay } from "../engagement/public";
import { useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { exportsOf } from "../data-transfer/public";
import type { Billing } from "./api";
import { useBilling } from "./queries";

const DAY = 86_400_000;
/** How many days ahead the app speaks of the end of a trial and of a smaller plan, and of a lock (BR-BIL-010, BR-BIL-015). */
const TRIAL_DAYS = 7;
const LOCK_DAYS = 3;

interface Notice {
  tone: "info" | "warning" | "danger";
  icon: LucideIcon;
  title: string;
  detail: string;
  /** What an Owner does about it. */
  action: string;
  /** Admins can act on it as well, and the billing page has a part of its own about it. */
  shared?: true;
}

const kept = "After that the workspace is read-only until it's paid. Nothing is deleted.";

function noticeFor(billing: Billing, workspace: { name: string; timezone: string }): Notice | null {
  const near = (at: string | null, days: number) => at !== null && Date.parse(at) - Date.now() <= days * DAY;
  const day = (at: string | null) => (at ? formatDay(at, workspace.timezone) : "");
  switch (billing.state) {
    case "PAUSED":
      return {
        tone: "danger",
        icon: Lock,
        title: `${workspace.name} is read-only`,
        detail: "The subscription is paused and nothing is charged. You can view and export everything. To go on, contact Folio.",
        action: "Open billing",
      };
    case "LOCKED":
      return {
        tone: "danger",
        icon: Lock,
        title: `${workspace.name} is read-only`,
        detail: "You can view and export everything. Changes, web forms and automation are paused until it's paid. Nothing was deleted.",
        action: "Open billing",
      };
    case "PAST_DUE":
      return {
        tone: "warning",
        icon: TriangleAlert,
        title: "The last payment didn't go through",
        detail: `Update the payment method before ${day(billing.graceEndsAt)}. ${kept}`,
        action: "Update payment",
      };
    case "TRIALING":
      if (!near(billing.trialEndsAt, TRIAL_DAYS)) return null;
      return {
        tone: near(billing.trialEndsAt, LOCK_DAYS) ? "warning" : "info",
        icon: Clock,
        title: `The trial ends on ${day(billing.trialEndsAt)}`,
        detail: `Choose a plan before then to keep working without a break. ${kept}`,
        action: "Choose a plan",
      };
    case "CANCELING":
      if (!near(billing.periodEndsAt, LOCK_DAYS)) return null;
      return {
        tone: "warning",
        icon: Clock,
        title: `The subscription ends on ${day(billing.periodEndsAt)}`,
        detail: `It was canceled. ${kept}`,
        action: "Open billing",
      };
    case "ACTIVE": {
      const change = billing.plannedChange;
      if (!change || change.lostModules.length === 0 || !near(change.at, TRIAL_DAYS)) return null;
      const exports = exportsOf(change.lostModules.map(({ key }) => key)).nouns.length > 0;
      const [first, ...others] = change.lostModules;
      return {
        tone: "warning",
        icon: Clock,
        title: `The plan changes to ${change.planName} on ${day(change.at)}`,
        detail: `It doesn’t include ${first?.name}${others.length === 0 ? "" : others.length === 1 ? " and 1 other part" : ` and ${others.length} other parts`} that you have now. Nothing is deleted, but you can’t open these parts after that.${exports ? " Export what you need before then." : ""}`,
        action: exports ? "Export your data" : "Open billing",
        shared: true,
      };
    }
    default:
      return null;
  }
}

/** For members who may not see billing, and for everyone while the details can't be read. */
const readOnly: Notice = {
  tone: "danger",
  icon: Lock,
  title: "This workspace is read-only",
  detail: "You can view everything, but not change it. Nothing was deleted.",
  action: "Open billing",
};

const tones = {
  info: { box: "border-info/30 bg-info-tint", icon: "text-info" },
  warning: { box: "border-warning/30 bg-warning-tint", icon: "text-warning" },
  danger: { box: "border-danger/30 bg-danger-tint", icon: "text-danger" },
};

/**
 * What people should know about the workspace's subscription, above every page: Owners and Admins see each notice, and
 * Owners the way to act on it. Other members learn only that the workspace is read-only.
 */
export function BillingBanner() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const membership = useMembership(workspaceId).data;
  const may = (permission: string) => Boolean(membership?.billingEnabled && membership.permissions.includes(permission));
  const billing = useBilling(workspaceId, may("billing.read")).data;
  const settings = useWorkspaceSettings(workspaceId).data;
  const page = `/w/${workspaceId}/settings/billing`;

  const notice = billing && settings ? noticeFor(billing, settings) : membership?.readOnly ? readOnly : null;
  if (!notice || (notice.shared && pathname === page)) return null;
  const { box, icon } = tones[notice.tone];
  const Icon = notice.icon;
  const owner = may("billing.manage");
  return (
    <section
      aria-label="Billing notice"
      className={cn("mb-6 flex max-w-work flex-wrap items-center gap-x-4 gap-y-3 rounded-surface border px-4 py-3 text-sm", box)}
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
        <Icon className={cn("mt-0.5 size-4 shrink-0", icon)} aria-hidden="true" />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{notice.title}</span>
          <span className="text-ink-muted">
            {notice.detail}
            {!owner && !notice.shared && billing?.state !== "PAUSED" && " An Owner can take care of it in Billing."}
          </span>
        </div>
      </div>
      {(owner || notice.shared) && pathname !== page && (
        <Button size="sm" asChild>
          <Link href={page}>{notice.action}</Link>
        </Button>
      )}
    </section>
  );
}
