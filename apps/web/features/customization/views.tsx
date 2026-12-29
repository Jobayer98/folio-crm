"use client";
import { createSavedViewInput, viewName } from "@folio/contracts/customization";
import { Ellipsis, Star, TriangleAlert, Users } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group";
import { cn } from "../../lib/cn";
import { ApiFailure, failureMessage, useMembership, useTeams } from "../tenancy/public";
import { customizationApi, type CreateSavedViewBody, type CustomFieldEntity, type SavedView } from "./api";
import { useOptionCommand, useSavedViews } from "./queries";

/** In the address, the built-in list chosen on purpose, so a default view does not replace it. */
export const builtInView = "all";

/** What a view keeps, as a list holds it: the filter as the address writes it, one sort, and custom column keys. */
export interface ListState {
  filter: string;
  /** A field key the list's fields offer, or null for the list's own default order. */
  sort: { field: string; direction: "asc" | "desc" } | null;
  /** Keys of the workspace's own fields, without the `custom.` prefix. */
  columns: string[];
}

const emptyState: ListState = { filter: "", sort: null, columns: [] };

/** A view as a list opens it. One that needs attention opens as the default list (BR-CFG-011). */
export function stateOf(view: SavedView): ListState {
  if (view.needsAttention) return { ...emptyState, columns: customColumns(view.columns) };
  return { filter: view.filter ? JSON.stringify(view.filter) : "", sort: (view.sort as ListState["sort"]) ?? null, columns: customColumns(view.columns) };
}
const customColumns = (keys: readonly string[]) => keys.filter((key) => key.startsWith("custom.")).map((key) => key.slice("custom.".length));

/** JSON with object keys in order, so two filters compare equal however their keys were stored. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
const parsed = (filter: string) => {
  if (!filter) return null;
  try {
    return JSON.parse(filter) as unknown;
  } catch {
    return filter;
  }
};
const same = (a: ListState, b: ListState) =>
  canonical(parsed(a.filter)) === canonical(parsed(b.filter)) &&
  canonical(a.sort) === canonical(b.sort) &&
  a.columns.length === b.columns.length &&
  a.columns.every((key, index) => key === b.columns[index]);

/**
 * A list's saved views and where the list stands against them. `viewId` is the address's `savedView`; `state` is what
 * the list shows now, its quick filters folded into the filter. `cleanId` is the open view when nothing was changed,
 * for the list to send as `viewId`.
 */
export function useListViews(workspaceId: string, entity: CustomFieldEntity, viewId: string, state: ListState) {
  const query = useSavedViews(workspaceId, entity);
  return useMemo(() => {
    const views = query.data ?? [];
    const chosen = viewId && viewId !== builtInView ? viewId : "";
    const active = chosen ? views.find((view) => view.id === chosen) : undefined;
    const missing = Boolean(chosen && query.data && !active);
    const modified = !same(state, active ? stateOf(active) : emptyState);
    return {
      workspaceId,
      entity,
      query,
      views,
      active,
      missing,
      state,
      modified,
      defaultView: views.find((view) => view.isDefault),
      cleanId: active && !modified ? active.id : undefined,
    };
  }, [query, viewId, state, workspaceId, entity]);
}
export type ListViews = ReturnType<typeof useListViews>;

/**
 * Opens a view from the address once the views are known: the member's default view when the list opens with a plain
 * address (BR-CFG-012), or the named view's filter, columns and sort when a link names only `savedView`. A default
 * that is gone or no longer visible is not listed, so the built-in list stays.
 */
export function useViewAddress(views: ListViews, address: string, open: (view: SavedView, mode: "replace") => void) {
  const done = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (done.current || !views.query.data) return;
    done.current = true;
    const params = new URLSearchParams(address);
    const onlyView = [...params.keys()].length === 1 && params.has("savedView");
    if (address === "" && views.defaultView) openRef.current(views.defaultView, "replace");
    else if (onlyView && views.active) openRef.current(views.active, "replace");
  }, [views.query.data, views.defaultView, views.active, address]);
}

/**
 * The views bar above a list (Customization §J): the built-in list and the saved views as links in a row, "Save view"
 * once the list differs from the open view, and a menu to rename, share, set as default or delete. A view that needs
 * attention is marked, and opening it shows why with the default list below.
 */
