"use client";
import { type FormQuestion, contactGroup, questionMaxLength } from "@folio/contracts/capture-forms";
import { callingCode } from "@folio/contracts/customers";
import { phoneRegions } from "@folio/contracts/tenancy";
import { ChevronDown } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { FormField } from "../../components/shared/form-field";
import { Checkbox } from "../../components/ui/checkbox";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/cn";

export type Answer = string | boolean | string[];
export type Answers = Record<string, Answer>;

export interface ShownForm {
  questions: FormQuestion[];
  consent: { text: string; required: boolean } | null;
}

/** The errors' key for the consent box; question keys never clash with it. */
export const consentKey = "consent";

export const questionId = (idPrefix: string, key: string) => `${idPrefix}-${key.replace(".", "-")}`;

const autoComplete: Record<string, string> = { firstName: "given-name", lastName: "family-name", companyName: "organization", email: "email", phone: "tel-national" };
const labelClass = "text-meta font-medium text-ink";

/**
 * A web form's questions and consent box, as visitors see them; the builder's preview shows the same. Native selects,
 * because a page inside another site's frame has no room for a floating list, and phones bring their own.
 */
export function FormFields({
  idPrefix,
  form,
  answers,
  onAnswer,
  region,
  onRegionChange,
  consent,
  onConsentChange,
  errors,
  disabled,
}: {
  idPrefix: string;
  form: ShownForm;
  answers: Answers;
  onAnswer: (key: string, value: Answer) => void;
  /** The country a phone number without + is read in. */
  region: string;
  onRegionChange: (region: string) => void;
  consent: boolean;
  onConsentChange: (given: boolean) => void;
  errors: Readonly<Record<string, string>>;
  disabled: boolean;
}) {
  const { questions } = form;
  const either = eitherContact(questions);
  const field = (question: FormQuestion) => (
    <Question
      key={question.key}
      id={questionId(idPrefix, question.key)}
      question={question}
      value={answers[question.key]}
      error={errors[question.key]}
      onChange={(value) => onAnswer(question.key, value)}
      region={region}
      onRegionChange={onRegionChange}
      disabled={disabled}
    />
  );
  const rows: ReactNode[] = [];
  for (let place = 0; place < questions.length; place += 1) {
    const question = questions[place] as FormQuestion;
    const next = questions[place + 1];
    if (either && (question.key === "email" || question.key === "phone")) {
      // Shown once, where the first of the two stands.
      if (question.key !== either[0].key) continue;
      const error = errors[contactGroup];
      const note = `${idPrefix}-contact-note`;
      rows.push(
        <fieldset key={contactGroup} className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={note}>
          <legend className={cn(labelClass, "label-required mb-1 p-0")}>Email or phone</legend>
          {error ? (
            <span id={note} role="alert" className="text-meta">
              {error}
            </span>
          ) : (
            <span id={note} className="text-meta text-ink-muted">
              Enter an email address, a phone number or both.
            </span>
          )}
          <div className="grid gap-4">{either.map(field)}</div>
        </fieldset>,
      );
    } else if (next && isName(question) && isName(next)) {
      rows.push(
        <div key="names" className="grid gap-5 @min-[22rem]:grid-cols-2 @min-[22rem]:gap-4">
          {field(question)}
          {field(next)}
        </div>,
      );
      place += 1;
    } else rows.push(field(question));
  }
  const consentId = questionId(idPrefix, consentKey);
  return (
    <div className="@container grid min-w-0 gap-5">
      {rows}
      {form.consent && (
        <div className="grid gap-1.5">
          <div className="flex items-start gap-3">
            <Checkbox
              id={consentId}
              className="mt-0.5 size-5"
              checked={consent}
              onCheckedChange={(checked) => onConsentChange(checked === true)}
              required={form.consent.required}
              disabled={disabled}
              aria-invalid={Boolean(errors[consentKey])}
              aria-describedby={errors[consentKey] ? `${consentId}-error` : undefined}
            />
            <label htmlFor={consentId} className={cn("min-w-0 text-sm whitespace-pre-line text-ink [overflow-wrap:anywhere]", form.consent.required && "label-required")}>
              {form.consent.text}
            </label>
          </div>
          {errors[consentKey] && (
            <span id={`${consentId}-error`} role="alert" className="text-meta">
              {errors[consentKey]}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const isName = (question: FormQuestion) => question.key === "firstName" || question.key === "lastName";

/** Email and phone when either will do: both are asked and neither is required by itself. */
function eitherContact(questions: readonly FormQuestion[]): [FormQuestion, FormQuestion] | null {
  const [first, second] = questions.filter((question) => question.key === "email" || question.key === "phone");
  return first && second && !first.required && !second.required ? [first, second] : null;
}

/** The control to focus for the first error in the form's own order. */
export function firstInvalid(idPrefix: string, form: ShownForm, errors: Readonly<Record<string, string>>): HTMLElement | null {
  const either = eitherContact(form.questions);
  for (const question of form.questions) {
    const grouped = either?.[0].key === question.key && errors[contactGroup];
    if (!errors[question.key] && !grouped) continue;
    const target = document.getElementById(questionId(idPrefix, question.key));
    return target?.tagName === "FIELDSET" ? target.querySelector("button") : target;
  }
  return errors[consentKey] ? document.getElementById(questionId(idPrefix, consentKey)) : null;
}

interface QuestionProps {
  id: string;
  question: FormQuestion;
  value: Answer | undefined;
  error: string | undefined;
  onChange: (value: Answer) => void;
  region: string;
  onRegionChange: (region: string) => void;
  disabled: boolean;
}

function Question({ id, question, value, error, onChange, region, onRegionChange, disabled }: QuestionProps) {
  const text = typeof value === "string" ? value : "";
  const hint = question.help ?? undefined;
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const common = { id, disabled, required: question.required, "aria-invalid": Boolean(error), "aria-describedby": described };
  switch (question.type) {
    case "LONG_TEXT":
      return (
        <Labelled {...{ id, question, error, hint }}>
          <Textarea {...common} rows={4} maxLength={questionMaxLength(question)} value={text} onChange={(event) => onChange(event.target.value)} />
        </Labelled>
      );
    case "SELECT":
      return (
        <Labelled {...{ id, question, error, hint }}>
          <NativeSelect {...common} value={text} onChange={(event) => onChange(event.target.value)}>
            <option value="">Choose…</option>
            {question.options?.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </Labelled>
      );
    // Three states, because leaving a yes-or-no question open is not a "no".
    case "BOOLEAN":
      return (
        <Labelled {...{ id, question, error, hint }}>
          <NativeSelect
            {...common}
            value={typeof value === "boolean" ? String(value) : ""}
            onChange={(event) => onChange(event.target.value === "" ? "" : event.target.value === "true")}
          >
            <option value="">Choose…</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </NativeSelect>
        </Labelled>
      );
    case "MULTI_SELECT": {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <fieldset id={id} className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={described}>
          <legend className={cn(labelClass, "mb-2 p-0 [overflow-wrap:anywhere]", question.required && "label-required")}>{question.label}</legend>
          {question.options?.map((option) => (
            <div key={option.key} className="flex items-start gap-3">
              <Checkbox
                id={`${id}-${option.key}`}
                className="mt-0.5 size-5"
                disabled={disabled}
                checked={chosen.includes(option.key)}
                onCheckedChange={(checked) => onChange(checked === true ? [...chosen, option.key] : chosen.filter((key) => key !== option.key))}
              />
              <label htmlFor={`${id}-${option.key}`} className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">
                {option.label}
              </label>
            </div>
          ))}
          <Notes id={id} hint={hint} error={error} />
        </fieldset>
      );
    }
    case "PHONE":
      if (question.key === "phone")
        return (
          <Labelled {...{ id, question, error, hint }}>
            <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
              <CountryCode id={`${id}-country`} region={region} onChange={onRegionChange} disabled={disabled} />
              <input
                {...common}
                type="tel"
                autoComplete={autoComplete.phone}
                maxLength={questionMaxLength(question)}
                value={text}
                onChange={(event) => onChange(event.target.value)}
                className="h-(--control-height)"
              />
            </div>
          </Labelled>
        );
  }
  return (
    <FormField
      id={id}
      label={question.label}
      required={question.required}
      disabled={disabled}
      hint={hint}
      error={error}
      value={text}
      onChange={(event) => onChange(event.target.value)}
      autoComplete={autoComplete[question.key] ?? "off"}
      {...inputFor(question)}
    />
  );
}

function inputFor(question: FormQuestion): Partial<ComponentProps<"input">> {
  switch (question.type) {
    case "DATE":
      return { type: "date" };
    case "NUMBER":
    case "MONEY":
      return { inputMode: "decimal", maxLength: questionMaxLength(question) };
    case "EMAIL":
      return { type: "email", autoCapitalize: "none", spellCheck: false, maxLength: questionMaxLength(question) };
    case "PHONE":
      return { type: "tel", maxLength: questionMaxLength(question) };
    case "URL":
      return { type: "url", autoCapitalize: "none", spellCheck: false, maxLength: questionMaxLength(question) };
    default:
      return { type: "text", maxLength: questionMaxLength(question) };
  }
}

function Labelled({ id, question, error, hint, children }: { id: string; question: FormQuestion; error: string | undefined; hint: string | undefined; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id} className={question.required ? "label-required" : undefined}>
        {question.label}
      </label>
      {children}
      <Notes id={id} hint={hint} error={error} />
    </div>
  );
}

function Notes({ id, hint, error }: { id: string; hint: string | undefined; error: string | undefined }) {
  if (error)
    return (
      <span role="alert" id={`${id}-error`} className="text-meta">
        {error}
      </span>
    );
  return hint ? (
    <span id={`${id}-hint`} className="text-meta text-ink-muted">
      {hint}
    </span>
  ) : null;
}

const selectClass =
  "h-(--control-height) w-full min-w-0 cursor-pointer appearance-none truncate rounded-control border border-border bg-surface pr-9 pl-3 font-sans text-[length:inherit] text-ink hover:enabled:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger";

function NativeSelect({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <span className="relative grid min-w-0">
      <select className={cn(selectClass, className)} {...props}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
    </span>
  );
}

/** The list names countries in full; closed, there is room for the code only. */
function CountryCode({ id, region, onChange, disabled }: { id: string; region: string; onChange: (region: string) => void; disabled: boolean }) {
  // Browsers name some countries differently from the server, so the list is made in the browser; until then the
  // chosen country is its only entry.
  const [countries, setCountries] = useState<{ code: string; name: string; calling: string }[]>([]);
  useEffect(() => {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    setCountries(phoneRegions.map((code) => ({ code, name: names.of(code) ?? code, calling: callingCode(code) })).sort((a, b) => a.name.localeCompare(b.name, "en")));
  }, []);
  return (
    <span className="relative grid min-w-0">
      <NativeSelect id={id} aria-label="Phone country" value={region} disabled={disabled} onChange={(event) => onChange(event.target.value)} className="text-transparent">
        <option value="" className="text-ink">
          No country
        </option>
        {countries.length === 0 && region && (
          <option value={region} className="text-ink">
            {region}
          </option>
        )}
        {countries.map((country) => (
          <option key={country.code} value={country.code} className="text-ink">
            {country.name} {country.calling}
          </option>
        ))}
      </NativeSelect>
      <span aria-hidden="true" className={cn("pointer-events-none absolute inset-y-0 left-3 flex items-center whitespace-nowrap", region ? "text-ink" : "text-ink-subtle")}>
        {region ? `${region} ${callingCode(region)}` : "Code"}
      </span>
    </span>
  );
}
