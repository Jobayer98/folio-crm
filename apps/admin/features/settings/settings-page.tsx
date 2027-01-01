"use client";
import { type SettingsSection, sensitiveSections, settingsSections } from "@folio/contracts/platform-settings";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ErrorState, PageHeader, RefreshFailure } from "../../components/ui";
import { showCurrent } from "../../lib/show-current";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { useSettings } from "./data";
import { pathOf, sections } from "./form";
import { SectionForm } from "./section-form";

const levels = [
  { label: "Ordinary", of: settingsSections.filter((section) => !sensitiveSections.includes(section)) },
  { label: "Security-sensitive", of: sensitiveSections },
];

/** The settings of the whole platform, one section at a time (BR-OPS-042). */
export function SettingsPage({ section }: { section: SettingsSection }) {
  const { can } = useSession();
  const query = useSettings(can("settings.view"));
  const [round, setRound] = useState(0);
  const settings = query.data;
  const shown = settings !== undefined;
  const list = useRef<HTMLElement>(null);
  const column = useRef<HTMLDivElement>(null);
  // On a narrow screen the sections stand in one row that is wider than the screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each section has its own link, and the list comes with the settings.
  useEffect(() => showCurrent(list.current), [section, shown]);
  const { title } = sections[section];
  return (
    <Page title={section === "general" ? "Platform Settings" : title} permission="settings.view" {...(section !== "general" && { parent: { label: "Platform Settings", href: "/settings" } })}>
      {settings ? (
        <>
          <PageHeader title="Platform Settings" description="Settings that apply to every business." />
          {query.isError && <RefreshFailure what="The settings" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <div className="split">
            <nav className="subnav" aria-label="Settings sections" ref={list}>
              {levels.map(({ label, of }) => [
                <span key={label} className="sep">
                  {label}
                </span>,
                ...of.map((name) => (
                  <Link key={name} href={pathOf(name)} aria-current={name === section ? "page" : undefined}>
                    {sections[name].title}
                  </Link>
                )),
              ])}
            </nav>
            <div className="stack settings-col" ref={column}>
              <SectionForm
                key={`${section} ${round}`}
                section={section}
                settings={settings}
                onReload={async () => {
                  const { isSuccess } = await query.refetch();
                  if (!isSuccess) return;
                  flushSync(() => setRound((count) => count + 1));
                  // The button that asked for it is gone with the form before.
                  column.current?.querySelector("form")?.focus();
                }}
              />
            </div>
          </div>
        </>
      ) : query.isError ? (
        <div className="panel">
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}