export function ViewsBar({
  views,
  allLabel,
  noun,
  onOpen,
  onDone,
  needsAttention,
}: {
  views: ListViews;
  /** The built-in list's name, such as "All leads". */
  allLabel: string;
  /** The list's records in the plural, such as "leads". */
  noun: string;
  onOpen: (view: SavedView | null) => void;
  onDone: (message: string) => void;
  /** The view the server last applied, when it reported that it needs attention. */
  needsAttention?: { name: string; problems: Array<{ message: string }> } | undefined;
}) {
  const { active, query, workspaceId, entity } = views;
  const [dialog, setDialog] = useState<"new" | "edit" | "delete" | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const saveChanges = useOptionCommand(workspaceId, (view: SavedView) =>
    customizationApi.updateView(workspaceId, view.id, { expectedVersion: view.version, ...bodyOf(views.state) }),
  );
  const toggleDefault = useOptionCommand(workspaceId, (view: SavedView) =>
    customizationApi.setDefaultView(workspaceId, entity, view.isDefault ? null : view.id),
  );
  const remove = useOptionCommand(workspaceId, async (view: SavedView) => {
    await customizationApi.deleteView(workspaceId, view);
    onDone(`View “${view.name}” deleted.`);
    onOpen(null);
  });
  const failure = saveChanges.error ?? toggleDefault.error;
  const problems = active?.needsAttention ? active.problems : needsAttention?.problems;
  const attentionName = active?.needsAttention ? active.name : needsAttention?.name;
  const membership = useMembership(workspaceId).data;
  if (membership && !membership.modules.includes("customization")) return null;

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-subtle">
        <nav aria-label="Saved views" className="-mb-px min-w-0 flex-1 overflow-x-auto">
          {query.isPending ? (
            <div aria-hidden="true" className="flex h-10 items-center gap-4 px-3">
              <TextSkeleton className="w-20" />
              <TextSkeleton className="w-28" />
            </div>
          ) : (
            <ul className="m-0 flex list-none gap-1 p-0">
              <li>
                <ViewLink current={!active} onClick={() => onOpen(null)}>
                  {allLabel}
                </ViewLink>
              </li>
              {views.views.map((view) => (
                <li key={view.id}>
                  <ViewLink current={active?.id === view.id} onClick={() => onOpen(view)}>
                    {view.name}
                    {view.isDefault && (
                      <>
                        <Star aria-hidden="true" className="size-3.5 fill-current text-ink-subtle" />
                        <span className="sr-only"> (your default)</span>
                      </>
                    )}
                    {view.visibility !== "PRIVATE" && (
                      <Badge tone="outline">
                        <Users aria-hidden="true" />
                        {view.visibility === "TEAM" ? (view.teamName ?? "Team") : "Everyone"}
                      </Badge>
                    )}
                    {view.needsAttention && (
                      <Badge tone="warning">
                        <TriangleAlert aria-hidden="true" />
                        Needs attention
                      </Badge>
                    )}
                  </ViewLink>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <div className="flex shrink-0 items-center gap-1 pb-1">
          {views.modified && active?.canEdit && (
            <Button
              size="sm"
              variant="ghost"
              pending={saveChanges.isPending}
              pendingLabel="Saving…"
              onClick={() => saveChanges.mutate(active, { onSuccess: () => onDone(`View “${active.name}” saved.`) })}
            >
              Save changes
            </Button>
          )}
          {views.modified && (
            <Button ref={saveButton} size="sm" variant="ghost" onClick={() => setDialog("new")}>
              {active?.canEdit ? "Save as new view" : "Save view"}
            </Button>
          )}
          {active && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={menuButton} variant="ghost" size="icon" className="size-9" aria-label={`Options for the view ${active.name}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {active.canEdit && <DropdownMenuItem onSelect={() => setDialog("edit")}>Rename or share…</DropdownMenuItem>}
                <DropdownMenuItem
                  onSelect={() =>
                    toggleDefault.mutate(active, {
                      onSuccess: () => onDone(active.isDefault ? `${allLabel} will open by default.` : `“${active.name}” will open when you open ${noun}.`),
                    })
                  }
                >
                  {active.isDefault ? "Stop opening by default" : `Open when I open ${noun}`}
                </DropdownMenuItem>
                {active.canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
                      Delete…
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {query.isError && !query.data && (
        <ErrorState tone="warning" message="Saved views could not be loaded. The list still works." onRetry={() => void query.refetch()} />
      )}
      {failure !== null && failure !== undefined && (
        <ErrorState
          tone="warning"
          message={viewFailure(failure)}
          requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
        />
      )}
      {views.missing && (
        <div role="status" className="flex items-start gap-3 rounded-control bg-warning-tint px-4 py-3 text-sm text-ink">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>This view is no longer available to you. Showing {allLabel.toLowerCase()}.</span>
        </div>
      )}
      {problems && problems.length > 0 && attentionName && (
        <div role="status" className="flex items-start gap-3 rounded-control bg-warning-tint px-4 py-3 text-sm text-ink">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="grid min-w-0 gap-1">
            <p className="m-0 font-medium">The view {attentionName} needs attention</p>
            <ul className="m-0 grid list-disc gap-0.5 pl-4 text-ink-muted">
              {problems.map((problem) => (
                <li key={problem.message}>{problem.message}</li>
              ))}
            </ul>
            <p className="m-0 text-ink-muted">
              Showing {allLabel.toLowerCase()} instead. {active?.canEdit ? "Set the filter you want, then save the changes." : "Ask the person who shared it to update it."}
            </p>
          </div>
        </div>
      )}
      {dialog === "new" && (
        <ViewDialog views={views} noun={noun} returnFocusTo={saveButton} onClose={() => setDialog(null)} onDone={onDone} onSaved={onOpen} />
      )}
      {dialog === "edit" && active && (
        <ViewDialog views={views} noun={noun} view={active} returnFocusTo={menuButton} onClose={() => setDialog(null)} onDone={onDone} onSaved={onOpen} />
      )}
      <ConfirmDialog
        open={dialog === "delete" && Boolean(active)}
        onOpenChange={(open) => {
          if (open) return;
          remove.reset();
          setDialog(null);
        }}
        title={`Delete the view ${active?.name ?? ""}?`}
        description={
          active?.visibility === "PRIVATE"
            ? "Only the view is deleted, not any records."
            : "Everyone it is shared with loses it. Members who open it by default get the built-in list. No records are deleted."
        }
        confirmLabel="Delete view"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        error={remove.error ? { message: viewFailure(remove.error) } : null}
        returnFocusTo={menuButton}
        onConfirm={() => active && remove.mutate(active, { onSuccess: () => setDialog(null) })}
      />
    </div>
  );
}

function ViewLink({ current, onClick, children }: { current: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "inline-flex h-10 cursor-pointer items-center gap-1.5 border-0 border-b-2 border-transparent bg-transparent px-3 font-sans text-sm font-medium whitespace-nowrap text-ink-muted hover:text-ink",
        current && "border-action text-ink",
      )}
    >
      {children}
    </button>
  );
}

const messages: Record<string, string> = {
  VIEW_LIMIT: "You can have at most 50 views. Delete one you no longer use.",
  VERSION_CONFLICT: "Someone changed this view meanwhile. The latest version is shown; try again.",
  INVALID_FILTER: "This list's filter, columns or sort can't be saved as they are. Check the filter and try again.",
};
function viewFailure(error: unknown): string {
  if (error instanceof ApiFailure) return messages[error.code] ?? error.message;
  return failureMessage(error);
}

const bodyOf = (state: ListState) => ({
  filter: state.filter ? (parsed(state.filter) as Record<string, unknown>) : null,
  columns: state.columns.map((key) => `custom.${key}`),
  sort: state.sort,
});

/** Save the list as a new view, or rename and share the open one. */
function ViewDialog({
  views,
  noun,
  view,
  returnFocusTo,
  onClose,
  onDone,
  onSaved,
}: {
  views: ListViews;
  noun: string;
  view?: SavedView;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
  onSaved: (view: SavedView) => void;
}) {
  const { workspaceId, entity } = views;
  const membership = useMembership(workspaceId);
  const teams = useTeams(workspaceId);
  const me = membership.data;
  const myTeams = (teams.data ?? []).filter((team) => team.members.some((member) => member.membershipId === me?.membershipId));
  const canTeam = Boolean(me?.permissions.includes("views.share")) && myTeams.length > 0;
  const canWorkspace = Boolean(me?.permissions.includes("customization.manage"));
  const [name, setName] = useState(view?.name ?? "");
  const [visibility, setVisibility] = useState<SavedView["visibility"]>(view?.visibility ?? "PRIVATE");
  const [teamId, setTeamId] = useState(view?.teamId ?? "");
  const [opensByDefault, setOpensByDefault] = useState(false);
  const [nameError, setNameError] = useState<string>();
  const save = useOptionCommand(workspaceId, async () => {
    const team = visibility === "TEAM" ? teamId || myTeams[0]?.teamId : undefined;
    if (view) {
      return customizationApi.updateView(workspaceId, view.id, {
        expectedVersion: view.version,
        ...(name.trim() !== view.name ? { name } : {}),
        ...(visibility !== view.visibility ? { visibility } : {}),
        ...(visibility === "TEAM" && team !== view.teamId ? { teamId: team ?? null } : {}),
      });
    }
    const body = bodyOf(views.state);
    const created = await customizationApi.createView(workspaceId, {
      entity,
      name,
      visibility,
      ...(team ? { teamId: team } : {}),
      ...(body.filter ? { filter: body.filter as CreateSavedViewBody["filter"] } : {}),
      columns: body.columns,
      ...(body.sort ? { sort: body.sort } : {}),
    });
    if (opensByDefault) await customizationApi.setDefaultView(workspaceId, entity, created.id);
    return created;
  });
  const taken = save.error instanceof ApiFailure && save.error.code === "VIEW_EXISTS";
  const failure = save.error && !taken ? viewFailure(save.error) : null;
  const choices = [
    { value: "PRIVATE" as const, label: "Only me" },
    ...(canTeam || view?.visibility === "TEAM" ? [{ value: "TEAM" as const, label: "My team" }] : []),
    ...(canWorkspace || view?.visibility === "WORKSPACE" ? [{ value: "WORKSPACE" as const, label: "Everyone in the workspace" }] : []),
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={view ? `Rename or share ${view.name}` : "Save view"}
        description={`Saves the filter, columns and sort. Each person still sees only the ${noun} they may see.`}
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
            const checked = view ? viewName.safeParse(name) : createSavedViewInput.safeParse({ entity, name, visibility, ...(visibility === "TEAM" ? { teamId: teamId || myTeams[0]?.teamId } : {}) });
            if (!checked.success) {
              setNameError(checked.error.issues.find((issue) => issue.path.length === 0 || issue.path[0] === "name")?.message ?? checked.error.issues[0]?.message);
              return;
            }
            setNameError(undefined);
            save.mutate(undefined, {
              onSuccess: (saved) => {
                onDone(view ? `View “${saved.name}” saved.` : `View “${saved.name}” saved.${opensByDefault ? ` It opens when you open ${noun}.` : ""}`);
                onClose();
                onSaved(saved);
              },
            });
          }}
        >
          <FormField
            id="view-name"
            label="Name"
            required
            value={name}
            maxLength={60}
            autoComplete="off"
            disabled={save.isPending}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(undefined);
              save.reset();
            }}
            error={nameError ?? (taken ? "You already have a view with this name for this list." : undefined)}
          />
          <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={save.isPending}>
            <legend id="view-visibility-legend" className="mb-2 p-0 text-meta font-medium text-ink">
              Who can use it
            </legend>
            <RadioGroup value={visibility} onValueChange={(next) => setVisibility(next as SavedView["visibility"])} aria-labelledby="view-visibility-legend" className="grid gap-2">
              {choices.map((choice) => (
                <label key={choice.value} htmlFor={`view-visibility-${choice.value}`} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                  <RadioGroupItem id={`view-visibility-${choice.value}`} value={choice.value} />
                  {choice.label}
                </label>
              ))}
            </RadioGroup>
            {visibility === "TEAM" && myTeams.length > 1 && (
              <SelectField
                id="view-team"
                label="Team"
                value={teamId || myTeams[0]?.teamId || ""}
                options={myTeams.map((team) => ({ value: team.teamId, label: team.name }))}
                onValueChange={setTeamId}
              />
            )}
            {visibility === "TEAM" && myTeams.length === 1 && <p className="m-0 text-sm text-ink-muted">Shared with {myTeams[0]?.name}.</p>}
          </fieldset>
          {!view && (
            <div className="flex items-center gap-2">
              <Checkbox id="view-default" checked={opensByDefault} onCheckedChange={(checked) => setOpensByDefault(checked === true)} />
              <label htmlFor="view-default" className="text-sm text-ink">
                Open this view when I open {noun}
              </label>
            </div>
          )}
          {failure && <ErrorState message={failure} requestId={save.error instanceof ApiFailure ? save.error.requestId : undefined} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save view
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
