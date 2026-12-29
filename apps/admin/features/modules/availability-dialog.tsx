"use client";
import { useState } from "react";
import { type Availability, availabilities } from "../../components/feature-access";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { ApiFailure, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { type Module, useModules, useRefresh } from "./data";

const orders = Object.keys(availabilities) as Availability[];

/** Changes who can have a module (BR-OPS-030). It says what goes with it before the choice is made. */
export function AvailabilityDialog({ module: { key, name, version, availability: current, businesses }, close }: { module: Module; close: () => void }) {
  const [chosen, setChosen] = useState<Availability>();
  const modules = useModules().data ?? [];
  const refresh = useRefresh();
  const toast = useToast();
  const after = new Set<string>([key]);
  // What needs it, directly or through another module, goes with it.
  for (let found = true; found; ) {
    const more = modules.filter((other) => !after.has(other.key) && other.requires.some((each) => after.has(each)));
    for (const other of more) after.add(other.key);
    found = more.length > 0;
  }
  const dependents = modules.filter((other) => other.key !== key && after.has(other.key) && other.availability !== "PLANNED").map((other) => other.name);
  const impact =
    chosen === "PLANNED"
      ? [
          `${plural(businesses, "business loses", "businesses lose")} it now. What they saved is kept.`,
          ...(dependents.length ? [`What needs it goes too: ${dependents.join(", ")}.`] : []),
          "No plan can be published with it.",
        ]
      : chosen && current === "PLANNED"
        ? ["Every business whose plan includes it gets it.", "Plans can be published with it again."]
        : [`${plural(businesses, "business has", "businesses have")} it now.`, "“Planned” hides it from them and stops new plan versions with it. The others only say how finished it is."];
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`Change availability of ${name}`}
      confirmLabel="Change availability"
      danger={chosen === "PLANNED"}
      reason
      impact={[...impact, "Plan versions and feature flags are not edited."]}
      {...(!chosen && { missing: { name: "availability", message: "Choose a different availability." } })}
      onConfirm={async ({ reason }) => {
        try {
          await api("POST", `modules/${key}/availability`, { body: { version, availability: chosen, reason } });
        } catch (error) {
          if (error instanceof ApiFailure && error.status === 409) await refresh();
          throw error;
        }
        void refresh();
        toast(`${name}: ${availabilities[chosen ?? current].label.toLowerCase()}`);
      }}
    >
      <fieldset>
        <legend className="small medium">Availability</legend>
        <div className="radio-cards">
          {orders.map((value) => (
            <label key={value} className="radio-card">
              <input type="radio" name="availability" value={value} checked={(chosen ?? current) === value} onChange={() => setChosen(value === current ? undefined : value)} />
              <span>
                {availabilities[value].label}
                <span className="sub">{value === current ? "Now" : availabilities[value].text}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </ConfirmDialog>
  );
}
