"use client";
import { applyCustomValues, type CustomFieldRule, type CustomValue, type CustomValues } from "@folio/contracts/custom-values";
import { earliestDate, formatPhone } from "@folio/contracts/customers";
import { useCallback, useMemo, useState } from "react";
import { DateField } from "../../components/shared/date-field";
import { Fact } from "../../components/shared/record-layout";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Checkbox } from "../../components/ui/checkbox";
import { Textarea } from "../../components/ui/textarea";
import { useWorkspaceSettings } from "../tenancy/public";
import type { CustomField, CustomFieldEntity } from "./api";
import { useCustomFields } from "./queries";

type Draft = Record<string, string | boolean | string[]>;
export type CustomFieldErrors = Record<string, string>;

const toRule = (field: CustomField): CustomFieldRule => ({
  key: field.key,
  label: field.label,
  type: field.type,
  numberScale: field.numberScale,
  required: field.required,
  archived: field.archived,
  options: field.options?.map((option) => ({ key: option.key, archived: option.archived })) ?? null,
});

/** What a control shows for a stored value: text for text-like types, the flag, or the chosen keys. */
function draftOf(field: CustomField, value: CustomValue | undefined): string | boolean | string[] {
  if (field.type === "BOOLEAN") return value === true;
  if (field.type === "MULTI_SELECT") return Array.isArray(value) ? value : [];
  return typeof value === "string" ? value : "";
}
const empty = (value: string | boolean | string[]) => value === "" || (Array.isArray(value) && value.length === 0);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A record form's custom fields (BR-CFG-005 to BR-CFG-007): active fields in definition order with their draft
 * values. `body()` returns what the create or update request sends (only changed values when editing, `null` to
 * clear) after checking them with the same validator the server uses, or the errors keyed `customFields.<key>`.
 */
export function useCustomFieldDraft(workspaceId: string, entity: CustomFieldEntity, current: CustomValues | undefined, idPrefix: string) {
  const query = useCustomFields(workspaceId, entity);
  const settings = useWorkspaceSettings(workspaceId);
  const all = query.data ?? [];
  const active = useMemo(() => all.filter((field) => !field.archived), [all]);
  const initial = useMemo(() => Object.fromEntries(active.map((field) => [field.key, draftOf(field, current?.[field.key])])) as Draft, [active, current]);
  const [edits, setEdits] = useState<Draft>({});
  const [errors, setErrors] = useState<CustomFieldErrors>({});
  const draft = { ...initial, ...edits };
  const set = useCallback((key: string, value: string | boolean | string[]) => {
    setEdits((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!previous[`customFields.${key}`]) return previous;
      const { [`customFields.${key}`]: _cleared, ...rest } = previous;
      return rest;
    });
  }, []);
  const reset = useCallback(() => {
    setEdits({});
    setErrors({});
  }, []);

  /** The `customFields` to send, or null after showing errors. Undefined when there is nothing to send. */
  const body = (mode: "create" | "update", focus = true): { ok: true; customFields: Record<string, unknown> | undefined } | { ok: false } => {
    const input: Record<string, unknown> = {};
    for (const field of active) {
      const value = draft[field.key] ?? draftOf(field, undefined);
      // On create an unticked box is "no" only for a required field; elsewhere it is simply not answered.
      if (mode === "create" ? empty(value) || (value === false && !field.required) : same(value, initial[field.key])) continue;
      input[field.key] = empty(value) ? null : value;
    }
    const result = applyCustomValues(all.map(toRule), input, {
      mode,
      current: current ?? {},
      region: settings.data?.defaultPhoneRegion ?? null,
      enforceRequired: true,
    });
    if (!result.ok) {
      setErrors(result.errors);
      // The first invalid control in the form's order, not the validator's.
      const first = active.find((field) => result.errors[`customFields.${field.key}`])?.key;
      if (focus && first) focusControl(`${idPrefix}-custom-${first}`);
      return { ok: false };
    }
    setErrors({});
    return { ok: true, customFields: Object.keys(input).length ? input : undefined };
  };

  const showServerErrors = (details: Record<string, string>) => setErrors(customFieldErrorsOf(details));
  return { idPrefix, fields: active, draft, set, errors, reset, body, showServerErrors, dirty: Object.keys(edits).length > 0 };
}

/** A multi-select has no control of its own id: its first checkbox takes focus. */
function focusControl(id: string) {
  const target = document.getElementById(id) ?? document.querySelector<HTMLElement>(`[id^="${CSS.escape(id)}-"]`);
  target?.focus();
}

