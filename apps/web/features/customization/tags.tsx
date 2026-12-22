"use client";
import { createTagInput, tagColors, tagsPerRecord, tagsPerWorkspace, updateTagInput } from "@folio/contracts/customization";
import { Ellipsis, Plus, X } from "lucide-react";
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Fact } from "../../components/shared/record-layout";
import { ButtonSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group";
import { ApiFailure, failureMessage, failureScope, useWorkspaceId } from "../tenancy/public";
import { customizationApi, type Tag, type TagColor } from "./api";
import { useOptionCommand, useTags } from "./queries";

const colorNames: Record<TagColor, string> = {
  GRAY: "Gray",
  BLUE: "Blue",
  TEAL: "Teal",
  GREEN: "Green",
  AMBER: "Amber",
  RED: "Red",
  PURPLE: "Purple",
  PINK: "Pink",
};

const tagMessages: Record<string, string> = {
  TAG_LIMIT: `A workspace holds at most ${tagsPerWorkspace} tags, archived ones included.`,
  VERSION_CONFLICT: "Someone changed this tag while you were editing. The latest tags are shown.",
};

function tagFailure(error: unknown): { message: string; requestId?: string | undefined } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) return { message: tagMessages[error.code] ?? error.message, requestId: error.requestId };
  return { message: failureMessage(error) };
}

/** The colour is decoration only: the name beside it carries the meaning. */
export function TagDot({ color }: { color: TagColor }) {
  return <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: `var(--tag-${color.toLowerCase()})` }} />;
}

/** A tag as a chip: dot and name, "(archived)" when it is. */
export function TagChip({ tag, children }: { tag: Tag; children?: React.ReactNode }) {
  return (
    <span className="inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-inline border border-border-subtle bg-surface px-2 text-xs font-medium text-ink">
      <TagDot color={tag.color} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {tag.name}
        {tag.archived && <span className="font-normal text-ink-muted"> (archived)</span>}
      </span>
      {children}
    </span>
  );
}

/** Tags by id, in the record's order; an id the list does not know yet is skipped. */
function useTagLookup(workspaceId: string) {
  const query = useTags(workspaceId);
  return useMemo(() => {
    const byId = new Map((query.data ?? []).map((tag) => [tag.id, tag]));
    return { query, byId, active: (query.data ?? []).filter((tag) => !tag.archived) };
  }, [query]);
}

/** A record's tags as a fact on its page. */
export function TagFacts({ workspaceId, tagIds }: { workspaceId: string; tagIds: string[] }) {
  const { byId } = useTagLookup(workspaceId);
  const tags = tagIds.map((id) => byId.get(id)).filter((tag): tag is Tag => Boolean(tag));
  return (
    <Fact label="Tags" wide>
      {tags.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Tags">
          {tags.map((tag) => (
            <li key={tag.id} className="max-w-full">
              <TagChip tag={tag} />
            </li>
          ))}
        </ul>
      )}
    </Fact>
  );
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * A form's tag choice. `body(mode)` gives `tagIds` to send: on create only when some are chosen, on update only when
 * the set changed. Archived tags the record holds stay until removed; they cannot be added again.
 */
export function useTagDraft(current: string[] | undefined) {
  const initial = current ?? [];
  const [ids, setIds] = useState<string[]>(initial);
  const [error, setError] = useState<string>();
  const initialKey = initial.join(",");
  const reset = useCallback(() => {
    setIds(initialKey ? initialKey.split(",") : []);
    setError(undefined);
  }, [initialKey]);
  const set = (next: string[]) => {
    setIds(next);
    setError(undefined);
  };
  const dirty = !sameSet(ids, initial);
  const body = (mode: "create" | "update"): { tagIds?: string[] } =>
    mode === "create" ? (ids.length > 0 ? { tagIds: ids } : {}) : dirty ? { tagIds: ids } : {};
  const showServerErrors = (details: Record<string, string>) => setError(details.tagIds);
  return { ids, set, error, reset, dirty, body, showServerErrors };
}

