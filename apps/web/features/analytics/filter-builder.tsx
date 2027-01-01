"use client";
import { filterLimits, type FieldDescriptor, type FilterableEntity, type FilterLeaf } from "@folio/contracts/analytics";
import { ListFilter, ListPlus, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from "react";
import { ComboboxField, type ComboboxOption } from "../../components/shared/combobox-field";
import { DateField } from "../../components/shared/date-field";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { ControlSkeleton } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { cn } from "../../lib/cn";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import {
  changeNode,
  conditionNumbers,
  countConditions,
  draftLeaves,
  finishDraft,
  hasValue,
  isDraftGroup,
  newGroup,
  newLeaf,
  openDraft,
  operatorLabel,
  operatorsOf,
  withOperator,
  type DraftGroup,
  type DraftLeaf,
  type DraftNode,
} from "./draft";
import { useFields } from "./queries";

/** How Customers picks and names a company, handed in by the list so this feature does not depend on Customers. */
export interface CompanyChoice {
  Picker: ComponentType<{
    workspaceId: string;
    id: string;
    label: string;
    value: string;
    error?: string | undefined;
    onChange: (companyId: string) => void;
  }>;
  Name: ComponentType<{ workspaceId: string; companyId: string }>;
}

interface Choices {
  members: readonly ComboboxOption[];
  membersLoading?: boolean;
  pipelines?: readonly ComboboxOption[];
  stages?: readonly ComboboxOption[];
  company?: CompanyChoice;
}

interface Props extends Choices {
  workspaceId: string;
  entity: FilterableEntity;
  /** The filter in the address; empty for none. */
  value: string;
  /** The list's quick filters in use, which the builder starts from. */
  quick: readonly FilterLeaf[];
  /** Called with the new address text; empty removes the filter. */
  onApply: (filter: string) => void;
}

interface ConditionProps extends Choices {
  workspaceId: string;
  entity: FilterableEntity;
  /** The stored condition as JSON; empty for a new one. */
  value: string;
  /** Fields this condition may not use. */
  exclude?: ReadonlySet<string>;
  /** Fields of the dialog's own, above the conditions and in the same form. */
  children?: ReactNode;
  submitLabel: string;
  /** Checks the dialog's own fields; false keeps the dialog open. */
  check: () => boolean;
  /** Called with the finished condition as JSON. */
  onApply: (condition: string) => void;
  /** The form's ID, for fields of the dialog's own that stay outside it (their `form` attribute). Its button is `<formId>-submit`. */
  formId?: string;
  /** Under the conditions, such as who meets them now. */
  after?: ReactNode;
  /** Told the condition as JSON when it opens and each time it changes; null while it is not finished. */
  onCondition?: (condition: string | null) => void;
  /** True while the finished condition is being saved. */
  pending?: boolean;
  pendingLabel?: string;
}

/** The builder for a condition that is stored rather than put in a link: at least one condition is required. */
export function ConditionEditor({ children, ...props }: ConditionProps) {
  const { submitLabel, check, formId, after, onCondition, pending, pendingLabel } = props;
  return (
    <Builder {...props} quick={[]} onDone={() => undefined} stored={{ before: children, submitLabel, check, formId, after, onCondition, pending, pendingLabel }} />
  );
}

interface Stored {
  before: ReactNode;
  submitLabel: string;
  check: () => boolean;
  formId: string | undefined;
  after: ReactNode;
  onCondition: ((condition: string | null) => void) | undefined;
  pending: boolean | undefined;
  pendingLabel: string | undefined;
}
type BuilderProps = Props & { exclude?: ReadonlySet<string>; stored?: Stored; onDone: () => void };

/** Opens the filter builder from a list's toolbar, and says how many conditions are in use. */
export function FilterButton(props: Props) {
  const [open, setOpen] = useState(false);
  const count = countConditions(props.value);
  return (
    <>
      <Button aria-haspopup="dialog" className={cn(!props.value && "border-dashed")} onClick={() => setOpen(true)}>
        {props.value ? <ListFilter aria-hidden="true" /> : <Plus aria-hidden="true" />}
        {props.value ? (count ? `Filters (${count})` : "Filters") : "Add filter"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`Filter ${props.entity}`}
          description="Filters are kept in the address, so you can share the link. Everyone sees only the records they have access to."
          className="md:w-[min(52rem,calc(100vw-2rem))]"
        >
          <Builder {...props} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The server refused the address's filter, so retrying cannot help: it was cut short, or names something unknown. */
export const isUnusableFilter = (error: unknown) => error instanceof ApiFailure && error.code === "INVALID_FILTER";

export function UnusableFilter({ onClear }: { onClear: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-control bg-warning-tint px-4 py-3 text-ink">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="grid min-w-0 gap-1.5">
        <p className="m-0 text-sm">The filter in this link can't be used. The link may be incomplete or out of date.</p>
        <div className="pt-0.5">
          <Button size="sm" onClick={onClear}>
            Clear filter
          </Button>
        </div>
      </div>
    </div>
  );
}

function Builder(props: BuilderProps) {
  const fields = useFields(props.workspaceId, props.entity, true);
  if (fields.data) return <BuilderForm {...props} fields={fields.data.filter((field) => !props.exclude?.has(field.key))} />;
  if (fields.isError) {
    return (
      <ErrorState message={failureMessage(fields.error)} requestId={failureReference(fields.error)} onRetry={() => void fields.refetch()} />
    );
  }
  return (
    <div aria-busy="true">
      <LoadingStatus label="Loading the fields" />
      <div aria-hidden="true" className="grid gap-2 rounded-control border border-border-subtle bg-surface-subtle p-3 md:grid-cols-3">
        <ControlSkeleton kind="select" />
        <ControlSkeleton kind="select" />
        <ControlSkeleton />
      </div>
    </div>
  );
}

function BuilderForm({ fields, value, quick, onApply, onDone, entity, stored, exclude: _exclude, ...choices }: BuilderProps & { fields: FieldDescriptor[] }) {
  const [{ draft: opened, unusable }] = useState(() => openDraft(value, quick, fields));
  const [draft, setDraft] = useState(opened);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Adding or removing a row moves focus to what the member works on next, which exists only after the render.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });
  const onCondition = stored?.onCondition;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the fields are a new list on every render, and only a change of the conditions is news
  useEffect(() => {
    if (!onCondition) return;
    const finished = finishDraft(draft, fields, false);
    onCondition(("raw" in finished && finished.raw) || null);
  }, [draft, onCondition]);
  const numbers = useMemo(() => conditionNumbers(draft), [draft]);
  const full = numbers.size >= filterLimits.leaves;

  const change = (id: string, next: (node: DraftNode) => DraftNode | null) => {
    setDraft((current) => changeNode(current, id, next));
    setErrors(({ [id]: _fixed, all: _all, ...rest }) => rest);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (stored?.pending) return;
    const ready = stored?.check() ?? true;
    const finished = finishDraft(draft, fields, !stored);
    const result = stored && "raw" in finished && !finished.raw ? { errors: { all: "Add at least one condition." } as Record<string, string> } : finished;
    if ("raw" in result) {
      if (!ready) return;
      onApply(result.raw);
      onDone();
      return;
    }
    setErrors(result.errors);
    // The dialog's own fields come first; it moves focus to them.
    if (!ready) return;
    const first = draftLeaves(draft).find((leaf) => result.errors[leaf.id]);
    if (first) focusNext.current = `${first.id}-value`;
  };

  const row = (leaf: DraftLeaf, parent: DraftGroup, place: number) => {
    const number = numbers.get(leaf.id) ?? 0;
    const field = fields.find((candidate) => candidate.key === leaf.field) as FieldDescriptor;
    return (
      <div key={leaf.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 md:grid-cols-[3.5rem_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_auto]">
        <span className="self-center text-meta text-ink-muted md:pt-2.5 md:self-start">{place === 0 ? "Where" : parent.op}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove condition ${number}`}
          className="md:order-last"
          onClick={() => {
            focusNext.current = `${draft.id}-add`;
            change(leaf.id, () => null);
          }}
        >
          <X aria-hidden="true" />
        </Button>
        <div className="max-md:col-span-2">
          <SelectField
            id={`${leaf.id}-field`}
            label={`Field ${number}`}
            hideLabel
            value={leaf.field}
            options={fields.filter((option) => option.filterable).map((option) => ({ value: option.key, label: option.label }))}
            onValueChange={(key) => {
              const next = fields.find((option) => option.key === key);
              if (next) change(leaf.id, () => ({ ...newLeaf(next), id: leaf.id }));
            }}
          />
        </div>
        <div className="max-md:col-span-2">
          <SelectField
            id={`${leaf.id}-operator`}
            label={`Condition ${number}`}
            hideLabel
            value={leaf.operator}
            options={operatorsOf(field).map((operator) => ({ value: operator, label: operatorLabel(field.type, operator) }))}
            onValueChange={(next) => change(leaf.id, () => withOperator(leaf, next as DraftLeaf["operator"]))}
          />
        </div>
        <div className="min-w-0 max-md:col-span-2">
          {hasValue(leaf.operator) && (
            <ValueField
              {...choices}
              key={`${leaf.field} ${leaf.operator === "in"}`}
              leaf={leaf}
              field={field}
              label={`Value ${number}`}
              error={errors[leaf.id]}
              onChange={(values) => change(leaf.id, () => ({ ...leaf, values }))}
            />
          )}
        </div>
      </div>
    );
  };

  const group = (node: DraftGroup, depth: number, name: string) => (
    <fieldset
      key={node.id}
      aria-label={name}
      className={cn(
        "m-0 grid min-w-0 gap-3 rounded-control border border-border-subtle p-2 md:gap-2 md:p-3",
        depth % 2 ? "bg-surface-subtle" : "bg-surface",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-meta text-ink-muted">
        <span>Match</span>
        <div className="segmented">
          {(["and", "or"] as const).map((op) => (
            <button
              key={op}
              type="button"
              aria-pressed={node.op === op}
              className="segmented-item"
              onClick={() => change(node.id, (current) => ({ ...(current as DraftGroup), op }))}
            >
              {op === "and" ? "All" : "Any"}
            </button>
          ))}
        </div>
        <span>of these</span>
        {depth > 1 && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto"
            aria-label={`Remove ${name.toLowerCase()}`}
            onClick={() => {
              focusNext.current = `${draft.id}-add`;
              change(node.id, () => null);
            }}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        )}
      </div>
      {node.children.map((child, place) =>
        isDraftGroup(child) ? (
          <div key={child.id} className="grid min-w-0 gap-2">
            {place > 0 && <span className="text-meta text-ink-muted">{node.op}</span>}
            {group(child, depth + 1, `${depth === 1 ? "Group " : `${name}.`}${node.children.slice(0, place + 1).filter(isDraftGroup).length}`)}
          </div>
        ) : (
          row(child, node, place)
        ),
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          id={`${node.id}-add`}
          variant="ghost"
          size="sm"
          className="max-md:h-10"
          disabled={full}
          onClick={() => {
            const leaf = newLeaf(fields[0] as FieldDescriptor);
            focusNext.current = `${leaf.id}-field`;
            change(node.id, (current) => ({ ...(current as DraftGroup), children: [...(current as DraftGroup).children, leaf] }));
          }}
        >
          <Plus aria-hidden="true" />
          Add condition
        </Button>
        {depth < filterLimits.depth && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:h-10"
            disabled={full}
            onClick={() => {
              const leaf = newLeaf(fields[0] as FieldDescriptor);
              focusNext.current = `${leaf.id}-field`;
              // A group is only useful when it combines its conditions the other way.
              change(node.id, (current) => {
                const parent = current as DraftGroup;
                return { ...parent, children: [...parent.children, newGroup(parent.op === "and" ? "or" : "and", [leaf])] };
              });
            }}
          >
            <ListPlus aria-hidden="true" />
            Add group
          </Button>
        )}
      </div>
    </fieldset>
  );

  return (
    <form id={stored?.formId} noValidate onSubmit={submit} className="grid min-w-0 gap-4">
      {stored?.before}
      {unusable && (
        <p role="status" className="m-0 rounded-control bg-warning-tint px-3 py-2 text-sm">
          {stored ? "The saved condition no longer works because something it uses is gone, so this starts a new one." : "The filter in this link can't be used, so this starts a new one."}
        </p>
      )}
      {group(draft, 1, "Conditions")}
      <p className="m-0 text-meta text-ink-subtle">
        {full
          ? `That is the most a filter can hold: ${filterLimits.leaves} conditions.`
          : `Up to ${filterLimits.leaves} conditions. Groups can be nested up to three levels deep.`}
      </p>
      {errors.all && (
        <p role="alert" className="m-0 text-sm text-danger">
          {errors.all}
        </p>
      )}
      {stored?.after}
      <DialogFooter>
        {!stored && (
          <Button
            variant="ghost"
            className="md:mr-auto"
            onClick={() => {
              onApply("");
              onDone();
            }}
          >
            Clear
          </Button>
        )}
        <DialogClose asChild>
          <Button disabled={stored?.pending}>Cancel</Button>
        </DialogClose>
        <Button id={stored?.formId && `${stored.formId}-submit`} variant="primary" type="submit" pending={stored?.pending ?? false} pendingLabel={stored?.pendingLabel}>
          {stored?.submitLabel ?? "Apply filters"}
        </Button>
      </DialogFooter>
    </form>
  );
}

type ValueProps = Choices & {
  workspaceId: string;
  leaf: DraftLeaf;
  field: FieldDescriptor;
  label: string;
  error?: string | undefined;
  onChange: (values: string[]) => void;
};

/** One value of the field's type, or several for "is any of". */
function ValueField(props: ValueProps) {
  const { leaf, field, label, error, onChange } = props;
  const id = `${leaf.id}-value`;
  const value = leaf.values[0] ?? "";
  const one = (next: string) => onChange([next]);
  if (leaf.operator === "in") return <ValueList {...props} />;
  if (field.type === "enum") {
    return <SelectField id={id} label={label} hideLabel emptyLabel="Choose" value={value} options={field.options ?? []} error={error} onValueChange={one} />;
  }
  if (field.type === "date" || field.type === "timestamp") {
    return <DateField id={id} label={label} hideLabel min="1900-01-01" maxLength={30} value={value} error={error} onValueChange={one} />;
  }
  if (field.type === "membership" || field.type === "reference") {
    return <RecordChoice {...props} id={id} value={value} onPick={one} />;
  }
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Input
        id={id}
        autoComplete="off"
        inputMode={field.type === "money" || field.type === "number" ? "decimal" : undefined}
        maxLength={filterLimits.textLength}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => one(event.target.value)}
      />
      {error && (
        <span role="alert" id={`${id}-error`} className="text-meta text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

const optionsFor = ({ field, members, pipelines, stages }: ValueProps): readonly ComboboxOption[] =>
  (field.type === "membership" ? members : field.reference === "pipeline" ? pipelines : field.reference === "stage" ? stages : field.options) ?? [];

/** A member, pipeline, stage or company. A choice this member cannot see is kept, but not named. */
function RecordChoice({ id, value, onPick, ...props }: ValueProps & { id: string; value: string; onPick: (value: string) => void }) {
  const { field, label, error, company, workspaceId, membersLoading } = props;
  if (field.reference === "company" && company) {
    return <company.Picker workspaceId={workspaceId} id={id} label={label} value={value} error={error} onChange={onPick} />;
  }
  const taken = props.leaf.operator === "in" ? props.leaf.values : [];
  return (
    <ComboboxField
      id={id}
      label={label}
      hideLabel
      value={value}
      selectedLabel={value ? unnamed(field) : undefined}
      options={optionsFor(props).filter((option) => !taken.includes(option.value))}
      loading={field.type === "membership" && membersLoading}
      placeholder={props.leaf.operator === "in" && taken.length ? "Add another" : "Choose"}
      searchPlaceholder={field.type === "membership" ? "Search members" : "Search"}
      emptyText={field.type === "membership" ? "No member matches." : "No matches."}
      error={error}
      onChange={onPick}
    />
  );
}

const unnamed = (field: FieldDescriptor) => (field.type === "membership" ? "Another member" : `Unavailable ${field.label.toLowerCase()}`);

/** The chosen values, each removable, above a picker that adds the next. */
function ValueList(props: ValueProps) {
  const { leaf, field, label, company, workspaceId, onChange } = props;
  const options = optionsFor(props);
  const name = (value: string) =>
    field.reference === "company" && company ? (
      <company.Name workspaceId={workspaceId} companyId={value} />
    ) : (
      (options.find((option) => option.value === value)?.label ?? unnamed(field))
    );
  return (
    <div className="grid min-w-0 gap-2">
      {leaf.values.length > 0 && (
        <ul aria-label={`${label}: chosen`} className="m-0 flex min-w-0 list-none flex-wrap gap-1.5 p-0">
          {leaf.values.map((value) => (
            <li key={value} className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-control border border-border-subtle bg-surface pl-2 text-meta">
              <span id={`${leaf.id}-${value}`} className="min-w-0 truncate">
                {name(value)}
              </span>
              <button
                type="button"
                id={`${leaf.id}-${value}-remove`}
                aria-label="Remove"
                aria-labelledby={`${leaf.id}-${value}-remove ${leaf.id}-${value}`}
                className="inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-ink-subtle hover:bg-surface-muted hover:text-ink max-md:size-9"
                onClick={() => {
                  onChange(leaf.values.filter((other) => other !== value));
                  document.getElementById(`${leaf.id}-value`)?.focus();
                }}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {leaf.values.length < filterLimits.inValues && (
        <RecordChoice
          {...props}
          id={`${leaf.id}-value`}
          value=""
          onPick={(value) => value && !leaf.values.includes(value) && onChange([...leaf.values, value])}
        />
      )}
    </div>
  );
}
