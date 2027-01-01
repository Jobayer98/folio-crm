"use client";
import type { FormDefinition, FormField } from "@folio/contracts/capture-forms";
import { formLimits } from "@folio/contracts/capture-forms";
import { ArrowDown, ArrowUp, ChevronLeft, CircleAlert, Ellipsis, Pause, Pencil, Play, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { CopyField } from "../../components/shared/copy-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField as TextField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Fact } from "../../components/shared/record-layout";
import { SelectField } from "../../components/shared/select-field";
import { BackSkeleton, FactsSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/cn";
import { useFocusRefused } from "../../lib/focus";
import { isRecordId } from "../../lib/record-id";
import { type CustomField, useCustomFields, usePickList } from "../customization/public";
import { formatDay } from "../engagement/public";
import { FormFields } from "../public-form/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { acquisitionApi, type CaptureFormDetail } from "./api";
import { type FormDraft, addable, definitionOf, draftOf, eitherContact, folioFieldName, lockedRequired, questionsOf, sitesError, withoutField } from "./form-draft";
import { captureFailure, lastSevenDaysText, newLeadsGoTo, sourceStatusLabel } from "./labels";
import { useCaptureCommand, useCaptureForm } from "./queries";
import { SourceDialog } from "./source-dialog";
import { RecentSubmissions } from "./submissions";

const card = "grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5";
const nothing = () => undefined;

export function FormBuilderSkeleton() {
  return (
    <div className="grid max-w-record min-w-0 gap-6" aria-hidden="true">
      <BackSkeleton label="Integrations" />
      <div className="grid gap-1">
        <TextSkeleton line="h-7" className="w-56" />
        <TextSkeleton line="h-4" className="w-72" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <FactsSkeleton title="Fields" labels={["First name", "Last name", "Email", "Phone"]} />
        <FactsSkeleton title="Preview" labels={["Title", "Fields"]} />
      </div>
    </div>
  );
}

/** One web form: what it asks, what happens after, how to share it, and what visitors see, side by side. */
export function FormBuilder() {
  const workspaceId = useWorkspaceId();
  const { sourceId } = useParams<{ sourceId: string }>();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("integrations.read"));
  const settings = useWorkspaceSettings(workspaceId);
  const form = useCaptureForm(workspaceId, sourceId, allowed);
  const custom = useCustomFields(workspaceId, "LEAD");
  const canManage = Boolean(membership.data?.permissions.includes("integrations.manage"));

  const back = (
    <Link href={`/w/${workspaceId}/settings/integrations`} className="inline-flex items-center gap-1 justify-self-start text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Integrations
    </Link>
  );
  if ((membership.data && !allowed) || !isRecordId(sourceId) || (form.error instanceof ApiFailure && form.error.status === 404)) {
    return (
      <div className="grid max-w-content gap-6">
        {allowed && back}
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <h1 className="m-0 text-base font-semibold text-ink">Page not found</h1>
          <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or you don't have access to this page.</p>
        </div>
      </div>
    );
  }
  const failed = [membership, settings, form, custom].find((query) => failureScope(query) === "load");
  if (failed) {
    return (
      <div className="grid max-w-content gap-6">
        {back}
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  if (!form.data || !settings.data || !custom.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the form" />
        <FormBuilderSkeleton />
      </div>
    );
  }
  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failureScope(form) === "refresh" && <RefreshFailure requestId={failureReference(form.error)} onRetry={() => void form.refetch()} />}
      <Builder form={form.data} custom={custom.data} zone={settings.data.timezone} region={settings.data.defaultPhoneRegion ?? ""} workspaceName={settings.data.name} canManage={canManage} />
    </div>
  );
}

interface Editing {
  /** The version the draft started from: a later one means someone else saved. */
  from: number;
  draft: FormDraft;
}