/** Chosen tags as removable chips, then a searchable list of the active tags not yet chosen. */
export function TagPicker({ workspaceId, idPrefix, draft }: { workspaceId: string; idPrefix: string; draft: ReturnType<typeof useTagDraft> }) {
  const { byId, active } = useTagLookup(workspaceId);
  const chosen = draft.ids.map((id) => byId.get(id)).filter((tag): tag is Tag => Boolean(tag));
  const full = draft.ids.length >= tagsPerRecord;
  const options = active.filter((tag) => !draft.ids.includes(tag.id)).map((tag) => ({ value: tag.id, label: tag.name }));
  const legendId = `${idPrefix}-tags-legend`;
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" aria-labelledby={legendId} aria-describedby={draft.error ? `${idPrefix}-tags-error` : `${idPrefix}-tags-hint`}>
      <legend id={legendId} className="mb-1 p-0 text-meta font-medium text-ink">
        Tags
      </legend>
      {chosen.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Chosen tags">
          {chosen.map((tag) => (
            <li key={tag.id} className="max-w-full">
              <TagChip tag={tag}>
                <button
                  type="button"
                  className="-mr-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-inline border-0 bg-transparent p-0 text-ink-muted hover:bg-surface-muted hover:text-ink"
                  aria-label={`Remove tag ${tag.name}`}
                  onClick={() => draft.set(draft.ids.filter((id) => id !== tag.id))}
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </TagChip>
            </li>
          ))}
        </ul>
      )}
      <ComboboxField
        id={`${idPrefix}-tags`}
        label="Add a tag"
        hideLabel
        value=""
        placeholder={full ? `At most ${tagsPerRecord} tags` : active.length === 0 ? "No tags yet" : "Add a tag"}
        searchPlaceholder="Search tags"
        emptyText="No tag matches."
        options={options}
        disabled={full || options.length === 0}
        onChange={(id) => id && draft.set([...draft.ids, id])}
      />
      {draft.error ? (
        <span role="alert" id={`${idPrefix}-tags-error`} className="text-sm text-danger">
          {draft.error}
        </span>
      ) : (
        <span id={`${idPrefix}-tags-hint`} className="text-sm text-ink-muted">
          Up to {tagsPerRecord}. Managers and admins create tags in Settings.
        </span>
      )}
    </fieldset>
  );
}

/**
 * Settings → Customization → Tags (BR-CFG-009): name, colour and how many records use each, for members who manage
 * tags. Tags are archived, never deleted; records keep archived tags.
 */
