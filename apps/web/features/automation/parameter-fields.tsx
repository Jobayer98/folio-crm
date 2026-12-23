"use client";
import { automationLimits, noteMergeFields, type RuleEntity, type RuleParameter } from "@folio/contracts/automation";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { clock12, parseClock } from "../../components/shared/date-field";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Checkbox } from "../../components/ui/checkbox";
import { Textarea } from "../../components/ui/textarea";
import { CustomFieldInput, usePickList } from "../customization/public";
import { useWorkspaceId } from "../tenancy/public";
import { recordKinds } from "./api";
import { offered, type Choice, type Choices } from "./choices";
import { clearKey, membersKey, type Errors, type Value, type Values } from "./draft";
import { builtInDates } from "./labels";

interface FieldsProps {
  /** The start of the controls' IDs. */
  id: string;
  parameters: readonly RuleParameter[];
  values: Values;
  entity: RuleEntity | null;
  choices: Choices;
  errors: Errors;
  /** The start of these parameters' paths in `errors`, such as `steps[0]`. */
  at: string;
  onChange: (values: Values) => void;
}

const textOf = (value: Value | undefined) => (typeof value === "string" ? value : "");

/** The controls of a trigger's or a step's parameters, from the shared catalogue, two to a row where they are short. */
export function ParameterFields({ id, parameters, values, entity, choices, errors, at, onChange }: FieldsProps) {
  if (parameters.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      {parameters.map((parameter) => (
        <div key={parameter.key} className={parameter.type === "text" || parameter.type === "people" || parameter.type === "value" ? "min-w-0 md:col-span-2" : "min-w-0"}>
          <ParameterField
            id={`${id}-${parameter.key}`}
            parameter={parameter}
            values={values}
            entity={entity}
            choices={choices}
            error={errors[`${at}.${parameter.key}`]}
            onChange={(part) => onChange({ ...values, ...part })}
          />
        </div>
      ))}
    </div>
  );
}

interface FieldProps {
  id: string;
  parameter: RuleParameter;
  values: Values;
  entity: RuleEntity | null;
  choices: Choices;
  error: string | undefined;
  onChange: (part: Values) => void;
}

function ParameterField(props: FieldProps) {
  const { id, parameter, values, entity, choices, error, onChange } = props;
  const { key, label, required } = parameter;
  const value = textOf(values[key]);
  const set = (next: Value) => onChange({ [key]: next });
  const common = { id, label, required, error };
  switch (parameter.type) {
    case "text":
      return parameter.multiline ? (
        <Area {...common} maxLength={parameter.maxLength} hint={parameter.mergeFields ? mergeHint : undefined} value={value} onChange={set} />
      ) : (
        <FormField {...common} autoComplete="off" maxLength={parameter.maxLength} hint={parameter.mergeFields ? mergeHint : undefined} value={value} onChange={(event) => set(event.target.value)} />
      );
    case "integer":
      return (
        <FormField
          {...common}
          autoComplete="off"
          inputMode="numeric"
          maxLength={4}
          hint={key === "dueInDays" ? "0 is the same day." : `${parameter.minimum ?? 0} to ${parameter.maximum}.`}
          value={value}
          onChange={(event) => set(event.target.value)}
        />
      );
    case "choice": {
      const options = parameter.options ?? [];
      // A task without a priority is a normal one, so that is what the control says.
      if (key === "priority") return <SelectField {...common} value={value || "NORMAL"} options={options} onValueChange={set} />;
      return <SelectField {...common} value={value} emptyLabel={required ? "Choose" : "Any"} options={options} onValueChange={set} />;
    }
    case "time":
      return <TimeField {...common} value={value} onChange={set} />;
    case "dateField": {
      const custom = choices.fields.filter((field) => field.type === "DATE" && (!field.archived || `custom.${field.key}` === value));
      return (
        <SelectField
          {...common}
          value={value}
          emptyLabel="Choose"
          disabled={!entity}
          hint={entity ? undefined : "Choose the record first."}
          options={[
            ...((entity && builtInDates[entity]) ?? []),
            ...custom.map((field) => ({ value: `custom.${field.key}`, label: field.archived ? `${field.label} (archived)` : field.label })),
          ]}
          onValueChange={set}
        />
      );
    }
    case "reference":
      return <ReferenceField {...props} value={value} set={set} />;
    case "person":
      return <ComboboxField {...common} value={value} options={people(entity, choices, value)} selectedLabel="A member who is no longer here" loading={choices.membersLoading} searchPlaceholder="Search members" onChange={set} />;
    case "people":
      return <PeopleField {...props} />;
    case "field": {
      const custom = choices.fields.filter((field) => !field.archived || `custom.${field.key}` === value);
      const lifecycle = entity === "CONTACT" || entity === "COMPANY" ? [{ value: "lifecycleStage", label: "Lifecycle stage" }] : [];
      const options = [...lifecycle, ...custom.map((field) => ({ value: `custom.${field.key}`, label: field.archived ? `${field.label} (archived)` : field.label }))];
      return (
        <SelectField
          {...common}
          value={value}
          emptyLabel="Choose"
          hint={options.length === 0 ? "There are no custom fields yet. Add them under Customization." : undefined}
          options={options}
          // Another field takes another kind of value.
          onValueChange={(next) => onChange({ [key]: next, value: "", [clearKey("value")]: false })}
        />
      );
    }
    case "value":
      return <FieldValue {...props} />;
  }
}

