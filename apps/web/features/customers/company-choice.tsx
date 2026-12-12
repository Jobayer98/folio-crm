"use client";
import { useState } from "react";
import { CompanyPicker } from "./company-picker";
import { useCompany } from "./queries";

/** A company's name from its ID. A company the viewer cannot see stays unnamed. */
function useCompanyLabel(workspaceId: string, companyId: string) {
  const company = useCompany(workspaceId, companyId, Boolean(companyId));
  return company.data?.name ?? (company.isError ? "Unavailable company" : "Loading…");
}

function Name({ workspaceId, companyId }: { workspaceId: string; companyId: string }) {
  return <>{useCompanyLabel(workspaceId, companyId)}</>;
}

function Picker({
  workspaceId,
  id,
  label,
  value,
  error,
  onChange,
}: {
  workspaceId: string;
  id: string;
  label: string;
  value: string;
  error?: string | undefined;
  onChange: (companyId: string) => void;
}) {
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const loaded = useCompanyLabel(workspaceId, value);
  return (
    <CompanyPicker
      workspaceId={workspaceId}
      id={id}
      label={label}
      hideLabel
      value={value}
      selectedLabel={value ? (picked?.id === value ? picked.name : loaded) : undefined}
      emptyLabel="Choose"
      error={error}
      onChange={(companyId, name) => {
        setPicked(companyId ? { id: companyId, name } : null);
        onChange(companyId);
      }}
    />
  );
}

/** A company in the filter builder: picked by searching, named from its ID when it came from a link. */
export const companyChoice = { Picker, Name };
