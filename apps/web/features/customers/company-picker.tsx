"use client";
import { useEffect, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { useCompanySearch } from "./queries";

/**
 * Searchable company choice (Customers §J): active companies the caller can see, searched on the server by name or
 * domain (`listCompanies?q=`, debounced 300 ms) and loaded only once the picker is opened. The first option clears
 * the choice ("No company" in forms, "Any company" in filters). The server checks every choice again.
 */
export function CompanyPicker({
  workspaceId,
  id,
  label,
  value,
  selectedLabel,
  onChange,
  emptyLabel,
  hint,
  error,
  disabled,
  hideLabel,
  className,
}: {
  workspaceId: string;
  id: string;
  label: string;
  value: string;
  /** The chosen company's name, which the current search results may not include. */
  selectedLabel?: string | undefined;
  onChange: (companyId: string, name: string) => void;
  emptyLabel: string;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  hideLabel?: boolean;
  className?: string;
}) {
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 100)), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const search = useCompanySearch(workspaceId, debounced, active);
  // While searching, only companies are offered, so "No active company matches" can show.
  const options = [
    ...(query.trim() ? [] : [{ value: "", label: emptyLabel }]),
    ...(search.data ?? []).map((company) => ({ value: company.id, label: company.name, detail: company.domain ?? undefined })),
  ];
  return (
    <ComboboxField
      id={id}
      label={label}
      hideLabel={hideLabel}
      className={className}
      value={value}
      selectedLabel={selectedLabel}
      onChange={(next) => onChange(next, options.find((option) => option.value === next)?.label ?? "")}
      onQueryChange={(next) => {
        setActive(true);
        setQuery(next);
      }}
      loading={search.isFetching || query.trim().slice(0, 100) !== debounced}
      options={options}
      placeholder={emptyLabel}
      searchPlaceholder="Search companies"
      emptyText={search.isError ? "Companies could not be loaded. Try again." : "No active company matches."}
      hint={hint}
      error={error}
      disabled={disabled}
    />
  );
}
