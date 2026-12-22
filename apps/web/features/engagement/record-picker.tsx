"use client";
import { activityTargetTypes, type ActivityTargetType } from "@folio/contracts/engagement";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { RadioGroup, RadioGroupOption } from "../../components/ui/radio-group";
import { request, useSession, type Schema } from "../tenancy/public";
import type { ActivityTarget } from "./api";

export const recordNoun: Record<ActivityTargetType, string> = { lead: "Lead", contact: "Contact", company: "Company", deal: "Deal" };
const recordPath: Record<ActivityTargetType, string> = { lead: "leads", contact: "contacts", company: "companies", deal: "deals" };

interface Option {
  value: string;
  label: string;
  detail?: string;
}

const person = (first: string | null | undefined, last: string | null | undefined) => [first, last].filter(Boolean).join(" ");

/** The first matching records the caller can see, through each owner's own list (`q`, default filters, 20 at a time). */
export async function searchRecords(workspaceId: string, type: ActivityTargetType, q: string, signal?: AbortSignal): Promise<Option[]> {
  const params = new URLSearchParams({ limit: "20" });
  if (q) params.set("q", q);
  const url = `/api/v1/workspaces/${workspaceId}/${recordPath[type]}?${params}`;
  switch (type) {
    case "lead":
      return (await request<Schema["LeadListResponse"]>(url, { signal })).data.map((lead) => ({
        value: lead.id,
        label: person(lead.firstName, lead.lastName) || lead.companyName || lead.email || lead.phone || "Unnamed lead",
        ...(lead.companyName && person(lead.firstName, lead.lastName) ? { detail: lead.companyName } : {}),
      }));
    case "contact":
      return (await request<Schema["ContactListResponse"]>(url, { signal })).data.map((contact) => ({
        value: contact.id,
        label: person(contact.firstName, contact.lastName) || contact.email || "Unnamed contact",
        ...(contact.email ? { detail: contact.email } : {}),
      }));
    case "company":
      return (await request<Schema["CompanyListResponse"]>(url, { signal })).data.map((company) => ({
        value: company.id,
        label: company.name,
        ...(company.domain ? { detail: company.domain } : {}),
      }));
    case "deal":
      return (await request<Schema["DealListResponse"]>(url, { signal })).data.map((deal) => ({ value: deal.id, label: deal.title }));
  }
}

/**
 * The record a new task is about, chosen from My Tasks: its kind as segmented options, then a server search of the
 * records of that kind the caller can see (debounced 300 ms, loaded once the picker opens). The server checks the
 * choice again.
 */
export function RecordPicker({
  workspaceId,
  value,
  onChange,
  error,
  disabled,
}: {
  workspaceId: string;
  value: { target: ActivityTarget; name: string } | null;
  onChange: (value: { target: ActivityTarget; name: string } | null) => void;
  error?: string | undefined;
  disabled?: boolean | undefined;
}) {
  const { identity } = useSession();
  const [type, setType] = useState<ActivityTargetType>(value?.target.type ?? "deal");
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 100)), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const search = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "task-record-search", type, debounced],
    queryFn: ({ signal }) => searchRecords(workspaceId, type, debounced, signal),
    placeholderData: keepPreviousData,
    enabled: active,
  });
  const noun = recordNoun[type].toLowerCase();
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={disabled}>
      <legend className="label-required mb-1.5 p-0 text-meta font-medium text-ink">Record</legend>
      <RadioGroup
        name="task-record-type"
        value={type}
        onValueChange={(next) => {
          setType(next as ActivityTargetType);
          setQuery("");
          setDebounced("");
          onChange(null);
        }}
        aria-label="Kind of record"
        className="grid grid-cols-4 gap-0.5 rounded-control bg-surface-muted p-0.5"
      >
        {activityTargetTypes.map((option) => (
          <RadioGroupOption
            key={option}
            value={option}
            className="inline-flex h-8 cursor-pointer items-center justify-center rounded-inline border-0 bg-transparent px-2 font-sans text-meta font-medium text-ink-muted hover:text-ink data-[state=checked]:bg-surface data-[state=checked]:text-ink data-[state=checked]:shadow-[0_0_0_1px_var(--border-subtle)] max-md:h-10"
          >
            {recordNoun[option]}
          </RadioGroupOption>
        ))}
      </RadioGroup>
      <ComboboxField
        id="task-record"
        label={`${recordNoun[type]} for this task`}
        hideLabel
        value={value?.target.type === type ? value.target.id : ""}
        selectedLabel={value?.target.type === type ? value.name : undefined}
        onChange={(id) => {
          const option = search.data?.find((item) => item.value === id);
          onChange(id ? { target: { type, id }, name: option?.label ?? "" } : null);
        }}
        onQueryChange={(next) => {
          setActive(true);
          setQuery(next);
        }}
        loading={search.isFetching || query.trim().slice(0, 100) !== debounced}
        options={search.data ?? []}
        placeholder={`Choose a ${noun}`}
        searchPlaceholder={`Search ${noun}s`}
        emptyText={search.isError ? "Records could not be loaded. Try again." : `No ${noun} you can see matches.`}
        hint="Only records you can see are listed."
        error={error}
        required
        disabled={disabled}
      />
    </fieldset>
  );
}