const mergeHint = `You can use ${noteMergeFields.map((field) => `{{${field}}}`).join(", ")}.`;

/** Who a step can be about: the record's owner, the rule's author, or a member by name. */
function people(entity: RuleEntity | null, choices: Choices, value: string) {
  return [
    { value: "owner", label: `The ${entity ? recordKinds[entity].noun : "record"}'s owner` },
    { value: "author", label: "The rule's author", detail: "Whoever saved it last" },
    ...offered(choices.members, value),
  ];
}

function ReferenceField({ id, parameter, values, choices, error, onChange, value, set }: FieldProps & { value: string; set: (value: string) => void }) {
  const { label, required, key } = parameter;
  const common = { id, label, required, error, value };
  const select = (list: readonly Choice[], any: string, change: (value: string) => void = set) => (
    <SelectField {...common} emptyLabel={any} options={offered(list, value).map(({ detail, ...one }) => ({ ...one, label: detail ? `${one.label} (${detail})` : one.label }))} onValueChange={change} />
  );
  switch (parameter.reference) {
    case "member":
      return <ComboboxField {...common} options={offered(choices.members, value)} selectedLabel="A member who is no longer here" loading={choices.membersLoading} searchPlaceholder="Search members" onChange={set} />;
    case "tag":
      return <ComboboxField {...common} options={offered(choices.tags, value)} selectedLabel="A tag that is no longer here" searchPlaceholder="Search tags" emptyText="No tag matches. Tags are made under Customization." onChange={set} />;
    case "pipeline":
      return select(choices.pipelines, "Any pipeline", (next) => {
        const kept = (stage: string) => (!next || choices.stages.some((one) => one.value === values[stage] && one.parent === next) ? textOf(values[stage]) : "");
        onChange({ [key]: next, fromStageId: kept("fromStageId"), toStageId: kept("toStageId") });
      });
    case "stage": {
      const pipeline = textOf(values.pipelineId);
      const several = !pipeline && choices.pipelines.filter((one) => !one.gone).length > 1;
      const stages = choices.stages.filter((one) => !pipeline || one.parent === pipeline);
      return select(several ? stages : stages.map(({ detail: _pipeline, ...one }) => one), "Any stage");
    }
    case "captureSource":
      return select(choices.captureSources, "Any capture source or form");
    default:
      return select(choices.inboxes, "Any inbox");
  }
}

/** A time of day that can be typed as "9:30 AM" or "09:30"; it reads back on the 12-hour clock. */
function TimeField({ id, label, required, error, value, onChange }: { id: string; label: string; required: boolean; error: string | undefined; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(() => (parseClock(value) ? clock12(value) : value));
  useEffect(() => {
    setText((current) => ((parseClock(current) ?? current) === value ? current : parseClock(value) ? clock12(value) : value));
  }, [value]);
  return (
    <FormField
      id={id}
      label={label}
      required={required}
      error={error && "Enter a time, such as 9:00 AM."}
      hint="In the workspace's time zone."
      placeholder="9:00 AM"
      autoComplete="off"
      maxLength={10}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parseClock(event.target.value) ?? event.target.value);
      }}
      onBlur={() => parseClock(value) && setText(clock12(value))}
    />
  );
}

