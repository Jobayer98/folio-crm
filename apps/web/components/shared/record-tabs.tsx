"use client";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { Tabs } from "./tabs";

const items = [
  { id: "activity", label: "Activity" },
  { id: "emails", label: "Emails" },
  { id: "files", label: "Files" },
] as const;
type Tab = (typeof items)[number]["id"];

const EmailTo = createContext<string>("");
/** The email address of the record whose page this is; empty when it has none. */
export const useRecordEmail = () => useContext(EmailTo);

/**
 * The main column of a record page: its activity, its emails and its files, as tabs. The last two come from the route,
 * so the record's own feature needs no knowledge of them. Each loads when its tab is first opened and then stays. With
 * only one of them there are no tabs.
 */
export function RecordTabs({ activity, emails, files, email }: { activity?: ReactNode; emails?: ReactNode; files?: ReactNode; email?: string | null | undefined }) {
  const [chosen, setChosen] = useState<Tab | null>(null);
  const [opened, setOpened] = useState<readonly Tab[]>([]);
  const address = useMemo(() => email ?? "", [email]);
  const content = { activity, emails: emails && <EmailTo value={address}>{emails}</EmailTo>, files };
  const shown = items.filter((item) => content[item.id]);
  const tab = (shown.find((item) => item.id === chosen) ?? shown[0])?.id;
  if (!tab || shown.length === 1) return tab && content[tab];
  return (
    <div className="grid min-w-0 gap-4">
      <Tabs
        idPrefix="record"
        label="Activity, emails and files"
        tabs={shown}
        value={tab}
        onChange={(next) => {
          setChosen(next);
          setOpened((before) => [...new Set([...before, tab, next])]);
        }}
      />
      {shown.map(({ id }) => (
        <div key={id} role="tabpanel" id={`record-panel-${id}`} aria-labelledby={`record-tab-${id}`} hidden={tab !== id} className="min-w-0">
          {(tab === id || opened.includes(id)) && content[id]}
        </div>
      ))}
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
