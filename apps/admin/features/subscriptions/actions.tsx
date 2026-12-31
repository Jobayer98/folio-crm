"use client";
import { operatorTrialDays } from "@folio/contracts/operator-console";
import { ArrowRight, ArrowUpDown, Building2, CirclePlay, CircleX, Hourglass, Pause, Undo2 } from "lucide-react";
import { useState } from "react";
import { SelectField } from "../../components/fields";
import { ConfirmDialog, type MenuEntry } from "../../components/overlays";
import { date } from "../../lib/format";
import { useSession } from "../shell/public";
import { ChangePlanDialog } from "./change-plan";
import { useCommand, useOutcome } from "./command";
import { type Subscription, categories, planText } from "./data";

type Action = Subscription["actions"][number];
type Dialogs = "change" | "remove" | "trial" | "pause" | "resume" | "cancel" | "keep";
interface DialogProps {
  subscription: Subscription;
  close: () => void;
}

/** What may be done with a subscription now, as menu entries, and the dialog of what was chosen. */
export function useSubscriptionActions() {
  const { can } = useSession();
  const [chosen, setChosen] = useState<{ dialog: Dialogs; subscription: Subscription }>();
  const manage = can("subscriptions.manage");
  const entries = (subscription: Subscription): Array<Exclude<MenuEntry, "separator">> => {
    if (!manage) return [];
    const { status, actions } = subscription;
    const ended = status === "CANCELED" || status === "EXPIRED";
    const all: ReadonlyArray<{ on: readonly Action[]; dialog: Dialogs } & Exclude<MenuEntry, "separator">> = [
      { on: ["CHANGE_PLAN"], dialog: "change", label: ended ? "Start new subscription" : "Change plan", icon: ArrowUpDown },
      { on: ["REMOVE_CHANGE"], dialog: "remove", label: "Remove planned change", icon: Undo2 },
      { on: ["EXTEND_TRIAL"], dialog: "trial", label: ended ? "Reopen trial" : "Extend trial", icon: Hourglass },
      { on: ["PAUSE"], dialog: "pause", label: "Pause", icon: Pause },
      { on: ["RESUME"], dialog: "resume", label: "Resume", icon: CirclePlay },
      { on: ["KEEP"], dialog: "keep", label: "Keep subscription", icon: Undo2 },
      { on: ["CANCEL_AT_END", "CANCEL_NOW"], dialog: "cancel", label: "Cancel subscription", icon: CircleX, danger: true },
    ];
    return all.flatMap(({ on, dialog, ...entry }) => (on.some((action) => actions.includes(action)) ? [{ ...entry, onSelect: () => setChosen({ dialog, subscription }) }] : []));
  };
  const menu = (subscription: Subscription): MenuEntry[] => {
    const own = entries(subscription);
    return [
      { label: "View subscription", icon: ArrowRight, href: `/subscriptions/${subscription.businessId}` },
      ...(can("businesses.view") ? [{ label: "View business", icon: Building2, href: `/businesses/${subscription.businessId}` }] : []),
      ...(own.length ? (["separator", ...own] as const) : []),
    ];
  };
  const open = (dialog: Dialogs, subscription: Subscription) => setChosen({ dialog, subscription });
  const Chosen = chosen && dialogs[chosen.dialog];
  const dialog = Chosen && <Chosen subscription={chosen.subscription} close={() => setChosen(undefined)} />;
  return { manage, entries, menu, open, dialog };
}

function RemoveDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title="Remove the planned change?"
      confirmLabel="Remove change"
      impact={[`${subscription.businessName} stays on ${planText(subscription)} and renews as before.`, "Nothing is charged or refunded."]}
      onConfirm={async () => tell(await send("remove-planned-change"), "Planned change removed", `${subscription.businessName} stays on ${planText(subscription)}.`)}
    />
  );
}

function TrialDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const [days, setDays] = useState("7");
  const { status, businessName, nextAt } = subscription;
  const expired = status === "EXPIRED";
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={expired ? `Reopen the trial of ${businessName}?` : `Extend the trial of ${businessName}?`}
      confirmLabel={expired ? "Reopen trial" : "Extend trial"}
      impact={
        expired
          ? ["The trial starts again today for the days you choose.", "The business can make changes again at once.", "Nothing is charged."]
          : [`The days are added to the end of the trial${nextAt ? `, now ${date(nextAt)}` : ""}.`, "Nothing is charged."]
      }
      reason
      reasonLabel="Why the trial gets more time"
      onConfirm={async ({ reason }) => {
        const after = await send("trial", { days: Number(days), reason });
        tell(after, expired ? "Trial reopened" : "Trial extended", after.nextAt ? `It ends on ${date(after.nextAt)}.` : undefined);
      }}
    >
      <SelectField label="Extra time" name="days" required value={days} onChange={({ target }) => setDays(target.value)}>
        {operatorTrialDays.map((each) => (
          <option key={each} value={each}>
            {each} days
          </option>
        ))}
      </SelectField>
    </ConfirmDialog>
  );
}

function PauseDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const { businessName, actions } = subscription;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Pause the subscription of ${businessName}?`}
      confirmLabel="Pause subscription"
      impact={[
        "Nothing is charged while it is paused.",
        "The business is read-only from now on. Members can sign in, view and export everything.",
        "The rest of the paid period is not credited. To give money back, refund the payment under Billing.",
        ...(actions.includes("REMOVE_CHANGE") ? ["The planned change of the plan is removed."] : []),
      ]}
      reason
      onConfirm={async ({ reason }) => tell(await send("pause", { reason }), "Subscription paused", `${businessName} is read-only until it is resumed.`)}
    />
  );
}

function ResumeDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const { businessName, interval } = subscription;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Resume the subscription of ${businessName}?`}
      confirmLabel="Resume subscription"
      impact={[
        `A new ${interval === "YEAR" ? "year" : "month"} starts today, and the business can make changes again.`,
        `If the paid period is over, the new ${interval === "YEAR" ? "year" : "month"} is charged now to the saved payment method. If that fails, the subscription stays paused.`,
        "If the paid period still runs, only the added days are charged, on the next invoice.",
      ]}
      reason
      onConfirm={async ({ reason }) => {
        const after = await send("resume", { reason });
        tell(after, "Subscription resumed", after.nextAt ? `It renews on ${date(after.nextAt)}.` : undefined);
      }}
    />
  );
}

function CancelDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const { businessName, actions, status, nextAt } = subscription;
  const canWait = actions.includes("CANCEL_AT_END");
  const [when, setWhen] = useState<"PERIOD_END" | "NOW">(canWait ? "PERIOD_END" : "NOW");
  const now = when === "NOW";
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Cancel the subscription of ${businessName}?`}
      confirmLabel="Cancel subscription"
      danger
      impact={[
        now ? "The business is read-only from now on, and nothing is refunded. This cannot be undone." : `Everything works until ${nextAt ? date(nextAt) : "the end of the period"}. Until then the cancellation can be undone.`,
        ...(status === "PAST_DUE" ? ["Invoices that are still open stay open. Stripe no longer tries to collect them."] : []),
        "The business stays open and its data is kept.",
      ]}
      categories={Object.entries(categories).map(([value, label]) => ({ value, label }))}
      reason
      onConfirm={async ({ category, reason }) => {
        const after = await send("cancel", { when, category, reason });
        tell(after, now ? "Subscription canceled" : "Cancellation planned", now ? `${businessName} is read-only.` : after.nextAt ? `It ends on ${date(after.nextAt)}.` : undefined);
      }}
    >
      {canWait && (
        <fieldset>
          <legend>
            When
            <span className="req" aria-hidden="true">
              *
            </span>
          </legend>
          <div className="radio-cards">
            {(
              [
                ["PERIOD_END", "At the end of the period", nextAt ? date(nextAt) : "Can be undone"],
                ["NOW", "Now", "Cannot be undone"],
              ] as const
            ).map(([value, label, text]) => (
              <label key={value} className="radio-card">
                <input type="radio" name="when" value={value} checked={when === value} onChange={() => setWhen(value)} />
                <span>
                  {label}
                  <span className="sub">{text}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </ConfirmDialog>
  );
}

function KeepDialog({ subscription, close }: DialogProps) {
  const send = useCommand(subscription);
  const tell = useOutcome();
  const { businessName, nextAt } = subscription;
  const on = nextAt ? ` on ${date(nextAt)}` : "";
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Keep the subscription of ${businessName}?`}
      confirmLabel="Keep subscription"
      impact={[`The planned cancellation is removed, and the subscription renews${on}.`, "Nothing is charged before that."]}
      onConfirm={async () => tell(await send("keep"), "Subscription kept", `It renews${on}.`)}
    />
  );
}

const dialogs = { change: ChangePlanDialog, remove: RemoveDialog, trial: TrialDialog, pause: PauseDialog, resume: ResumeDialog, cancel: CancelDialog, keep: KeepDialog };
