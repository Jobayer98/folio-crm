"use client";
import { ArrowRight, Ban, CirclePlay, History, Repeat } from "lucide-react";
import { useState } from "react";
import { subscriptionStates } from "../../components/business-status";
import { ConfirmDialog, type MenuEntry, useToast } from "../../components/overlays";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useSession } from "../shell/public";
import { useRequestAccess } from "../support/public";
import { categories, useRefresh } from "./data";

/** A business as the list or its own page knows it. */
type Subject = Pick<Schema["OperatorBusinessSummary"], "id" | "name" | "status" | "members" | "subscription" | "version"> & { suspension?: Schema["OperatorBusiness"]["suspension"] };
const isSuspended = ({ status, suspension }: Subject) => status === "SUSPENDED" || Boolean(suspension);

/** What may be done to a business now, as menu entries, and the dialog of what was chosen. */
export function useBusinessActions() {
  const { can } = useSession();
  const access = useRequestAccess();
  const [chosen, setChosen] = useState<{ action: "suspend" | "reactivate"; business: Subject }>();
  const entries = (business: Subject): Array<Exclude<MenuEntry, "separator">> => {
    if (!can("businesses.suspend")) return [];
    if (isSuspended(business)) return [{ label: "Reactivate business", icon: CirclePlay, onSelect: () => setChosen({ action: "reactivate", business }) }];
    // Nobody can open one that waits for its erasure anyway.
    if (business.status === "ERASING") return [];
    return [{ label: "Suspend business", icon: Ban, danger: true, onSelect: () => setChosen({ action: "suspend", business }) }];
  };
  const menu = (business: Subject): MenuEntry[] => {
    const own = entries(business);
    const ask = access.entry({ business });
    return [
      { label: "View details", icon: ArrowRight, href: `/businesses/${business.id}` },
      { label: "Review activity", icon: History, href: `/businesses/${business.id}/activity` },
      ...(business.subscription && can("subscriptions.view") ? [{ label: "Manage subscription", icon: Repeat, href: `/subscriptions/${business.id}` }] : []),
      ...(ask ? [ask] : []),
      ...(own.length ? (["separator", ...own] as const) : []),
    ];
  };
  const close = () => setChosen(undefined);
  const dialog = !chosen ? null : chosen.action === "suspend" ? <SuspendDialog business={chosen.business} close={close} /> : <ReactivateDialog business={chosen.business} close={close} />;
  return { entries, askForAccess: access.entry, menu, dialog: dialog ?? access.dialog };
}

/** Sends the change. After a conflict the new state is fetched before the refusal shows, so the next try does not repeat it. */
function useChange({ id, version }: Subject) {
  const refresh = useRefresh();
  return async (path: "suspend" | "reactivate", body: Record<string, unknown>) => {
    try {
      await api<Schema["OperatorBusinessResponse"]>("POST", `businesses/${id}/${path}`, { body: { version, ...body } });
      void refresh();
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 409) await refresh();
      throw error;
    }
  };
}

function SuspendDialog({ business, close }: { business: Subject; close: () => void }) {
  const change = useChange(business);
  const toast = useToast();
  const { name, members, subscription } = business;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Suspend ${name}?`}
      confirmLabel="Suspend business"
      danger
      impact={[
        `${plural(members, "member")} ${members === 1 ? "loses" : "lose"} access to the workspace from the next click on. They stay signed in and see that it is suspended.`,
        "Automations, reminders, outgoing email, forms and API keys stop. Nothing is deleted.",
        "Its Owner can still pay, export the data and erase the workspace.",
        subscription ? `The subscription stays “${subscriptionStates[subscription].label}” and keeps billing until it is changed separately.` : "It has no subscription.",
      ]}
      categories={Object.entries(categories).map(([value, label]) => ({ value, label }))}
      reason
      reasonLabel="What happened, and what would let the business back in"
      type={name}
      onConfirm={async ({ category, reason, typed }) => {
        await change("suspend", { category, reason, confirmName: typed });
        toast(`${name} suspended`, { detail: "The subscription was not changed." });
      }}
    />
  );
}

function ReactivateDialog({ business, close }: { business: Subject; close: () => void }) {
  const change = useChange(business);
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Reactivate ${business.name}?`}
      confirmLabel="Reactivate business"
      impact={[
        "Members can open the workspace again at once.",
        "Automations and reminders go on. Reminders and emails that were due meanwhile are not sent late.",
        "The subscription and open invoices are unchanged.",
      ]}
      reason
      reasonLabel="Why access is being restored"
      onConfirm={async ({ reason }) => {
        await change("reactivate", { reason });
        toast(`${business.name} reactivated`);
      }}
    />
  );
}