function Builder({
  form,
  custom,
  zone,
  region,
  workspaceName,
  canManage,
}: {
  form: CaptureFormDetail;
  custom: readonly CustomField[];
  zone: string;
  region: string;
  workspaceName: string;
  canManage: boolean;
}) {
  const workspaceId = useWorkspaceId();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<"settings" | "archive" | "address" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const leadSources = usePickList(workspaceId, "LEAD_SOURCE");
  const save = useCaptureCommand(workspaceId, (definition: FormDefinition) => acquisitionApi.saveForm(workspaceId, form.id, { expectedVersion: form.version, ...definition }));
  const move = useCaptureCommand(workspaceId, (action: "activate" | "pause" | "archive") => acquisitionApi.move(workspaceId, form.id, action, form.version));
  const rotate = useCaptureCommand(workspaceId, () => acquisitionApi.rotateForm(workspaceId, form.id, form.version));

  const editable = canManage && form.status !== "ARCHIVED";
  const draft = editing?.draft ?? draftOf(form);
  const dirty = editing !== null && JSON.stringify(editing.draft) !== JSON.stringify(draftOf(form));
  const overtaken = dirty && editing.from !== form.formVersion && !save.isPending;
  const change = (part: Partial<FormDraft>) => {
    setEditing((previous) => ({ from: previous?.from ?? form.formVersion, draft: { ...(previous?.draft ?? draftOf(form)), ...part } }));
    // A message goes with the change that answers it; the next save checks everything again.
    setErrors({});
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const focusRefused = useFocusRefused(save.isPending, () => document.querySelector<HTMLElement>('#form-builder [aria-invalid="true"], #form-builder [data-problem]'));
  const refuse = (found: Record<string, string>) => {
    setErrors(found);
    focusRefused();
  };
  const submit = () => {
    const result = definitionOf(draft);
    if (!result.ok) return refuse(result.errors);
    save.mutate(result.definition, {
      onSuccess: (saved) => {
        setEditing(null);
        setErrors({});
        setToast(saved.status === "ACTIVE" ? `Version ${saved.formVersion} saved. Visitors see it now.` : `Version ${saved.formVersion} saved`);
      },
      onError: (error) => {
        if (error instanceof ApiFailure && Object.keys(error.details).length > 0) refuse(error.details);
      },
    });
  };
  const run = (action: "activate" | "pause" | "archive", message: string) =>
    move.mutate(action, {
      onSuccess: () => {
        setToast(message);
        setDialog(null);
      },
    });

  const status = sourceStatusLabel[form.status] ?? { label: form.status, tone: "neutral" as const };
  const located = Object.keys(errors).length > 0;
  const failure = save.error && !overtaken && !located ? save.error : move.error && dialog !== "archive" ? move.error : null;
  return (
    <>
      <header className="flex flex-wrap items-start gap-3">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2 className="m-0 flex flex-wrap items-center gap-2 text-lg font-semibold text-ink [overflow-wrap:anywhere]">
            {form.displayName}
            <Badge tone={status.tone}>{status.label}</Badge>
          </h2>
          <p className="m-0 text-sm text-ink-muted">
            Version {form.formVersion}, saved {formatDay(form.savedAt, zone)}
            {form.savedByName && ` by ${form.savedByName}`} · {lastSevenDaysText(form.lastSevenDays)}
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="text-danger" onClick={() => setDialog("archive")}>
              Archive
            </Button>
            {form.status === "ACTIVE" ? (
              <Button
                pending={move.isPending && move.variables === "pause"}
                pendingLabel="Pausing…"
                onClick={() => run("pause", "Form paused. Its address shows “Form not found” until you resume.")}
              >
                <Pause aria-hidden="true" />
                Pause
              </Button>
            ) : (
              <Button
                disabled={dirty}
                aria-describedby={dirty ? "activate-note" : undefined}
                pending={move.isPending && move.variables === "activate"}
                pendingLabel={form.status === "PAUSED" ? "Resuming…" : "Activating…"}
                onClick={() => run("activate", "The form is active. Its link works now.")}
              >
                <Play aria-hidden="true" />
                {form.status === "PAUSED" ? "Resume" : "Activate"}
              </Button>
            )}
            <Button variant="primary" disabled={!dirty || overtaken} pending={save.isPending} pendingLabel="Saving…" onClick={submit}>
              Save
            </Button>
          </div>
        )}
      </header>
      {editable && dirty && !overtaken && (
        <p id="activate-note" role="status" className="m-0 -mt-3 text-sm text-ink-muted">
          You have unsaved changes.{form.status !== "ACTIVE" && " Save them before you turn the form on."}
        </p>
      )}
      {overtaken && (
        <Notice>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            Someone saved version {form.formVersion} while you were editing. Load it to go on; your unsaved changes will be lost.
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setErrors({});
                save.reset();
              }}
            >
              Load the latest version
            </Button>
          </span>
        </Notice>
      )}
      {failure && <ErrorState message={captureFailure(failure)} requestId={failureReference(failure)} />}
      {form.attentionCode === "ASSIGNEE_INACTIVE" && <Notice>The member new leads go to was deactivated. Choose someone else, or Nobody, in the lead settings.</Notice>}
      {form.attentionCode === "MAPPING_REJECTS" && <Notice>Many recent submissions were rejected. See the reasons under Recent submissions.</Notice>}

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <div className="grid min-w-0 gap-6">
          {/* A disabled fieldset turns every control in it off for members who may only look. */}
          <fieldset id="form-builder" disabled={!editable || save.isPending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
            <legend className="sr-only">Form content</legend>
            <FieldsCard draft={draft} custom={custom} errors={errors} onChange={change} editable={editable} />
            <section aria-labelledby="consent-title" className={card}>
              <div className="flex items-start gap-3">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <h3 id="consent-title" className="m-0 text-base font-semibold text-ink">
                    Consent
                  </h3>
                  <p id="consent-note" className="m-0 text-sm text-ink-muted">
                    A box visitors tick, with your own wording. Folio keeps which version each person saw.
                  </p>
                </div>
                <Switch aria-label="Ask for consent" aria-describedby="consent-note" checked={draft.consentOn} onCheckedChange={(consentOn) => change({ consentOn })} />
              </div>
              {draft.consentOn && (
                <>
                  <Area
                    id="form-consent"
                    label="Text next to the box"
                    required
                    rows={3}
                    maxLength={formLimits.consent}
                    value={draft.consentText}
                    error={errors["consent.text"]}
                    onChange={(consentText) => change({ consentText })}
                  />
                  <div className="flex items-center gap-2">
                    <Checkbox id="form-consent-required" checked={draft.consentRequired} onCheckedChange={(checked) => change({ consentRequired: checked === true })} />
                    <label htmlFor="form-consent-required" className="text-sm text-ink">
                      Visitors must tick it to send the form
                    </label>
                  </div>
                </>
              )}
            </section>
            <section aria-labelledby="after-title" className={card}>
              <h3 id="after-title" className="m-0 text-base font-semibold text-ink">
                After sending
              </h3>
              <Area
                id="form-message"
                label="Message"
                required
                rows={2}
                maxLength={formLimits.successMessage}
                value={draft.successMessage}
                error={errors.successMessage}
                onChange={(successMessage) => change({ successMessage })}
              />
              <TextField
                id="form-redirect"
                label="Then send the visitor to"
                type="url"
                inputMode="url"
                placeholder="https://www.example.com/thank-you"
                maxLength={formLimits.redirectUrl}
                value={draft.redirectUrl}
                error={errors.redirectUrl}
                hint="Optional. An https address on one of the sites below."
                onChange={(event) => change({ redirectUrl: event.target.value })}
              />
            </section>
            <section aria-labelledby="sites-title" className={card}>
              <h3 id="sites-title" className="m-0 text-base font-semibold text-ink">
                Your websites
              </h3>
              <Area
                id="form-sites"
                label="Sites that may show this form"
                rows={3}
                value={draft.sites}
                placeholder="https://www.example.com"
                error={sitesError(errors, draft)}
                hint={`One address per line, up to ${formLimits.origins}. No other site can show the form inside its pages. The link works everywhere.`}
                onChange={(sites) => change({ sites })}
              />
            </section>
          </fieldset>

          <section aria-labelledby="lead-title" className={card}>
            <div className="flex items-center gap-3">
              <h3 id="lead-title" className="m-0 flex-1 text-base font-semibold text-ink">
                Lead settings
              </h3>
              {editable && (
                <Button size="sm" variant="ghost" onClick={() => setDialog("settings")}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
              )}
            </div>
            <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-3">
              <Fact label="Form name">{form.displayName}</Fact>
              <Fact label="Lead source">{leadSources.label(form.leadSource)}</Fact>
              <Fact label="New leads go to">{newLeadsGoTo(form)}</Fact>
            </dl>
          </section>

          {form.status !== "ARCHIVED" && (
            <section aria-labelledby="share-title" className={card}>
              <div className="flex items-start gap-3">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <h3 id="share-title" className="m-0 text-base font-semibold text-ink">
                    Share
                  </h3>
                  <p className="m-0 text-sm text-ink-muted">
                    {form.status === "ACTIVE" ? "Add utm_source, utm_medium or utm_campaign to the link to see which advert brought each lead." : "The link works once the form is active."}
                  </p>
                </div>
                {editable && (
                  <Button size="sm" variant="ghost" onClick={() => setDialog("address")}>
                    <RefreshCw aria-hidden="true" />
                    New address
                  </Button>
                )}
              </div>
              <CopyField id="form-link" label="Link" value={form.publicUrl} />
              {form.allowedOrigins.length > 0 ? (
                <CopyField id="form-embed" label="Code for your website" value={form.embedCode} hint="Paste it where the form should appear." />
              ) : (
                <p className="m-0 text-sm text-ink-muted">To show the form inside your website, add your site's address above and save.</p>
              )}
            </section>
          )}

          <section aria-label="Submissions" className={card}>
            <RecentSubmissions sourceId={form.id} zone={zone} empty="Nothing has been sent yet." />
          </section>
        </div>
        <Preview draft={draft} custom={custom} region={region} workspaceName={workspaceName} />
      </div>

      {dialog === "settings" && <SourceDialog source={form} open onOpenChange={(open) => setDialog(open ? "settings" : null)} onDone={() => setToast("Lead settings saved")} />}
      <ConfirmDialog
        open={dialog === "address"}
        onOpenChange={(open) => {
          setDialog(open ? "address" : null);
          if (!open) rotate.reset();
        }}
        title="Give the form a new address?"
        description="The current link and the code on your website stop working at once. You will need to replace both."
        confirmLabel="New address"
        pendingLabel="Changing…"
        pending={rotate.isPending}
        error={rotate.error ? { message: captureFailure(rotate.error), requestId: failureReference(rotate.error) } : null}
        onConfirm={() =>
          rotate.mutate(undefined, {
            onSuccess: () => {
              setToast("The form has a new address. Replace the old link and code.");
              setDialog(null);
            },
          })
        }
      />
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => {
          setDialog(open ? "archive" : null);
          if (!open) move.reset();
        }}
        title={`Archive ${form.displayName}?`}
        description="The form stops working and can't be turned on again. Leads it created stay."
        confirmLabel="Archive"
        pendingLabel="Archiving…"
        pending={move.isPending}
        error={move.error && dialog === "archive" ? { message: captureFailure(move.error), requestId: failureReference(move.error) } : null}
        onConfirm={() => run("archive", `${form.displayName} archived`)}
      />
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 text-ink">{children}</span>
    </div>
  );
}