function customFieldErrorsOf(details: Record<string, string>): CustomFieldErrors {
  return Object.fromEntries(Object.entries(details).filter(([key]) => key === "customFields" || key.startsWith("customFields.")));
}

/** The controls of a record form's custom fields, after the built-in ones, with the same required marker. */
export function CustomFieldInputs({ draft }: { draft: ReturnType<typeof useCustomFieldDraft> }) {
  if (draft.fields.length === 0) return null;
  return (
    <fieldset className="m-0 grid min-w-0 gap-5 border-0 border-t border-border-subtle p-0 pt-5">
      <legend className="sr-only">More fields</legend>
      {draft.errors.customFields && (
        <span role="alert" className="text-sm text-danger">
          {draft.errors.customFields}
        </span>
      )}
      {draft.fields.map((field) => (
        <CustomFieldInput
          key={field.id}
          id={`${draft.idPrefix}-custom-${field.key}`}
          field={field}
          value={draft.draft[field.key] ?? draftOf(field, undefined)}
          error={draft.errors[`customFields.${field.key}`]}
          onChange={(value) => draft.set(field.key, value)}
        />
      ))}
    </fieldset>
  );
}

/** The control for one custom field's value, by its type: text, a flag, or the chosen keys. */
export function CustomFieldInput({
  id,
  field,
  value,
  error,
  onChange,
}: {
  id: string;
  field: CustomField;
  value: string | boolean | string[];
  error: string | undefined;
  onChange: (value: string | boolean | string[]) => void;
}) {
  const hint = field.helpText ?? undefined;
  const text = typeof value === "string" ? value : "";
  switch (field.type) {
    case "LONG_TEXT":
      return (
        <div className="grid gap-2">
          <label htmlFor={id} className={field.required ? "label-required text-meta font-medium text-ink" : "text-meta font-medium text-ink"}>
            {field.label}
          </label>
          <Textarea
            id={id}
            rows={3}
            value={text}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
          {error ? (
            <span role="alert" id={`${id}-error`} className="text-sm text-danger">
              {error}
            </span>
          ) : (
            hint && (
              <span id={`${id}-hint`} className="text-sm text-ink-muted">
                {hint}
              </span>
            )
          )}
        </div>
      );
    case "DATE":
      return <DateField id={id} label={field.label} required={field.required} min={earliestDate} value={text} hint={hint} error={error} onValueChange={onChange} />;
    case "BOOLEAN":
      return (
        <div className="grid gap-1">
          <div className="flex items-center gap-2">
            <Checkbox id={id} checked={value === true} onCheckedChange={(checked) => onChange(checked === true)} aria-invalid={Boolean(error)} />
            <label htmlFor={id} className="text-sm text-ink">
              {field.label}
            </label>
          </div>
          {hint && <span className="text-sm text-ink-muted">{hint}</span>}
          {error && (
            <span role="alert" className="text-sm text-danger">
              {error}
            </span>
          )}
        </div>
      );
    case "SELECT": {
      const options = (field.options ?? []).filter((option) => !option.archived || option.key === text);
      return (
        <SelectField
          id={id}
          label={field.label}
          required={field.required}
          emptyLabel="Not set"
          value={text}
          hint={hint}
          error={error}
          options={options.map((option) => ({ value: option.key, label: option.archived ? `${option.label} (archived)` : option.label }))}
          onValueChange={onChange}
        />
      );
    }
    case "MULTI_SELECT": {
      const chosen = Array.isArray(value) ? value : [];
      const options = (field.options ?? []).filter((option) => !option.archived || chosen.includes(option.key));
      return (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}>
          <legend className={field.required ? "label-required mb-1 p-0 text-meta font-medium text-ink" : "mb-1 p-0 text-meta font-medium text-ink"}>{field.label}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {options.map((option) => (
              <div key={option.key} className="flex items-center gap-2">
                <Checkbox
                  id={`${id}-${option.key}`}
                  checked={chosen.includes(option.key)}
                  onCheckedChange={(checked) =>
                    onChange(checked === true ? [...chosen, option.key] : chosen.filter((key) => key !== option.key))
                  }
                />
                <label htmlFor={`${id}-${option.key}`} className="text-sm text-ink">
                  {option.archived ? `${option.label} (archived)` : option.label}
                </label>
              </div>
            ))}
          </div>
          {error ? (
            <span role="alert" id={`${id}-error`} className="text-sm text-danger">
              {error}
            </span>
          ) : (
            hint && (
              <span id={`${id}-hint`} className="text-sm text-ink-muted">
                {hint}
              </span>
            )
          )}
        </fieldset>
      );
    }
    default:
      return (
        <FormField
          id={id}
          label={field.label}
          required={field.required}
          value={text}
          hint={hint}
          error={error}
          autoComplete="off"
          spellCheck={field.type === "TEXT"}
          inputMode={field.type === "NUMBER" || field.type === "MONEY" ? "decimal" : field.type === "PHONE" ? "tel" : field.type === "URL" ? "url" : field.type === "EMAIL" ? "email" : undefined}
          type={field.type === "EMAIL" ? "email" : field.type === "URL" ? "url" : "text"}
          maxLength={field.type === "URL" ? 2048 : field.type === "TEXT" ? 300 : 64}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

/** A record page's active custom fields as facts, in definition order, inside the page's details list. */
export function CustomFieldFacts({ workspaceId, entity, values }: { workspaceId: string; entity: CustomFieldEntity; values: CustomValues }) {
  const query = useCustomFields(workspaceId, entity);
  const settings = useWorkspaceSettings(workspaceId);
  return (
    <>
      {(query.data ?? [])
        .filter((field) => !field.archived)
        .map((field) => (
          <Fact key={field.id} label={field.label} wide={field.type === "LONG_TEXT"}>
            {values[field.key] !== undefined && <CustomFieldValue field={field} value={values[field.key]} currency={settings.data?.currency} />}
          </Fact>
        ))}
    </>
  );
}

/**
 * Values the record still holds for archived fields, read-only under their own heading after the details list
 * (BR-CFG-006). Nothing renders when there are none.
 */
export function ArchivedCustomFieldFacts({ workspaceId, entity, values }: { workspaceId: string; entity: CustomFieldEntity; values: CustomValues }) {
  const query = useCustomFields(workspaceId, entity);
  const settings = useWorkspaceSettings(workspaceId);
  const archived = (query.data ?? []).filter((field) => field.archived && values[field.key] !== undefined);
  if (archived.length === 0) return null;
  return (
    <section aria-labelledby={`archived-fields-${entity}`} className="mt-5 border-t border-border-subtle pt-4">
      <h3 id={`archived-fields-${entity}`} className="m-0 mb-1 text-sm font-semibold text-ink">
        Archived fields
      </h3>
      <p className="m-0 mb-3 text-sm text-ink-muted">Kept on this record. They can't be edited unless an admin restores the field.</p>
      <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
        {archived.map((field) => (
          <Fact key={field.id} label={field.label} wide={field.type === "LONG_TEXT"}>
            {values[field.key] !== undefined && <CustomFieldValue field={field} value={values[field.key]} currency={settings.data?.currency} />}
          </Fact>
        ))}
      </dl>
    </section>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

/** One custom value formatted for reading: money in the workspace currency, dates, Yes/No, option labels, links. */
export function CustomFieldValue({ field, value, currency }: { field: CustomField; value: CustomValue | undefined; currency: string | undefined }) {
  if (value === undefined) return null;
  const label = (key: string) => {
    const option = field.options?.find((entry) => entry.key === key);
    if (!option) return key;
    return option.archived ? `${option.label} (archived)` : option.label;
  };
  switch (field.type) {
    case "BOOLEAN":
      return <>{value === true ? "Yes" : "No"}</>;
    case "SELECT":
      return <>{label(String(value))}</>;
    case "MULTI_SELECT":
      return <>{(Array.isArray(value) ? value : []).map(label).join(", ")}</>;
    case "DATE":
      return <>{dateFormat.format(new Date(`${value}T00:00:00Z`))}</>;
    case "MONEY":
      try {
        return <>{currency ? new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value)) : String(value)}</>;
      } catch {
        return <>{String(value)}</>;
      }
    case "PHONE":
      return <>{formatPhone(String(value))}</>;
    case "URL":
      return (
        <a href={String(value)} target="_blank" rel="noopener noreferrer nofollow">
          {String(value)}
        </a>
      );
    case "EMAIL":
      return <a href={`mailto:${String(value)}`}>{String(value)}</a>;
    case "LONG_TEXT":
      return <span className="whitespace-pre-wrap">{String(value)}</span>;
    default:
      return <>{String(value)}</>;
  }
}
