"use client";
import { contactName } from "@folio/contracts/customers";
import { useEffect, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { useContactSearch } from "./queries";

/**
 * Searchable contact choice (Sales §J: a deal's contacts): active contacts the caller can see, searched on the server
 * (`listContacts?q=`, debounced 300 ms) and loaded only once the picker is opened. Contacts in `exclude` (already
 * chosen) are not offered. The server checks every choice again.
 */
export function ContactPicker({
  workspaceId,
  id,
  label,
  value,
  onChange,
  exclude = [],
  placeholder = "Choose a contact",
  hint,
  error,
  disabled,
  required,
  className,
}: {
  workspaceId: string;
  id: string;
  label: string;
  value: string;
  onChange: (contactId: string, name: string) => void;
  exclude?: readonly string[];
  placeholder?: string;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  className?: string;
}) {
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 100)), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const search = useContactSearch(workspaceId, debounced, active);
  const options = (search.data ?? [])
    .filter((contact) => !exclude.includes(contact.id))
    .map((contact) => ({
      value: contact.id,
      label: contactName(contact),
      detail: contact.companyName ?? contact.email ?? undefined,
    }));
  return (
    <ComboboxField
      id={id}
      label={label}
      className={className}
      value={value}
      onChange={(next) => onChange(next, options.find((option) => option.value === next)?.label ?? "")}
      onQueryChange={(next) => {
        setActive(true);
        setQuery(next);
      }}
      loading={search.isFetching || query.trim().slice(0, 100) !== debounced}
      options={options}
      placeholder={placeholder}
      searchPlaceholder="Search contacts"
      emptyText={search.isError ? "Contacts could not be loaded. Try again." : "No active contact matches."}
      hint={hint}
      error={error}
      disabled={disabled}
      required={required}
    />
  );
}