export function TagsSection({ onDone }: { onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const query = useTags(workspaceId);
  const [creating, setCreating] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);
  const scope = failureScope(query);
  const failure = tagFailure(query.error);
  const all = query.data ?? [];
  const active = all.filter((tag) => !tag.archived);
  const archived = all.filter((tag) => tag.archived);
  const full = all.length >= tagsPerWorkspace;
  return (
    <section aria-labelledby="tags-heading" className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <header className="grid gap-0.5 border-b border-border-subtle px-4 py-3">
        <h2 id="tags-heading" className="m-0 text-base font-semibold">
          Tags
        </h2>
        <p className="m-0 text-sm text-ink-muted">Quick labels anyone who can edit a record can add. At most {tagsPerRecord} on one record.</p>
      </header>
      {scope === "load" && failure ? (
        <div className="p-4">
          <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void query.refetch()} />
        </div>
      ) : !query.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading tags" />
          <TagsSkeletonRows />
        </div>
      ) : (
        <>
          {scope === "refresh" && failure && (
            <div className="px-4 pt-3">
              <RefreshFailure requestId={failure.requestId} onRetry={() => void query.refetch()} />
            </div>
          )}
          {active.length === 0 ? (
            <p className="m-0 px-4 py-6 text-sm text-ink-muted">No tags yet. Create one, such as “Newsletter”, to group records quickly.</p>
          ) : (
            <ul className="m-0 list-none divide-y divide-border-subtle p-0" aria-label="Tags">
              {active.map((tag) => (
                <TagRow key={tag.id} tag={tag} onDone={onDone} />
              ))}
            </ul>
          )}
          {archived.length > 0 && (
            <details className="border-t border-border-subtle px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium text-ink-muted">Archived tags ({archived.length})</summary>
              <ul className="m-0 mt-2 grid list-none gap-2 p-0">
                {archived.map((tag) => (
                  <li key={tag.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex min-w-0 flex-1 basis-40 items-center gap-2 [overflow-wrap:anywhere]">
                      <TagDot color={tag.color} />
                      {tag.name}
                    </span>
                    <RecordCount records={tag.records} />
                    <Badge>Archived</Badge>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle bg-surface-subtle px-4 py-3">
            <Button ref={newButton} size="sm" disabled={full} onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              New tag
            </Button>
            {full && <span className="text-sm text-ink-muted">{tagMessages.TAG_LIMIT}</span>}
          </div>
        </>
      )}
      {creating && <TagDialog returnFocusTo={newButton} onClose={() => setCreating(false)} onDone={onDone} />}
    </section>
  );
}

function RecordCount({ records }: { records: number | null }) {
  if (records === null) return null;
  return <span className="text-sm text-ink-muted tabular-nums">{records === 1 ? "1 record" : `${records.toLocaleString()} records`}</span>;
}

function TagRow({ tag, onDone }: { tag: Tag; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"edit" | "archive" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // The row leaves the active list once archived, so the confirmation belongs to the command itself.
  const archive = useOptionCommand(workspaceId, async () => {
    await customizationApi.archiveTag(workspaceId, tag);
    onDone(`“${tag.name}” archived. Records that have it keep it.`);
  });
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <span className="flex min-w-0 flex-1 basis-40 items-center gap-2 font-medium [overflow-wrap:anywhere]">
        <TagDot color={tag.color} />
        {tag.name}
        <span className="sr-only">, {colorNames[tag.color]}</span>
      </span>
      <RecordCount records={tag.records} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${tag.name}`}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
          <DropdownMenuItem className="text-danger" onSelect={() => setDialog("archive")}>
            Archive…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "edit" && <TagDialog tag={tag} returnFocusTo={trigger} onClose={() => setDialog(null)} onDone={onDone} />}
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => {
          if (open) return;
          archive.reset();
          setDialog(null);
        }}
        title={`Archive ${tag.name}?`}
        description="It can't be added to records any more. Records that have it keep it, shown as archived, and lists can still filter by it. Its name becomes free for a new tag."
        confirmLabel="Archive tag"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={tagFailure(archive.error)}
        returnFocusTo={trigger}
        onConfirm={() => archive.mutate(undefined, { onSuccess: () => setDialog(null) })}
      />
    </li>
  );
}

/** New tag, or a tag's name and colour. */
function TagDialog({
  tag,
  returnFocusTo,
  onClose,
  onDone,
}: {
  tag?: Tag;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState<TagColor>(tag?.color ?? "BLUE");
  const [nameError, setNameError] = useState<string>();
  const save = useOptionCommand(workspaceId, (body: { name: string; color: TagColor }) =>
    tag
      ? customizationApi.updateTag(workspaceId, tag.id, {
          expectedVersion: tag.version,
          ...(body.name !== tag.name ? { name: body.name } : {}),
          ...(body.color !== tag.color ? { color: body.color } : {}),
        })
      : customizationApi.createTag(workspaceId, body),
  );
  const taken = save.error instanceof ApiFailure && save.error.code === "TAG_EXISTS";
  const failure = taken ? null : tagFailure(save.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={tag ? `Edit ${tag.name}` : "New tag"}
        description="Fields marked * are required."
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
            const parsed = tag
              ? updateTagInput.safeParse({ expectedVersion: tag.version, name, color })
              : createTagInput.safeParse({ name, color });
            if (!parsed.success) {
              setNameError(parsed.error.issues.find((issue) => issue.path[0] === "name")?.message);
              return;
            }
            setNameError(undefined);
            const next = { name: parsed.data.name ?? name, color: parsed.data.color ?? color };
            if (tag && next.name === tag.name && next.color === tag.color) return onClose();
            save.mutate(next, {
              onSuccess: () => {
                onDone(tag ? `“${next.name}” saved.` : `Tag “${next.name}” created.`);
                onClose();
              },
            });
          }}
        >
          <FormField
            id="tag-name"
            label="Name"
            required
            value={name}
            maxLength={40}
            autoComplete="off"
            disabled={save.isPending}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(undefined);
              save.reset();
            }}
            hint="Up to 40 characters, unique among active tags."
            error={nameError ?? (taken ? "An active tag already has this name." : undefined)}
          />
          <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={save.isPending}>
            <legend id="tag-color-legend" className="label-required mb-2 p-0 text-meta font-medium text-ink">
              Colour
            </legend>
            <RadioGroup
              value={color}
              onValueChange={(next) => setColor(next as TagColor)}
              aria-labelledby="tag-color-legend"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            >
              {tagColors.map((value) => (
                <label
                  key={value}
                  htmlFor={`tag-color-${value}`}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border-subtle px-3 text-sm hover:border-border has-[[data-state=checked]]:border-action has-[[data-state=checked]]:bg-action-tint md:min-h-9"
                >
                  <RadioGroupItem id={`tag-color-${value}`} value={value} />
                  <TagDot color={value} />
                  {colorNames[value]}
                </label>
              ))}
            </RadioGroup>
          </fieldset>
          {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel={tag ? "Saving…" : "Creating…"}>
              {tag ? "Save tag" : "Create tag"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TagsSkeletonRows() {
  return (
    <div aria-hidden="true">
      <div className="grid divide-y divide-border-subtle">
        {times(4).map((row) => (
          <div key={row} className="flex items-center gap-3 px-4 py-2.5">
            <span className="size-2 rounded-full bg-surface-muted" />
            <div className="min-w-0 flex-1">
              <TextSkeleton className={shortWidthAt(row)} />
            </div>
            <TextSkeleton className="w-20" />
          </div>
        ))}
      </div>
      <div className="border-t border-border-subtle bg-surface-subtle px-4 py-3">
        <ButtonSkeleton className="w-24" />
      </div>
    </div>
  );
}
