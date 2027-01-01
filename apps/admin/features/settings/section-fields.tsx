"use client";
import { type SettingsSection, billingCurrencies, settingsLimits as limits, settingsSchemas } from "@folio/contracts/platform-settings";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { SelectField, Switch, TextArea, TextField } from "../../components/fields";
import { Icon } from "../../components/ui";
import type { Settings } from "./data";
import { type Fields, type Problems, labelOf } from "./form";

interface Props {
  settings: Settings;
  fields: Fields;
  errors: Problems;
  set: (name: string, value: string | boolean) => void;
}

/** Ties the fields of a section to what is typed. */
function bind(section: SettingsSection, { fields, errors, set }: Props) {
  const text = (name: string) => ({
    name,
    label: labelOf(section, name),
    value: String(fields[name] ?? ""),
    error: errors[name],
    autoComplete: "off",
    onChange: ({ target }: { target: { value: string } }) => set(name, target.value),
  });
  return {
    text,
    whole: (name: string, { min, max }: { min: number; max: number }, after: string, hint?: string) => (
      <TextField {...text(name)} required inputMode="numeric" after={after} hint={`${min} to ${max}.${hint ? ` ${hint}` : ""}`} />
    ),
    toggle: (name: string, detail: string, fixed = false) => (
      <div key={name} className="row between">
        <div>
          <div className="medium small">{labelOf(section, name)}</div>
          <div className="xsmall muted">{detail}</div>
          {errors[name] && (
            <p className="error-text">
              <Icon of={CircleAlert} />
              {errors[name]}
            </p>
          )}
        </div>
        <Switch name={name} label={labelOf(section, name)} disabled={fixed} checked={fields[name] === true} onChange={({ target }) => set(name, target.checked)} />
      </div>
    ),
  };
}

const currencyNames = { USD: "US dollar", EUR: "Euro", GBP: "Pound sterling" };
function General(props: Props) {
  const { text } = bind("general", props);
  const zone = String(props.fields.defaultTimezone);
  const zones = useMemo(() => [...new Set(["UTC", zone, ...Intl.supportedValuesOf("timeZone")])], [zone]);
  return (
    <div className="form-grid">
      <TextField {...text("platformName")} required maxLength={limits.platformName} hint="In the title of every page of the CRM." />
      <TextField {...text("supportEmail")} type="email" maxLength={254} hint="Shown to the members of a suspended business. Empty shows none." />
      <SelectField {...text("defaultTimezone")} required hint="Suggested for a new workspace when the browser names none.">
        {zones.map((name) => (
          <option key={name} value={name}>
            {name.replaceAll("_", " ")}
          </option>
        ))}
      </SelectField>
      <SelectField {...text("billingCurrency")} hint="For new plans. Plans that exist keep theirs.">
        <option value="">As the default plan</option>
        {billingCurrencies.map((code) => (
          <option key={code} value={code}>
            {code} · {currencyNames[code]}
          </option>
        ))}
      </SelectField>
      <TextField {...text("statusPageUrl")} type="url" className="full" maxLength={limits.address} placeholder="https://" hint="Adds “System status” to the help menu of the CRM. Empty shows no link." />
    </div>
  );
}

function Branding(props: Props) {
  const { text, toggle } = bind("branding", props);
  const color = settingsSchemas.branding.shape.accentColor.safeParse(props.fields.accentColor);
  return (
    <>
      <div className="form-grid">
        <TextField {...text("productName")} required maxLength={limits.productName} hint="Beside the logo mark in the CRM." />
        <div>
          <TextField {...text("accentColor")} maxLength={7} placeholder="#1f4fd1" hint="Six digits, dark enough for white text. Empty keeps Folio's own color." />
          {color.success && color.data && (
            <p className="swatch-line xsmall muted">
              <span className="swatch" style={{ background: color.data }}>
                Button
              </span>
              How it looks
            </p>
          )}
        </div>
        <TextArea {...text("emailFooter")} className="full" rows={2} maxLength={limits.emailFooter} hint="Below every email of the platform. Empty adds nothing." />
      </div>
      {toggle("poweredBy", "On lead forms, booking pages and quotes that customers open.")}
    </>
  );
}