function Area({ id, label, required, error, hint, maxLength, value, onChange }: { id: string; label: string; required: boolean; error: string | undefined; hint: string | undefined; maxLength: number | undefined; value: string; onChange: (value: string) => void }) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={required ? "label-required text-meta font-medium text-ink" : "text-meta font-medium text-ink"}>
        {label}
      </label>
      <Textarea id={id} rows={3} maxLength={maxLength} value={value} aria-invalid={Boolean(error)} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value)} />
      {error ? (
        <span role="alert" id={`${id}-error`} className="text-meta text-danger">
          {error}
        </span>
      ) : (
        hint && (
          <span id={`${id}-hint`} className="text-meta text-ink-subtle">
            {hint}
          </span>
        )
      )}
    </div>
  );
}

/** The record's owner, the rule's author, or members by name. */
function PeopleField({ id, parameter, values, entity, choices, error, onChange }: FieldProps) {
  const { key, label, required } = parameter;
  const type = textOf(values[key]);
  const stored = values[membersKey(key)];
  const members = Array.isArray(stored) ? stored : [];
  const setMembers = (next: string[]) => onChange({ [membersKey(key)]: next });
  const named = type === "members";
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <SelectField
        id={id}
        label={label}
        required={required}
        value={type}
        emptyLabel="Choose"
        error={named ? undefined : error}
        options={[
          { value: "owner", label: `The ${entity ? recordKinds[entity].noun : "record"}'s owner` },
          { value: "author", label: "The rule's author" },
          { value: "members", label: "Members by name" },
        ]}
        onValueChange={(next) => onChange({ [key]: next })}
      />
      {named && (
        <div className="grid min-w-0 content-start gap-2">
          <ComboboxField
            id={`${id}-member`}
            label="Members"
            required
            value=""
            placeholder={members.length >= automationLimits.people ? "That is the most" : "Add a member"}
            disabled={members.length >= automationLimits.people}
            options={choices.members.filter((one) => !one.gone && !members.includes(one.value)).map(({ gone: _gone, ...one }) => one)}
            loading={choices.membersLoading}
            searchPlaceholder="Search members"
            error={error}
            onChange={(member) => setMembers([...members, member])}
          />
          {members.length > 0 && (
            <ul aria-label="Chosen members" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {members.map((member) => {
                const choice = choices.members.find((one) => one.value === member);
                const name = choice?.label ?? "A member who is no longer here";
                return (
                  <li key={member} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-inline bg-surface-muted pl-2 text-meta text-ink">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{choice?.gone ? `${name} (deactivated)` : name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      className="inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-inline border-0 bg-transparent text-ink-muted hover:text-ink disabled:cursor-not-allowed"
                      onClick={() => {
                        setMembers(members.filter((one) => one !== member));
                        // The button is gone with its name.
                        requestAnimationFrame(() => document.getElementById(`${id}-member`)?.focus());
                      }}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** The new value of the field the step sets, by that field's own type, or emptying it. */
function FieldValue({ id, parameter, values, choices, error, onChange }: FieldProps) {
  const workspaceId = useWorkspaceId();
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const { key, label } = parameter;
  const chosen = textOf(values.field);
  const custom = choices.fields.find((field) => `custom.${field.key}` === chosen);
  const cleared = values[clearKey(key)] === true;
  if (!chosen) return null;
  const set = (next: Value) => onChange({ [key]: next });
  const control = cleared ? null : chosen === "lifecycleStage" ? (
    <SelectField id={id} label={label} required emptyLabel="Choose" value={textOf(values[key])} error={error} options={stages.choicesWith(textOf(values[key]))} onValueChange={set} />
  ) : custom?.type === "BOOLEAN" ? (
    <SelectField
      id={id}
      label={label}
      required
      emptyLabel="Choose"
      value={values[key] === true ? "yes" : values[key] === false ? "no" : ""}
      error={error}
      options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]}
      onValueChange={(next) => set(next === "" ? "" : next === "yes")}
    />
  ) : custom ? (
    <CustomFieldInput id={id} field={{ ...custom, label, required: true }} value={values[key] ?? (custom.type === "MULTI_SELECT" ? [] : "")} error={error} onChange={set} />
  ) : null;
  return (
    <div className="grid min-w-0 gap-3">
      {control}
      <div className="flex items-center gap-2">
        <Checkbox id={`${id}-clear`} checked={cleared} onCheckedChange={(checked) => onChange({ [clearKey(key)]: checked === true, [key]: "" })} />
        <label htmlFor={`${id}-clear`} className="text-sm text-ink">
          Empty the field instead
        </label>
      </div>
    </div>
  );
}
