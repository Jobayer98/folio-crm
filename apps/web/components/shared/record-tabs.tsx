"use client";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { Tabs } from "./tabs";

const items = [
  { id: "activity", label: "Activity" },
  { id: "emails", label: "Emails" },
] as const;

const EmailTo = createContext<string>("");
/** The email address of the record whose page this is; empty when it has none. */
export const useRecordEmail = () => useContext(EmailTo);

/**
 * The main column of a record page: its activity and its emails, as tabs. The emails come from the route, so the
 * record's own feature needs no knowledge of them. They load when their tab is first opened and then stay. With only one
 * of the two there are no tabs.
 */
export function RecordTabs({ activity, emails, email }: { activity?: ReactNode; emails?: ReactNode; email?: string | null | undefined }) {
  const [tab, setTab] = useState<(typeof items)[number]["id"]>("activity");
  const [opened, setOpened] = useState(false);
  const address = useMemo(() => email ?? "", [email]);
  if (!emails) return activity;
  if (!activity) return <EmailTo value={address}>{emails}</EmailTo>;
  return (
    <div className="grid min-w-0 gap-4">
      <Tabs
        idPrefix="record"
        label="Activity and emails"
        tabs={items}
        value={tab}
        onChange={(next) => {
          setTab(next);
          if (next === "emails") setOpened(true);
        }}
      />
      <div role="tabpanel" id="record-panel-activity" aria-labelledby="record-tab-activity" hidden={tab !== "activity"} className="min-w-0">
        {activity}
      </div>
      <div role="tabpanel" id="record-panel-emails" aria-labelledby="record-tab-emails" hidden={tab !== "emails"} className="min-w-0">
        {opened && <EmailTo value={address}>{emails}</EmailTo>}
      </div>
    </div>
  );
}

/** The same column before the record is known: the tabs in their place, above the activity's shape. */
export function RecordTabsSkeleton({ children }: { children: ReactNode }) {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-4">
      <div className="flex gap-1 border-b border-border-subtle">
        {items.map((item) => (
          <span key={item.id} className="-mb-px flex h-10 items-center px-3 text-sm font-medium text-ink-muted">
            {item.label}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
}
