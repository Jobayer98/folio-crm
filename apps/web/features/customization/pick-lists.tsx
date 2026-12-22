"use client";
import { addOptionInput, keyFromLabel, optionLimit, updateOptionInput } from "@folio/contracts/customization";
import { ArrowDown, ArrowUp, Ellipsis } from "lucide-react";
import { type RefObject, useCallback, useId, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { ButtonSkeleton, FieldSkeleton, MenuSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { ApiFailure, failureScope, useMembership, useWorkspaceId } from "../tenancy/public";
import { customizationApi, type Option, type OptionSet, type OptionSetPurpose } from "./api";
import { customizationFailure, setCopy } from "./labels";
import { useOptionCommand, useOptionSets } from "./queries";

export const customizationDescription = "Your own pick lists. Owners and Admins add, rename, reorder and archive options.";
const order: OptionSetPurpose[] = ["LEAD_SOURCE", "LIFECYCLE_STAGE"];

/**
 * Settings → Customization: the workspace's pick lists. Keys are fixed once saved (BR-CFG-001); labels, order and
 * archiving change freely, and nothing is deleted, so records keep the values they hold. Reordering uses move up and
 * move down buttons, which work by keyboard and touch alike.
 */
export function CustomizationSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("customization.manage"));
  const sets = useOptionSets(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const scope = failureScope(sets);
  const failure = customizationFailure(sets.error);

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2} title="Customization" description={customizationDescription} />
      {scope === "load" && failure ? (
        <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void sets.refetch()} />
      ) : !sets.data || !membership.data ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading pick lists" />
          <CustomizationSkeleton />
        </div>
      ) : (
        <>
          {scope === "refresh" && failure && (
            <RefreshFailure requestId={failure.requestId} onRetry={() => void sets.refetch()} />
          )}
          {order.map((purpose) => {
            const set = sets.data.find((entry) => entry.purpose === purpose);
            return set ? <PickList key={set.id} set={set} canManage={canManage} onDone={setToast} /> : null;
          })}
        </>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function PickList({ set, canManage, onDone }: { set: OptionSet; canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const copy = setCopy[set.purpose as OptionSetPurpose];
  const active = set.options.filter((option) => !option.archived);
  const archived = set.options.filter((option) => option.archived);
  const headingId = `pick-list-${set.purpose}`;
  const move = useOptionCommand(workspaceId, (keys: string[]) => customizationApi.reorderOptions(workspaceId, set.id, keys));
  const restore = useOptionCommand(workspaceId, (option: Option) =>
    customizationApi.moveOption(workspaceId, set.id, option.key, "restore", option.version),
  );
  const failure = customizationFailure(move.error ?? restore.error);
  const busy = move.isPending || restore.isPending;
  const moveTo = (index: number, target: number) => {
    const keys = active.map((option) => option.key);
    const [key] = keys.splice(index, 1);
    if (!key) return;
    keys.splice(target, 0, key);
    move.mutate(keys, { onSuccess: () => onDone(`${active[index]?.label} moved to position ${target + 1}.`) });
  };

  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <header className="grid gap-0.5 border-b border-border-subtle px-4 py-3">
        <h2 id={headingId} className="m-0 text-base font-semibold">
          {copy.title}
        </h2>
        <p className="m-0 text-sm text-ink-muted">{copy.description}</p>
      </header>
      <ol className="m-0 list-none divide-y divide-border-subtle p-0" aria-label={copy.title}>
        {active.map((option, index) => (
          <OptionRow
            key={option.key}
            set={set}
            option={option}
            index={index}
            count={active.length}
            canManage={canManage}
            busy={busy}
            onMove={(target) => moveTo(index, target)}
            onDone={onDone}
          />
        ))}
      </ol>
      {failure && (
        <div className="px-4 pb-3">
          <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />
        </div>
      )}
      {archived.length > 0 && (
        <details className="border-t border-border-subtle px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-ink-muted">
            Archived {copy.title.toLowerCase()} ({archived.length})
          </summary>
          <ul className="m-0 mt-2 grid list-none gap-2 p-0">
            {archived.map((option) => (
              <li key={option.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{option.label}</span>
                <span className="text-sm text-ink-muted tabular-nums">{option.key}</span>
                <Badge>Archived</Badge>
                {canManage && (
                  <Button
                    size="sm"
                    disabled={busy}
                    pending={restore.isPending && restore.variables?.key === option.key}
                    pendingLabel="Restoring…"
                    onClick={() => restore.mutate(option, { onSuccess: () => onDone(`“${option.label}” restored as the last option.`) })}
                  >
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {canManage && <AddOptionForm set={set} onDone={onDone} />}
    </section>
  );
}

function OptionRow({
  set,
  option,
  index,
  count,
  canManage,
  busy,
  onMove,
  onDone,
}: {
  set: OptionSet;
  option: Option;
  index: number;
  count: number;
  canManage: boolean;
  busy: boolean;
  onMove: (target: number) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"rename" | "archive" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The row leaves the active list once archived, so the confirmation is part of the command: a component's own
  // mutate callbacks are dropped when it unmounts.
  const archive = useOptionCommand(workspaceId, async () => {
    await customizationApi.moveOption(workspaceId, set.id, option.key, "archive", option.version);
    onDone(`“${option.label}” archived. Records that hold it keep it.`);
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <span className="w-6 text-sm text-ink-subtle tabular-nums" aria-hidden="true">
        {index + 1}
      </span>
      <span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">
        <span className="sr-only">Position {index + 1}: </span>
        {option.label}
      </span>
      <span className="hidden text-sm text-ink-muted tabular-nums md:inline">
        <span className="sr-only">Key </span>
        {option.key}
      </span>
      {canManage && (
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={busy || index === 0}
            aria-label={`Move ${option.label} up`}
            onClick={() => onMove(index - 1)}
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            disabled={busy || index === count - 1}
            aria-label={`Move ${option.label} down`}
            onClick={() => onMove(index + 1)}
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${option.label}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("rename")}>Rename…</DropdownMenuItem>
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("archive")}>
                Archive…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {dialog === "rename" && (
        <RenameDialog set={set} option={option} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />
      )}
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => {
          if (open) return;
          archive.reset();
          setDialog(null);
        }}
        title={`Archive ${option.label}?`}
        description="It leaves the list for new choices. Records that hold it keep it, shown as archived. Nothing is deleted, and you can restore it later."
        confirmLabel="Archive option"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={customizationFailure(archive.error)}
        returnFocusTo={trigger}
        onConfirm={() => archive.mutate(undefined, { onSuccess: () => setDialog(null) })}
      />
    </li>
  );
}

/** A new option: the key follows the label until the member edits it, and is fixed once saved. */
function AddOptionForm({ set, onDone }: { set: OptionSet; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const id = useId();
  const copy = setCopy[set.purpose as OptionSetPurpose];
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [errors, setErrors] = useState<{ label?: string | undefined; key?: string | undefined }>({});
  const add = useOptionCommand(workspaceId, (body: { key: string; label: string }) => customizationApi.addOption(workspaceId, set.id, body));
  const full = set.options.length >= optionLimit;
  const server = add.error instanceof ApiFailure && add.error.code === "OPTION_EXISTS" ? add.error.details : null;
  const failure = server ? null : customizationFailure(add.error);
  const shownKey = keyEdited ? key : keyFromLabel(label);
  return (
    <form
      noValidate
      className="grid gap-3 border-t border-border-subtle bg-surface-subtle px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = addOptionInput.safeParse({ key: shownKey, label });
        if (!parsed.success) {
          const issues = parsed.error.flatten().fieldErrors;
          setErrors({ label: issues.label?.[0], key: issues.key?.[0] });
          return;
        }
        setErrors({});
        add.mutate(parsed.data, {
          onSuccess: () => {
            onDone(`“${parsed.data.label}” added to ${copy.title.toLowerCase()}.`);
            setLabel("");
            setKey("");
            setKeyEdited(false);
          },
        });
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <FormField
            id={`${id}-label`}
            label={`New ${copy.singular}`}
            required
            value={label}
            maxLength={60}
            disabled={add.isPending || full}
            placeholder={full ? `At most ${optionLimit} options` : "Label"}
            onChange={(event) => {
              setLabel(event.target.value);
              add.reset();
            }}
            error={errors.label ?? server?.label}
          />
        </div>
        <div className="min-w-0 flex-1 basis-40">
          <FormField
            id={`${id}-key`}
            label="Key"
            required
            value={shownKey}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            disabled={add.isPending || full}
            onChange={(event) => {
              setKey(event.target.value.toUpperCase());
              setKeyEdited(true);
              add.reset();
            }}
            error={errors.key ?? server?.key}
          />
        </div>
        <Button type="submit" pending={add.isPending} pendingLabel="Adding…" disabled={full}>
          Add {copy.singular}
        </Button>
      </div>
      <p className="m-0 text-xs text-ink-muted">
        The key is what imports, reports and integrations use. It cannot change once saved. New options go to the end of the list.
      </p>
      {failure && <ErrorState tone="warning" message={failure.message} requestId={failure.requestId} />}
    </form>
  );
}

function RenameDialog({
  set,
  option,
  returnFocusTo,
  onClose,
  onDone,
}: {
  set: OptionSet;
  option: Option;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [label, setLabel] = useState(option.label);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const save = useOptionCommand(workspaceId, (value: string) =>
    customizationApi.updateOption(workspaceId, set.id, option.key, { expectedVersion: option.version, label: value }),
  );
  const taken = save.error instanceof ApiFailure && save.error.code === "OPTION_EXISTS";
  const failure = taken ? null : customizationFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Rename ${option.label}`}
        description={`The key ${option.key} stays the same, so records, imports and reports are unaffected.`}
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
            const parsed = updateOptionInput.safeParse({ expectedVersion: option.version, label });
            if (!parsed.success) {
              setFieldError(parsed.error.issues[0]?.message);
              return;
            }
            setFieldError(undefined);
            if (parsed.data.label === option.label) {
              onClose();
              return;
            }
            save.mutate(parsed.data.label, {
              onSuccess: () => {
                onDone(`Renamed to “${parsed.data.label}”.`);
                onClose();
              },
            });
          }}
        >
          <FormField
            id="option-label"
            label="Label"
            required
            value={label}
            maxLength={60}
            disabled={save.isPending}
            onChange={(event) => setLabel(event.target.value)}
            hint="Unique among this list's active options."
            error={fieldError ?? (taken ? "Another active option already has this label." : undefined)}
          />
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save label
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Both pick lists: a header, rows with label, key and move buttons, and the add row. */
export function CustomizationSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-8">
      {[10, 3].map((rows) => (
        <div key={rows} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
          <div className="grid gap-1 border-b border-border-subtle px-4 py-3">
            <TextSkeleton line="h-6" className="w-36" />
            <TextSkeleton line="h-4" className="w-96 max-w-full" />
          </div>
          <div className="grid divide-y divide-border-subtle">
            {times(Math.min(rows, 5)).map((row) => (
              <div key={row} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <span className="w-6 text-sm text-ink-subtle tabular-nums">{row + 1}</span>
                <div className="min-w-0 flex-1 basis-32">
                  <TextSkeleton className={shortWidthAt(row)} />
                </div>
                <div className="flex gap-1">
                  <span className="grid size-9 place-items-center text-border">
                    <ArrowUp className="size-4" />
                  </span>
                  <span className="grid size-9 place-items-center text-border">
                    <ArrowDown className="size-4" />
                  </span>
                  <MenuSkeleton className="size-9" />
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-border-subtle bg-surface-subtle px-4 py-3">
            <FieldSkeleton label="New option" required className="min-w-0 flex-1 basis-48" />
            <FieldSkeleton label="Key" required className="min-w-0 flex-1 basis-40" />
            <ButtonSkeleton className="w-28" />
          </div>
        </div>
      ))}
    </div>
  );
}
