"use client";
import { SelectField } from "../../components/shared/select-field";
import { usePickList } from "../customization/public";

/** The lifecycle stage filter of the contacts and companies lists: any stage, one stage, or records without one. */
export function LifecycleFilter({
  id,
  workspaceId,
  value,
  onChange,
}: {
  id: string;
  workspaceId: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  return (
    <div className="w-full md:w-44">
      <SelectField
        id={id}
        label="Lifecycle stage"
        hideLabel
        emptyLabel="Any stage"
        value={value}
        options={[...stages.choicesWith(value === "none" ? "" : value), { value: "none", label: "No stage" }]}
        onValueChange={onChange}
      />
    </div>
  );
}