function Subscriptions(props: Props) {
  const { text, whole } = bind("subscriptions", props);
  const { plans } = props.settings;
  return (
    <div className="form-grid">
      <SelectField {...text("defaultPlan")} required={plans.length > 0} hint="Its trial is what a new business starts with.">
        {(plans.length === 0 || !props.fields.defaultPlan) && <option value="">{plans.length === 0 ? "No plan is on sale" : "Choose a plan"}</option>}
        {plans.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </SelectField>
      {whole("trialDays", limits.trialDays, "days", "For plans that name no trial of their own.")}
      {whole("graceDays", limits.graceDays, "days", "How long a business keeps working after a failed payment.")}
    </div>
  );
}

const notices: ReadonlyArray<[string, string]> = [
  ["paymentFailed", "Each time a charge fails"],
  ["disputes", "When a payment is disputed, and 2 days before the last day for an answer"],
  ["newBusiness", "Each new workspace"],
  ["suspensions", "When a business is suspended or reactivated"],
  ["incidents", "When an incident opens or ends"],
  ["deadJobs", "When a job ran out of retries"],
  ["accessDecisions", "When an owner approves or denies a request for access"],
  ["unassignedTickets", "When a ticket waits without an administrator"],
  ["weeklySummary", "Every Monday morning"],
];
function Notifications(props: Props) {
  const { toggle } = bind("notifications", props);
  return <>{notices.map(([name, detail]) => toggle(name, detail))}</>;
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title} className="stack">
    <h3 className="section-title">{title}</h3>
    {children}
  </section>
);
function Security(props: Props) {
  const { text, whole, toggle } = bind("security", props);
  const own = props.settings.yourAddress;
  return (
    <>
      <Group title="Platform administrators">
        {toggle("administratorCode", "Every administrator signs in with a code. This cannot be turned off.", true)}
        <div className="form-grid">
          {whole("adminSessionHours", limits.adminSessionHours, "hours")}
          {whole("adminIdleMinutes", limits.adminIdleMinutes, "minutes")}
          <TextArea {...text("allowedNetworks")} className="full mono-input" rows={3} spellCheck={false} hint={`One address or network on each line, like 203.0.113.0/24. Empty allows any network.${own ? ` You are at ${own}.` : ""}`} />
        </div>
      </Group>
      <Group title="Users">
        <div className="form-grid">
          {whole("userPasswordLength", limits.userPasswordLength, "characters", "For new passwords.")}
          {whole("userSessionDays", limits.userSessionDays, "days", "For new sign-ins.")}
          {whole("userLockAfter", limits.userLockAfter, "attempts")}
        </div>
      </Group>
    </>
  );
}

const modes = [
  { value: "OPEN", label: "Open", detail: "Anyone with a verified email" },
  { value: "INVITATION", label: "By invitation", detail: "Only people a business invites can join. No new businesses" },
  { value: "CLOSED", label: "Closed", detail: "No new businesses. People a business invites can still join" },
];
function Registration(props: Props) {
  const { text, whole } = bind("registration", props);
  return (
    <>
      <fieldset>
        <legend>
          {labelOf("registration", "mode")}
          <span className="req" aria-hidden="true">
            *
          </span>
        </legend>
        <div className="radio-cards">
          {modes.map(({ value, label, detail }) => (
            <label key={value} className="radio-card">
              <input type="radio" name="mode" value={value} checked={props.fields.mode === value} onChange={() => props.set("mode", value)} />
              <span>
                <span className="medium">{label}</span>
                <span className="sub">{detail}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="small muted">An email address is always verified before its account can be used.</p>
      <div className="form-grid">
        <TextArea {...text("blockedDomains")} className="full" rows={4} spellCheck={false} hint="One on each line, like example.com. Names below a domain are blocked with it. Nobody can register with such an address." />
        {whole("workspacesPerUser", limits.workspacesPerUser, "workspaces", "How many one user may own.")}
      </div>
    </>
  );
}

function Email(props: Props) {
  const { text } = bind("email", props);
  return (
    <>
      <div className="form-grid">
        <TextField {...text("senderName")} maxLength={limits.senderName} hint="Empty uses the name set on the server." />
        <TextField {...text("senderAddress")} type="email" maxLength={254} hint="It must be verified at the mail service. Empty uses the address set on the server." />
        <TextField {...text("replyTo")} type="email" maxLength={254} hint="Where answers go. Empty sends them to the sender." />
      </div>
      <p className="small muted">The mail service and its login are set on the server and are never shown here.</p>
    </>
  );
}

const forms: Record<SettingsSection, (props: Props) => ReactNode> = { general: General, branding: Branding, subscriptions: Subscriptions, notifications: Notifications, security: Security, registration: Registration, email: Email };
export function SectionFields({ section, ...props }: Props & { section: SettingsSection }) {
  const Form = forms[section];
  return <Form {...props} />;
}
