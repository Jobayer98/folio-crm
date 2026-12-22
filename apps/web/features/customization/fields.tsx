"use client";
import {
  createCustomFieldInput,
  customFieldLimit,
  fieldKeyFromLabel,
  hasOptions,
  keyFromLabel,
  updateCustomFieldInput,
} from "@folio/contracts/customization";
import { ArrowDown, ArrowUp, Ellipsis, ListPlus, Plus, Trash2 } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { SelectField } from "../../components/shared/select-field";
import { BadgeSkeleton, MenuSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { Textarea } from "../../components/ui/textarea";
import { ApiFailure, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { customizationApi, type CreateCustomFieldBody, type CustomField, type CustomFieldEntity, type CustomFieldType } from "./api";
import { entityTabs, fieldFailure, typeCopy, typeSummary } from "./labels";
import { PickList } from "./pick-lists";
import { useCustomFields, useOptionCommand } from "./queries";

const types = Object.keys(typeCopy) as CustomFieldType[];
const scales = ["0", "1", "2", "3", "4", "5", "6"].map((value) => ({ value, label: value === "1" ? "1 decimal" : `${value} decimals` }));

/**
 * Settings → Customization → Fields: one record type's own fields at a time. Owners and Admins create, edit, reorder,
 * archive and restore them; key, type and decimals are fixed once saved (BR-CFG-004), and nothing is deleted, so
 * records keep their values (BR-CFG-006).
 */
export function FieldsSection({ canManage, onDone }: { canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [entity, setEntity] = useState<CustomFieldEntity>("LEAD");
  const [creating, setCreating] = useState(false);
  const query = useCustomFields(workspaceId, entity);
  const tab = entityTabs.find((entry) => entry.value === entity) ?? entityTabs[0];
  const all = query.data ?? [];
  const active = all.filter((field) => !field.archived);
  const archived = all.filter((field) => field.archived);
  const full = all.length >= customFieldLimit;
  const move = useOptionCommand(workspaceId, (fieldIds: string[]) => customizationApi.reorderFields(workspaceId, entity, fieldIds));
  const restore = useOptionCommand(workspaceId, (field: CustomField) => customizationApi.moveField(workspaceId, field, "restore"));
  const scope = failureScope(query);
  const failure = fieldFailure(move.error ?? restore.error);
  const busy = move.isPending || restore.isPending;
  const moveTo = (index: number, target: number) => {
    const ids = active.map((field) => field.id);
    const [id] = ids.splice(index, 1);
    if (!id) return;
    ids.splice(target, 0, id);
    move.mutate(ids, { onSuccess: () => onDone(`${active[index]?.label} moved to position ${target + 1}.`) });
  };

  return (
    <section aria-labelledby="custom-fields" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <header className="flex flex-wrap items-start gap-3 border-b border-border-subtle px-4 py-3">
        <div className="grid min-w-0 flex-1 basis-64 gap-0.5">
          <h2 id="custom-fields" className="m-0 text-base font-semibold">
            Fields
          </h2>
          <p className="m-0 text-sm text-ink-muted">
            {query.data
              ? `${all.length} of ${customFieldLimit} fields on ${tab?.plural}, archived ones included. They show after the built-in fields.`
              : "Your own fields, shown after the built-in fields on forms and record pages."}
          </p>
        </div>
        {canManage && active.length > 0 && (
          <Button variant="primary" size="sm" disabled={full} onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            New field
          </Button>
        )}
      </header>
      <div className="border-b border-border-subtle px-4 py-3">
        <fieldset className="segmented">
          <legend className="sr-only">Record type</legend>
          {entityTabs.map((entry) => (
            <button
              key={entry.value}
              type="button"
              aria-pressed={entity === entry.value}
              onClick={() => setEntity(entry.value)}
              className="segmented-item"
            >
              {entry.label}
            </button>
          ))}
        </fieldset>
      </div>
      {scope === "load" ? (
        <div className="p-4">
          <ErrorState message={fieldFailure(query.error)?.message ?? ""} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
        </div>
      ) : !query.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading fields" />
          <FieldRowsSkeleton />
        </div>
      ) : (
        <>
          {scope === "refresh" && (
            <div className="px-4 pt-3">
              <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
            </div>
          )}
          {active.length === 0 ? (
            <div className="grid justify-items-center gap-3 px-6 py-10 text-center">
              <ListPlus className="size-8 text-ink-subtle" aria-hidden="true" />
              <h3 className="m-0 text-base font-semibold">No fields of your own on {tab?.plural} yet</h3>
              <p className="m-0 max-w-md text-sm text-ink-muted">
                {canManage
                  ? "Add the details your team records, such as what a customer buys or how much."
                  : "Owners and Admins add fields here."}
              </p>
              {canManage && (
                <Button variant="primary" disabled={full} onClick={() => setCreating(true)}>
                  <Plus aria-hidden="true" />
                  New field
                </Button>
              )}
            </div>
          ) : (
            <ol className="m-0 list-none divide-y divide-border-subtle p-0" aria-label={`Fields on ${tab?.plural}`}>
              {active.map((field, index) => (
                <FieldRow
                  key={field.id}
                  field={field}
                  index={index}
                  count={active.length}
                  canManage={canManage}
                  busy={busy}
                  onMove={(target) => moveTo(index, target)}
                  onDone={onDone}
                />
              ))}
            </ol>
          )}
          {failure && (
            <div className="px-4 pb-3">
              <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />
            </div>
          )}
          {archived.length > 0 && (
            <details className="border-t border-border-subtle px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-ink-muted">Archived fields ({archived.length})</summary>
              <ul className="m-0 mt-2 grid list-none gap-2 p-0">
                {archived.map((field) => (
                  <li key={field.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="grid min-w-0 flex-1 basis-40">
                      <span className="[overflow-wrap:anywhere]">{field.label}</span>
                      <span className="text-sm text-ink-muted">{typeSummary(field)}. Values are kept and shown read-only.</span>
                    </span>
                    {canManage && (
                      <Button
                        size="sm"
                        disabled={busy}
                        pending={restore.isPending && restore.variables?.id === field.id}
                        pendingLabel="Restoring…"
                        onClick={() => restore.mutate(field, { onSuccess: () => onDone(`“${field.label}” restored as the last field.`) })}
                      >
                        Restore
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {creating && <CreateFieldDialog entity={entity} onClose={() => setCreating(false)} onDone={onDone} />}
    </section>
  );
}

function FieldRow({
  field,
  index,
  count,
  canManage,
  busy,
  onMove,
  onDone,
}: {
  field: CustomField;
  index: number;
  count: number;
  canManage: boolean;
  busy: boolean;
  onMove: (target: number) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"edit" | "options" | "archive" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The row leaves the active list once archived; confirm inside the command (a component's own callbacks are dropped).
  const archive = useOptionCommand(workspaceId, async () => {
    await customizationApi.moveField(workspaceId, field, "archive");
    onDone(`“${field.label}” archived. Its values are kept.`);
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <span className="w-6 text-sm text-ink-subtle tabular-nums" aria-hidden="true">
        {index + 1}
      </span>
      <span className="grid min-w-0 flex-1 basis-40">
        <span className="font-medium [overflow-wrap:anywhere]">
          <span className="sr-only">Position {index + 1}: </span>
          {field.label}
        </span>
        <span className="text-sm text-ink-muted tabular-nums">
          <span className="sr-only">Key </span>
          {field.key}
        </span>
      </span>
      <span className="text-sm text-ink-muted md:w-44">{typeSummary(field)}</span>
      <Badge tone={field.required ? "accent" : "outline"}>{field.required ? "Required" : "Optional"}</Badge>
      {canManage && (
        <div className="flex gap-1">
          <Button variant="ghost" size="icon" className="size-9" disabled={busy || index === 0} aria-label={`Move ${field.label} up`} onClick={() => onMove(index - 1)}>
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={busy || index === count - 1}
            aria-label={`Move ${field.label} down`}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${field.label}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
              {field.options && <DropdownMenuItem onSelect={() => setDialog("options")}>Options…</DropdownMenuItem>}
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("archive")}>
                Archive…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {dialog === "edit" && <EditFieldDialog field={field} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />}
      {dialog === "options" && <OptionsDialog field={field} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />}
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => {
          if (open) return;
          archive.reset();
          setDialog(null);
        }}
        title={`Archive ${field.label}?`}
        description="It leaves forms and lists. Records keep their values, shown read-only under Archived fields. Nothing is deleted, and you can restore it later."
        confirmLabel="Archive field"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={fieldFailure(archive.error)}
        returnFocusTo={trigger}
        onConfirm={() => archive.mutate(undefined, { onSuccess: () => setDialog(null) })}
      />
    </li>
  );
}

type OptionDraft = { label: string; key: string; keyEdited: boolean };
type Errors = Partial<Record<"label" | "key" | "type" | "numberScale" | "options" | "helpText", string>>;

/** The new-field dialog: label, key (follows the label until edited), type, its decimals or options, help and required. */
function CreateFieldDialog({ entity, onClose, onDone }: { entity: CustomFieldEntity; onClose: () => void; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [requestKey] = useState(() => crypto.randomUUID());
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [type, setType] = useState<CustomFieldType>("TEXT");
  const [scale, setScale] = useState("0");
  const [options, setOptions] = useState<OptionDraft[]>([{ label: "", key: "", keyEdited: false }]);
  const [helpText, setHelpText] = useState("");
  const [required, setRequired] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const save = useOptionCommand(workspaceId, (body: CreateCustomFieldBody) => customizationApi.createField(workspaceId, body, requestKey));
  const shownKey = keyEdited ? key : fieldKeyFromLabel(label);
  const withOptions = hasOptions(type);
  const tab = entityTabs.find((entry) => entry.value === entity);
  const server = save.error instanceof ApiFailure ? save.error : null;
  const onFields = server !== null && Object.keys(server.details).length > 0;
  const shown: Errors = { ...(onFields ? (server.details as Errors) : {}), ...errors };
  const failure = onFields ? null : fieldFailure(save.error);
  const optionKey = (option: OptionDraft) => (option.keyEdited ? option.key : keyFromLabel(option.label));
  const updateOption = (index: number, change: Partial<OptionDraft>) =>
    setOptions((current) => current.map((option, place) => (place === index ? { ...option, ...change } : option)));

  const submit = () => {
    const body = {
      entity,
      key: shownKey,
      label,
      type,
      required,
      helpText: helpText.trim() ? helpText : null,
      ...(type === "NUMBER" ? { numberScale: Number(scale) } : {}),
      ...(withOptions ? { options: options.map((option) => ({ key: optionKey(option), label: option.label })) } : {}),
    };
    const parsed = createCustomFieldInput.safeParse(body);
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]) as keyof Errors;
        if (!next[field]) next[field] = issue.path[0] === "options" && issue.path.length > 1 ? "Give every option a label and a key." : issue.message;
      }
      setErrors(next);
      const first = (["label", "key", "options", "helpText"] as const).find((field) => next[field]);
      if (first) document.getElementById(first === "options" ? "field-option-0-label" : `field-${first === "helpText" ? "help" : first}`)?.focus();
      return;
    }
    setErrors({});
    save.mutate(body as CreateCustomFieldBody, {
      onSuccess: (created) => {
        onDone(`Field “${created.label}” added to ${tab?.plural}.`);
        onClose();
      },
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`New field on ${tab?.plural}`}
        description="Fields marked * are required. The key, type and decimals cannot change once saved."
        className="w-[min(44rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <div className="grid gap-5 md:grid-cols-2">
              <FormField
                id="field-label"
                label="Label"
                required
                value={label}
                maxLength={60}
                onChange={(event) => {
                  setLabel(event.target.value);
                  save.reset();
                }}
                error={shown.label}
              />
              <FormField
                id="field-key"
                label="Key"
                required
                value={shownKey}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                hint="Used by imports, filters and the API."
                onChange={(event) => {
                  setKey(event.target.value.toLowerCase());
                  setKeyEdited(true);
                  save.reset();
                }}
                error={shown.key}
              />
            </div>
            <RadioGroupField
              name="field-type"
              legend="Type"
              required
              value={type}
              listClassName="md:grid-cols-2"
              options={types.map((value) => ({ value, label: typeCopy[value].label, description: typeCopy[value].description }))}
              onChange={(value) => setType(value)}
            />
            {type === "NUMBER" && (
              <SelectField id="field-scale" label="Decimals" required value={scale} options={scales} onValueChange={setScale} error={shown.numberScale} />
            )}
            {withOptions && (
              <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={shown.options ? "field-options-error" : undefined}>
                <legend className="label-required mb-1 p-0 text-meta font-medium text-ink">Options</legend>
                {options.map((option, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: drafts have no identity until saved; rows are removed by position
                  <div key={index} className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 basis-40">
                      <FormField
                        id={`field-option-${index}-label`}
                        label={`Option ${index + 1} label`}
                        value={option.label}
                        maxLength={60}
                        onChange={(event) => updateOption(index, { label: event.target.value })}
                      />
                    </div>
                    <div className="min-w-0 flex-1 basis-32">
                      <FormField
                        id={`field-option-${index}-key`}
                        label={`Option ${index + 1} key`}
                        value={optionKey(option)}
                        maxLength={40}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(event) => updateOption(index, { key: event.target.value.toUpperCase(), keyEdited: true })}
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-10"
                      disabled={options.length === 1}
                      aria-label={`Remove option ${index + 1}`}
                      onClick={() => setOptions((current) => current.filter((_, place) => place !== index))}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                {shown.options && (
                  <span role="alert" id="field-options-error" className="text-sm text-danger">
                    {shown.options}
                  </span>
                )}
                <div>
                  <Button size="sm" disabled={options.length >= 100} onClick={() => setOptions((current) => [...current, { label: "", key: "", keyEdited: false }])}>
                    <Plus aria-hidden="true" />
                    Add option
                  </Button>
                </div>
              </fieldset>
            )}
            <HelpTextField value={helpText} onChange={setHelpText} error={shown.helpText} />
            <RequiredCheckbox checked={required} onChange={setRequired} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Creating…">
              Create field
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Edit what may change: label, help text and required. Key and type are shown, fixed. */
function EditFieldDialog({
  field,
  returnFocusTo,
  onClose,
  onDone,
}: {
  field: CustomField;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [label, setLabel] = useState(field.label);
  const [helpText, setHelpText] = useState(field.helpText ?? "");
  const [required, setRequired] = useState(field.required);
  const [errors, setErrors] = useState<Errors>({});
  const save = useOptionCommand(workspaceId, (body: { label?: string; helpText?: string | null; required?: boolean }) =>
    customizationApi.updateField(workspaceId, field.id, { expectedVersion: field.version, ...body }),
  );
  const server = save.error instanceof ApiFailure ? save.error : null;
  const onFields = server !== null && Object.keys(server.details).length > 0;
  const shown: Errors = { ...(onFields ? (server.details as Errors) : {}), ...errors };
  const failure = onFields ? null : fieldFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Edit ${field.label}`}
        description={`Key ${field.key} · ${typeSummary(field)}. The key and type cannot change.`}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const body: { label?: string; helpText?: string | null; required?: boolean } = {};
            if (label !== field.label) body.label = label;
            const help = helpText.trim() ? helpText : null;
            if (help !== field.helpText) body.helpText = help;
            if (required !== field.required) body.required = required;
            if (Object.keys(body).length === 0) return onClose();
            const parsed = updateCustomFieldInput.safeParse({ expectedVersion: field.version, ...body });
            if (!parsed.success) {
              const next: Errors = {};
              for (const issue of parsed.error.issues) next[String(issue.path[0]) as keyof Errors] ??= issue.message;
              setErrors(next);
              return;
            }
            setErrors({});
            save.mutate(body, {
              onSuccess: (saved) => {
                onDone(`Field “${saved.label}” saved.`);
                onClose();
              },
            });
          }}
        >
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <FormField id="field-label" label="Label" required value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} error={shown.label} />
            <HelpTextField value={helpText} onChange={setHelpText} error={shown.helpText} />
            <RequiredCheckbox checked={required} onChange={setRequired} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save field
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A pick list field's own options, managed like the system pick lists. */
function OptionsDialog({
  field,
  returnFocusTo,
  onClose,
  onDone,
}: {
  field: CustomField;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  if (!field.optionSetId || !field.options) return null;
  const set = { id: field.optionSetId, kind: "FIELD" as const, purpose: null, options: field.options };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`Options of ${field.label}`}
        className="w-[min(44rem,calc(100vw-2rem))]"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <PickList
          set={set}
          canManage
          onDone={onDone}
          copy={{ title: "Options", singular: "option", description: "Keys never change, so records and imports stay correct when you rename." }}
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HelpTextField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string | undefined }) {
  const length = Array.from(value.trim()).length;
  return (
    <div className="grid gap-2">
      <label htmlFor="field-help" className="text-meta font-medium text-ink">
        Help text
      </label>
      <Textarea
        id="field-help"
        rows={2}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? "field-help-error" : "field-help-hint"}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <span role="alert" id="field-help-error" className="text-sm text-danger">
          {error}
        </span>
      ) : (
        <span id="field-help-hint" className="flex justify-between gap-3 text-sm text-ink-muted">
          <span>Shown under the field on forms.</span>
          <span className={length > 200 ? "shrink-0 text-danger" : "shrink-0"}>{length} / 200</span>
        </span>
      )}
    </div>
  );
}

function RequiredCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        <Checkbox id="field-required" checked={checked} onCheckedChange={(value) => onChange(value === true)} />
        <label htmlFor="field-required" className="text-sm text-ink">
          Required
        </label>
      </div>
      <p className="m-0 text-sm text-ink-muted">Checked when a record is created or this field is cleared. Records saved before stay valid.</p>
    </div>
  );
}

/** The Fields panel before the first answer: header, record type switch and rows. */
export function FieldsSkeleton() {
  return (
    <div aria-hidden="true" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <div className="grid gap-1 border-b border-border-subtle px-4 py-3">
        <TextSkeleton line="h-6" className="w-20" />
        <TextSkeleton line="h-4" className="w-96 max-w-full" />
      </div>
      <div className="border-b border-border-subtle px-4 py-3">
        <TextSkeleton line="h-8" className="w-72 max-w-full" />
      </div>
      <FieldRowsSkeleton />
    </div>
  );
}

function FieldRowsSkeleton() {
  return (
    <div aria-hidden="true" className="grid divide-y divide-border-subtle">
      {times(4).map((row) => (
        <div key={row} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <span className="w-6 text-sm text-ink-subtle tabular-nums">{row + 1}</span>
          <div className="grid min-w-0 flex-1 basis-40 gap-1">
            <TextSkeleton className={shortWidthAt(row)} />
            <TextSkeleton line="h-4" className="w-20" />
          </div>
          <TextSkeleton className="w-28 md:w-44" />
          <BadgeSkeleton />
          <MenuSkeleton className="size-9" />
        </div>
      ))}
    </div>
  );
}
