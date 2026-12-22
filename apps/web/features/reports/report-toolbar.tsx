"use client";
import { isCalendarDay } from "@folio/contracts/analytics";
import { periodProblem } from "@folio/contracts/reports";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { DateField } from "../../components/shared/date-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { isRecordId } from "../../lib/record-id";
import { setUrl } from "../../lib/url";
import { useOwnerOptions } from "../customers/public";
import { zoneAbbreviation, zonedDay } from "../engagement/public";
import { usePipelines } from "../sales/public";
import { useMembership, useWorkspaceSettings } from "../tenancy/public";
import type { ReportQuery } from "./api";
import { formatPeriod, presets, readPeriod, type Period } from "./period";

/** The address a report keeps its choices in. `set` changes part of it; an empty value removes it. */
export function useReportAddress() {
  const pathname = usePathname();
  const params = useSearchParams();
  const set = (change: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(change)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const text = next.toString();
    setUrl(text ? `${pathname}?${text}` : pathname);
  };
  return { params, set };
}

/**
 * The period, pipeline and owner of a report, kept in the address. `ready` once the workspace's time zone, pipelines
 * and the member's role are known, because all three decide what the address means.
 */
export function useReportFilters(workspaceId: string) {
  const { params, set } = useReportAddress();
  const settings = useWorkspaceSettings(workspaceId);
  const membership = useMembership(workspaceId);
  const pipelines = usePipelines(workspaceId);
  const failed = [settings, membership, pipelines].find((query) => query.isError && query.data === undefined);
  if (failed) return { state: "failed" as const, error: failed.error, retry: () => void failed.refetch() };
  if (!settings.data || !membership.data || !pipelines.data) return { state: "loading" as const };
  const zone = settings.data.timezone;
  const period = readPeriod(new URLSearchParams(params.toString()), zonedDay(new Date(), zone));
  const pipeline = pipelines.data.find((one) => one.id === params.get("pipeline"));
  const owner = params.get("owner") ?? "";
  const query: ReportQuery = {
    from: period.from,
    to: period.to,
    pipelineId: pipeline?.id ?? "",
    // A Rep only ever reports on their own records, so a colleague's link is read without its owner.
    owner: membership.data.role !== "REP" && isRecordId(owner) ? owner.toLowerCase() : "",
  };
  return { state: "ready" as const, period, query, set, zone, me: membership.data, pipelines: pipelines.data, currency: settings.data.currency };
}
export type ReportFilters = Extract<ReturnType<typeof useReportFilters>, { state: "ready" }>;

/** The pipeline a report of one pipeline shows: the chosen one, or the first. Empty without any. */
export const shownPipeline = ({ query, pipelines }: ReportFilters) => query.pipelineId || (pipelines[0]?.id ?? "");

/** The period of a report: a preset, or two dates of the viewer's own. */
export function PeriodControls({ period, set }: { period: Period; set: (change: Record<string, string>) => void }) {
  const [custom, setCustom] = useState(false);
  const editing = custom || period.preset === "custom";
  return (
    <>
      <div className="w-full md:w-44">
        <SelectField
          id="report-period"
          label="Period"
          hideLabel
          value={editing ? "custom" : period.preset}
          options={[...Object.entries(presets).map(([value, label]) => ({ value, label })), { value: "custom", label: "Custom dates" }]}
          onValueChange={(value) => {
            setCustom(value === "custom");
            if (value !== "custom") set({ period: value === "this-month" ? "" : value, from: "", to: "" });
          }}
        />
      </div>
      {editing && (
        <CustomDates
          period={period}
          onApply={(from, to) => {
            setCustom(false);
            set({ period: "custom", from, to });
          }}
        />
      )}
    </>
  );
}

/**
 * The controls above a report. `onePipeline` for a report that always shows a single pipeline; `now` for one that shows
 * things as they are, which no period changes.
 */
export function ReportToolbar({
  workspaceId,
  filters,
  onePipeline = false,
  now = false,
}: {
  workspaceId: string;
  filters: ReportFilters;
  onePipeline?: boolean;
  now?: boolean;
}) {
  const { period, query, set, me, pipelines, currency, zone } = filters;
  const owners = useOwnerOptions(workspaceId);
  return (
    <div className="grid gap-3">
      <search className="flex flex-wrap items-start gap-3" aria-label="Report settings">
        {!now && <PeriodControls period={period} set={set} />}
        {pipelines.length > 1 && (
          <div className="w-full md:w-52">
            <SelectField
              id="report-pipeline"
              label="Pipeline"
              hideLabel
              emptyLabel={onePipeline ? undefined : "All pipelines"}
              value={onePipeline ? shownPipeline(filters) : query.pipelineId}
              options={pipelines.map((one) => ({ value: one.id, label: one.name }))}
              onValueChange={(pipeline) => set({ pipeline })}
            />
          </div>
        )}
        {me.role !== "REP" && (
          <ComboboxField
            id="report-owner"
            label="Owner"
            hideLabel
            className="w-full md:w-60"
            value={query.owner}
            selectedLabel={query.owner ? "Another member" : undefined}
            onChange={(owner) => set({ owner })}
            options={[{ value: "", label: "Everyone you can see" }, ...owners.options]}
            searchPlaceholder="Search members"
            emptyText="No member matches."
          />
        )}
      </search>
      <p className="m-0 text-meta text-ink-muted">
        {now ? (
          `As things are now. Amounts in ${currency}.`
        ) : (
          <>
            <span className="font-medium text-ink">{formatPeriod(period)}</span>. {!onePipeline && `Amounts in ${currency}. `}Dates in {zoneAbbreviation(zone)}.
          </>
        )}
      </p>
    </div>
  );
}

/** Two typed or picked days, applied together so that half a period is never reported on. */
function CustomDates({ period, onApply }: { period: Period; onApply: (from: string, to: string) => void }) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setFrom(period.from);
    setTo(period.to);
  }, [period.from, period.to]);
  const wrongFrom = isCalendarDay(from) ? undefined : "Enter a date.";
  const wrongTo = !isCalendarDay(to) ? "Enter a date." : wrongFrom ? undefined : (periodProblem(from, to) ?? undefined);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!wrongFrom && !wrongTo) onApply(from, to);
  };
  const common = { hideLabel: true, min: "2000-01-01", maxLength: 10, className: "w-full md:w-40" } as const;
  return (
    <form noValidate onSubmit={submit} className="flex w-full flex-wrap items-start gap-3 md:w-auto">
      <DateField {...common} id="report-from" label="From" value={from} onValueChange={setFrom} error={tried ? wrongFrom : undefined} />
      <DateField {...common} id="report-to" label="To" value={to} onValueChange={setTo} error={tried ? wrongTo : undefined} />
      <Button type="submit">Apply dates</Button>
    </form>
  );
}