function Area({
  id,
  label,
  hint,
  error,
  onChange,
  required,
  ...props
}: {
  id: string;
  label: string;
  value: string;
  rows: number;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
  hint?: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={cn("text-meta font-medium text-ink", required && "label-required")}>
        {label}
      </label>
      <Textarea
        {...props}
        id={id}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <span role="alert" id={`${id}-error`} className="text-meta">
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

function FieldsCard({
  draft,
  custom,
  errors,
  onChange,
  editable,
}: {
  draft: FormDraft;
  custom: readonly CustomField[];
  errors: Readonly<Record<string, string>>;
  onChange: (part: Partial<FormDraft>) => void;
  editable: boolean;
}) {
  const { fields } = draft;
  const [moved, setMoved] = useState("");
  const choices = addable(draft, custom);
  const setField = (place: number, part: Partial<FormField>) => onChange({ fields: fields.map((field, index) => (index === place ? { ...field, ...part } : field)) });
  const moveTo = (place: number, target: number) => {
    const next = [...fields];
    const [field] = next.splice(place, 1);
    if (!field) return;
    next.splice(target, 0, field);
    onChange({ fields: next });
    setMoved(`${field.label} moved to position ${target + 1} of ${fields.length}.`);
  };
  return (
    <section aria-labelledby="fields-title" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="grid gap-4 p-5">
        <h3 id="fields-title" className="m-0 text-base font-semibold text-ink">
          Content
        </h3>
        <TextField
          id="form-title"
          label="Title visitors see"
          required
          maxLength={formLimits.title}
          value={draft.title}
          error={errors.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </div>
      <div className="flex items-center gap-3 border-t border-border-subtle px-5 py-3">
        <h4 className="m-0 flex-1 text-sm font-semibold text-ink">Fields</h4>
        {editable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" disabled={choices.length === 0 || fields.length >= formLimits.fields}>
                <Plus aria-hidden="true" />
                Add field
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {choices.map((field) => (
                <DropdownMenuItem key={field.key} onSelect={() => onChange({ fields: [...fields, field] })}>
                  {folioFieldName(field.key, custom)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {errors.fields && (
        <p role="alert" data-problem tabIndex={-1} className="m-0 px-5 pb-3 text-meta">
          {errors.fields}
        </p>
      )}
      <ol aria-label="Fields on the form" className="m-0 list-none divide-y divide-border-subtle border-t border-border-subtle p-0">
        {fields.map((field, place) => (
          <FieldRow
            key={field.key}
            field={field}
            place={place}
            fields={fields}
            custom={custom}
            errors={errors}
            editable={editable}
            onChange={(part) => setField(place, part)}
            onMove={(target) => moveTo(place, target)}
            onRemove={() => onChange({ fields: withoutField(fields, field.key) })}
          />
        ))}
      </ol>
      <span role="status" className="sr-only">
        {moved}
      </span>
    </section>
  );
}

function FieldRow({
  field,
  place,
  fields,
  custom,
  errors,
  editable,
  onChange,
  onMove,
  onRemove,
}: {
  field: FormField;
  place: number;
  fields: readonly FormField[];
  custom: readonly CustomField[];
  errors: Readonly<Record<string, string>>;
  editable: boolean;
  onChange: (part: Partial<FormField>) => void;
  onMove: (target: number) => void;
  onRemove: () => void;
}) {
  const id = `field-${field.key.replace(".", "-")}`;
  const name = folioFieldName(field.key, custom);
  const own = custom.find((entry) => `custom.${entry.key}` === field.key);
  const locked = lockedRequired(field, fields);
  const problem = (part: string) => errors[`fields.${place}.${part}`];
  const rowProblem = problem("key") ?? problem("required") ?? problem("hidden");
  const note = locked ?? (eitherContact(field, fields) ? "Email or phone, either one" : null);
  return (
    <li className="grid gap-3 px-5 py-3">
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center">
        <div className="grid gap-1">
          <Input
            id={`${id}-label`}
            aria-label={`Label for ${name}`}
            maxLength={formLimits.label}
            value={field.label}
            aria-invalid={Boolean(problem("label"))}
            aria-describedby={problem("label") ? `${id}-label-error` : undefined}
            onChange={(event) => onChange({ label: event.target.value })}
            className="text-sm"
          />
          {problem("label") && (
            <span role="alert" id={`${id}-label-error`} className="text-meta">
              {problem("label")}
            </span>
          )}
        </div>
        <div className="grid min-w-0">
          <span className="text-sm text-ink [overflow-wrap:anywhere]">
            <span className="sr-only">Position {place + 1}: </span>
            {name}
          </span>
          {note && (
            <span id={`${id}-note`} className="text-xs text-ink-muted">
              {note}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {field.hidden ? (
            <span className="flex w-28 items-center">
              <Badge tone="outline">Hidden</Badge>
            </span>
          ) : (
            <span className="flex w-28 items-center gap-2">
              <Switch
                id={`${id}-required`}
                checked={field.required}
                aria-disabled={locked !== null}
                aria-describedby={note ? `${id}-note` : undefined}
                aria-label={`${name}: required`}
                onCheckedChange={(required) => locked === null && onChange({ required })}
              />
              <span aria-hidden="true" className="text-xs text-ink-muted">
                {field.required ? "Required" : "Optional"}
              </span>
            </span>
          )}
          {editable && (
            <span className="flex max-md:flex-1 max-md:justify-end">
              <Button variant="ghost" size="icon" className="size-9" disabled={place === 0} aria-label={`Move ${name} up`} onClick={() => onMove(place - 1)}>
                <ArrowUp aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" className="size-9" disabled={place === fields.length - 1} aria-label={`Move ${name} down`} onClick={() => onMove(place + 1)}>
                <ArrowDown aria-hidden="true" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${name}`}>
                    <Ellipsis aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {!field.hidden && (
                    <DropdownMenuItem onSelect={() => onChange({ help: field.help === null ? "" : null })}>{field.help === null ? "Add help text" : "Remove help text"}</DropdownMenuItem>
                  )}
                  {own?.type === "SELECT" && (
                    <DropdownMenuItem onSelect={() => onChange(field.hidden ? { hidden: false, value: null } : { hidden: true, required: false, help: null })}>
                      {field.hidden ? "Show to visitors" : "Hide and always send one value"}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem className="text-danger" disabled={field.key === "lastName"} onSelect={onRemove}>
                    Remove from the form
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          )}
        </div>
      </div>
      {field.hidden && (
        <SelectField
          id={`${id}-value`}
          label="Value it always sends"
          required
          className="max-w-96"
          value={field.value ?? ""}
          emptyLabel="Choose a value"
          options={(own?.options ?? []).filter((option) => !option.archived || option.key === field.value).map((option) => ({ value: option.key, label: option.label }))}
          disabled={!editable}
          error={problem("value")}
          hint="Visitors never see this field."
          onValueChange={(value) => onChange({ value: value || null })}
        />
      )}
      {field.help !== null && !field.hidden && (
        <TextField
          id={`${id}-help`}
          label={`Help text under “${field.label || name}”`}
          maxLength={formLimits.help}
          value={field.help}
          error={problem("help")}
          onChange={(event) => onChange({ help: event.target.value })}
        />
      )}
      {rowProblem && (
        <span role="alert" data-problem tabIndex={-1} className="text-meta">
          {rowProblem}
        </span>
      )}
    </li>
  );
}

/** What visitors will see, from the draft. It takes no input: the real page is one click away. */
function Preview({ draft, custom, region, workspaceName }: { draft: FormDraft; custom: readonly CustomField[]; region: string; workspaceName: string }) {
  const [phone, setPhone] = useState(false);
  const shown = {
    questions: questionsOf(draft.fields, custom),
    consent: draft.consentOn ? { text: draft.consentText.trim() || "Your consent text", required: draft.consentRequired } : null,
  };
  return (
    <section aria-labelledby="preview-title" className="min-w-0 rounded-surface border border-border-subtle bg-surface xl:sticky xl:top-20">
      <div className="flex items-center gap-3 border-b border-border-subtle px-5 py-3">
        <h3 id="preview-title" className="m-0 flex-1 text-base font-semibold text-ink">
          Preview
        </h3>
        <fieldset className="segmented">
          <legend className="sr-only">Preview width</legend>
          <button type="button" className="segmented-item" aria-pressed={!phone} onClick={() => setPhone(false)}>
            Desktop
          </button>
          <button type="button" className="segmented-item" aria-pressed={phone} onClick={() => setPhone(true)}>
            Phone
          </button>
        </fieldset>
      </div>
      <div className="p-5 xl:max-h-[calc(100svh-12rem)] xl:overflow-y-auto">
        <div inert data-preview className={cn("mx-auto grid w-full gap-6", phone ? "max-w-80" : "max-w-112")}>
          <header className="grid gap-1 [overflow-wrap:anywhere]">
            <p className="m-0 text-sm text-ink-muted">{workspaceName}</p>
            <p className="m-0 text-xl font-semibold tracking-tight text-ink">{draft.title.trim() || "Title"}</p>
          </header>
          <FormFields
            idPrefix="preview"
            form={shown}
            answers={{}}
            onAnswer={nothing}
            region={region}
            onRegionChange={nothing}
            consent={false}
            onConsentChange={nothing}
            errors={{}}
            disabled={false}
          />
          <Button variant="primary" className="w-full">
            Send
          </Button>
        </div>
      </div>
    </section>
  );
}
