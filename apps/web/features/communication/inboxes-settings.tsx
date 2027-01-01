"use client";
import { createInboxInput, updateInboxInput } from "@folio/contracts/communication";
import { Ellipsis, Inbox as InboxIcon, Mail, Plus } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { SelectField } from "../../components/shared/select-field";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { ReturnBanner } from "../integrations/public";
import {
  ApiFailure,
  failureMessage,
  failureReference,
  failureScope,
  type Member,
  roleLabel,
  useMembers,
  useModule,
  useMembership,
  useTeams,
  useWorkspaceId,
  useWorkspaceSettings,
} from "../tenancy/public";
import { InboxTicketsDialog } from "../tickets/public";
import { type ChannelAccount, communicationApi, type Inbox } from "./api";
import { storedFrom, strategyDescription, strategyLabel } from "./labels";
import { ConnectMailbox, MailboxTable, useConnectedToast } from "./mailboxes";
import { TemplatesSection } from "./templates";
import { useChannelAccounts, useCommunicationCommand, useInboxCommand, useInboxes, useMailboxProviders } from "./queries";

export const inboxesDescription =
  "Members of an inbox see all its conversations; others see a conversation only through a record they can see. Only owners and admins see this.";

const inboxColumns = [
  { label: "Inbox", cell: "titleAndDetail" },
  { label: "Mailboxes", className: "hidden md:table-cell" },
  { label: "Members", className: "hidden md:table-cell" },
  { label: "New conversations", cell: "badge" },
] as const;
const mailboxColumns = [
  { label: "Mailbox", cell: "titleAndDetail" },
  { label: "Status", cell: "badge" },
  { label: "Last sync", className: "hidden md:table-cell" },
  { label: "Inbox", className: "hidden md:table-cell" },
] as const;

/** Both tables, in their places, before the first answer. */
export function InboxesSkeleton() {
  return (
    <div className="grid min-w-0 gap-8">
      <TableSkeleton columns={inboxColumns} actions rows={2} />
      <section className="grid min-w-0 gap-3">
        <h2 className="m-0 text-base font-semibold text-ink">Shared mailboxes</h2>
        <TableSkeleton columns={mailboxColumns} actions rows={2} />
      </section>
    </div>
  );
}

const failureOf = (error: unknown) => (error ? { message: failureMessage(error), requestId: failureReference(error) } : null);

/** Settings → Inboxes: the workspace's inboxes, who is in them, and the shared mailboxes that feed them (BR-COM-001, 002). */
export function InboxesSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("inboxes.manage"));
  const settings = useWorkspaceSettings(workspaceId);
  const inboxes = useInboxes(workspaceId, allowed);
  const accounts = useChannelAccounts(workspaceId, allowed);
  const providers = useMailboxProviders(workspaceId, allowed);
  const [toast, setToast] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useConnectedToast(setToast);

  if (membership.data && !allowed) {
    return (
      <div className="grid min-w-0 gap-6">
        <PageHeader level={2} title="Inboxes" />
        <p className="m-0 text-sm text-ink-muted">Only owners and admins of this workspace manage inboxes and shared mailboxes.</p>
      </div>
    );
  }
  const zone = settings.data?.timezone;
  const failed = [membership, inboxes, accounts, providers].find((query) => failureScope(query) === "load");
  const refreshFailed = [inboxes, accounts].find((query) => failureScope(query) === "refresh");
  const shared = (accounts.data ?? []).filter((account) => account.kind === "SHARED");
  const names = new Map((inboxes.data ?? []).map((inbox) => [inbox.id, inbox.name]));

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        level={2}
        title="Inboxes"
        description={inboxesDescription}
        actions={
          inboxes.data && inboxes.data.length > 0 ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              New inbox
            </Button>
          ) : undefined
        }
      />
      <ReturnBanner />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !inboxes.data || !accounts.data || !providers.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading inboxes" />
          <InboxesSkeleton />
        </div>
      ) : (
        <>
          {refreshFailed && <RefreshFailure requestId={failureReference(refreshFailed.error)} onRetry={() => void refreshFailed.refetch()} />}
          <div className="grid min-w-0 gap-3">
            {inboxes.data.length === 0 ? (
              <Empty
                icon={<InboxIcon aria-hidden="true" />}
                title="No inboxes yet"
                text="Create an inbox for a team, then choose its members and the shared mailboxes that feed it."
                action={
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus aria-hidden="true" />
                    New inbox
                  </Button>
                }
              />
            ) : (
              <InboxTable inboxes={inboxes.data} feedable={accounts.data} onDone={setToast} />
            )}
          </div>
          <section aria-labelledby="mailboxes-title" className="grid min-w-0 gap-3">
            <SectionHeading
              id="mailboxes-title"
              title="Shared mailboxes"
              detail={`${storedFrom.SHARED} Members connect their own mailbox from "My mailbox" in their account menu; you see those under Integrations.`}
              action={shared.length > 0 && <ConnectMailbox kind="SHARED" providers={providers.data} label="Connect shared mailbox" />}
            />
            {providers.data.length === 0 && (
              <p className="m-0 text-sm text-ink-muted">No mailbox provider is set up on this server, so no mailbox can be connected yet.</p>
            )}
            {shared.length === 0 ? (
              <Empty
                icon={<Mail aria-hidden="true" />}
                title="No shared mailboxes"
                text="Connect an address such as sales@ or help@, then add it to an inbox."
                action={<ConnectMailbox kind="SHARED" providers={providers.data} label="Connect shared mailbox" variant="primary" />}
              />
            ) : (
              <MailboxTable
                label="Shared mailboxes"
                accounts={shared}
                zone={zone}
                inboxName={(inboxId) => (inboxId ? (names.get(inboxId) ?? "Another inbox") : "Not in an inbox")}
                onDone={setToast}
              />
            )}
          </section>
          <TemplatesSection workspaceId={workspaceId} canShare={Boolean(membership.data?.permissions.includes("templates.manage"))} onDone={setToast} />
        </>
      )}
      {creating && <InboxDialog onClose={() => setCreating(false)} onDone={setToast} />}
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function SectionHeading({ id, title, detail, action }: { id: string; title: string; detail: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid min-w-0 flex-1 basis-72 gap-0.5">
        <h2 id={id} className="m-0 text-base font-semibold text-ink">
          {title}
        </h2>
        <p className="m-0 text-sm text-ink-muted">{detail}</p>
      </div>
      {action}
    </div>
  );
}

function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center [&>svg]:box-content [&>svg]:size-5 [&>svg]:rounded-control [&>svg]:border [&>svg]:border-border-subtle [&>svg]:bg-surface-subtle [&>svg]:p-2.5 [&>svg]:text-ink-subtle">
      {icon}
      <h3 className="m-0 text-base font-semibold text-ink">{title}</h3>
      <p className="m-0 max-w-md text-sm text-ink-muted">{text}</p>
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

const rowClass =
  "border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3";
const cellClass = "px-4 py-3 max-md:p-0";

/** `feedable`: the mailboxes the caller may add to an inbox, the shared ones and their own (BR-COM-002). */
function InboxTable({ inboxes, feedable, onDone }: { inboxes: readonly Inbox[]; feedable: readonly ChannelAccount[]; onDone: (message: string) => void }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
      <table aria-label="Inboxes" className="w-full border-collapse text-left text-sm max-md:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Inbox</th>
            <th scope="col" className="px-4 py-2.5 font-medium max-md:hidden">Mailboxes</th>
            <th scope="col" className="px-4 py-2.5 font-medium max-md:hidden">Members</th>
            <th scope="col" className="px-4 py-2.5 font-medium">New conversations</th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {inboxes.map((inbox) => (
            <InboxRow key={inbox.id} inbox={inbox} feedable={feedable} onDone={onDone} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function InboxRow({ inbox, feedable, onDone }: { inbox: Inbox; feedable: readonly ChannelAccount[]; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"edit" | "members" | "mailboxes" | "tickets" | "delete" | null>(null);
  const remove = useCommunicationCommand(workspaceId, () => communicationApi.deleteInbox(workspaceId, inbox.id));
  const close = () => setDialog(null);
  const hasTickets = useModule(workspaceId, "support");
  const mailboxes = inbox.channels.map((channel) => channel.address);
  return (
    <tr className={rowClass}>
      <td className={`${cellClass} max-md:col-span-1`}>
        <span className="grid min-w-0">
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{inbox.name}</span>
          <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">{inbox.team ? `Team ${inbox.team.name}` : "No team"}</span>
          <span className="text-xs text-ink-muted md:hidden">
            {count(inbox.channels.length, "mailbox", "mailboxes")} · {count(inbox.members.length, "member", "members")}
          </span>
        </span>
      </td>
      <td className={`${cellClass} text-ink-muted max-md:hidden`}>
        {mailboxes.length ? <span className="grid [overflow-wrap:anywhere]">{mailboxes.map((address) => <span key={address}>{address}</span>)}</span> : "None yet"}
      </td>
      <td className={`${cellClass} text-ink-muted max-md:hidden`}>{memberSummary(inbox)}</td>
      <td className={`${cellClass} text-ink-muted max-md:col-start-1`}>
        <span className="md:hidden">New conversations: </span>
        {strategyLabel[inbox.assignmentStrategy]}
      </td>
      <td className={`${cellClass} text-right max-md:col-start-2 max-md:row-span-2 max-md:row-start-1 max-md:self-start`}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${inbox.name}`}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("members")}>Choose members…</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("mailboxes")}>Choose mailboxes…</DropdownMenuItem>
            {hasTickets && <DropdownMenuItem onSelect={() => setDialog("tickets")}>Tickets…</DropdownMenuItem>}
            <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {dialog === "edit" && <InboxDialog inbox={inbox} returnFocusTo={trigger} onClose={close} onDone={onDone} />}
        {dialog === "members" && <MembersDialog inbox={inbox} returnFocusTo={trigger} onClose={close} onDone={onDone} />}
        {dialog === "mailboxes" && <MailboxesDialog inbox={inbox} feedable={feedable} returnFocusTo={trigger} onClose={close} onDone={onDone} />}
        {dialog === "tickets" && <InboxTicketsDialog workspaceId={workspaceId} inbox={inbox} returnFocusTo={trigger} onClose={close} onDone={onDone} />}
        <ConfirmDialog
          open={dialog === "delete"}
          onOpenChange={(open) => {
            if (!open) {
              close();
              remove.reset();
            }
          }}
          title={`Delete ${inbox.name}?`}
          description="Its members stay in the workspace and its mailboxes stay connected, free to feed another inbox."
          confirmLabel="Delete inbox"
          pendingLabel="Deleting…"
          pending={remove.isPending}
          error={failureOf(remove.error)}
          returnFocusTo={trigger}
          onConfirm={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                close();
                onDone(`Inbox “${inbox.name}” deleted.`);
              },
            })
          }
        />
      </td>
    </tr>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function memberSummary(inbox: Inbox) {
  if (inbox.members.length === 0) return "None yet";
  const names = inbox.members.slice(0, 3).map((member) => member.name);
  const more = inbox.members.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", ");
}

type Closing = { onClose: () => void; onDone: (message: string) => void; returnFocusTo?: RefObject<HTMLButtonElement | null> };

/** Focus goes back to the row's menu button, since the menu item that opened the dialog is gone. */
const refocus = (target: RefObject<HTMLButtonElement | null> | undefined) => (event: Event) => {
  if (!target?.current) return;
  event.preventDefault();
  target.current.focus();
};

/** Creates an inbox, or edits one's name, team and default assignment. Only changed fields are sent. */
function InboxDialog({ inbox, onClose, onDone, returnFocusTo }: Closing & { inbox?: Inbox }) {
  const workspaceId = useWorkspaceId();
  const teams = useTeams(workspaceId);
  const [name, setName] = useState(inbox?.name ?? "");
  const [teamId, setTeamId] = useState(inbox?.team?.id ?? "");
  const [strategy, setStrategy] = useState<Inbox["assignmentStrategy"]>(inbox?.assignmentStrategy ?? "UNASSIGNED");
  const [errors, setErrors] = useState<{ name?: string; teamId?: string }>({});
  const save = useInboxCommand(workspaceId, (body: Record<string, unknown>) =>
    inbox
      ? communicationApi.updateInbox(workspaceId, inbox.id, body as { expectedVersion: number })
      : communicationApi.createInbox(workspaceId, body as { name: string }),
  );
  const close = (open: boolean) => !open && !save.isPending && onClose();
  const changes = {
    ...(name !== inbox?.name ? { name } : {}),
    ...(teamId !== (inbox?.team?.id ?? "") || !inbox ? { teamId: teamId || null } : {}),
    ...(strategy !== inbox?.assignmentStrategy ? { assignmentStrategy: strategy } : {}),
  };
  const teamOptions = (teams.data ?? []).map((team) => ({ value: team.teamId, label: team.name }));
  if (teamId && inbox?.team && !teamOptions.some((option) => option.value === teamId)) teamOptions.push({ value: inbox.team.id, label: inbox.team.name });
  const dirty = inbox ? Object.keys(changes).length > 0 : name.trim() !== "" || teamId !== "" || strategy !== "UNASSIGNED";
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent title={inbox ? `Edit ${inbox.name}` : "New inbox"} unsaved={dirty && !save.isPending} onCloseAutoFocus={refocus(returnFocusTo)}>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (inbox && Object.keys(changes).length === 0) {
              onClose();
              return;
            }
            const parsed = inbox
              ? updateInboxInput.safeParse({ expectedVersion: inbox.version, ...changes })
              : createInboxInput.safeParse({ name, teamId: teamId || null, assignmentStrategy: strategy });
            if (!parsed.success) {
              const found: { name?: string; teamId?: string } = {};
              for (const issue of parsed.error.issues) {
                const field = issue.path[0];
                if ((field === "name" || field === "teamId") && !found[field]) found[field] = issue.message;
              }
              setErrors(found);
              return;
            }
            setErrors({});
            save.mutate(parsed.data, {
              onSuccess: (saved) => {
                onDone(inbox ? `Inbox “${saved.name}” saved.` : `Inbox “${saved.name}” created. Now choose its members and mailboxes.`);
                onClose();
              },
              onError: (error) => {
                if (error instanceof ApiFailure && (error.details.name || error.details.teamId)) {
                  setErrors({ ...(error.details.name ? { name: error.details.name } : {}), ...(error.details.teamId ? { teamId: error.details.teamId } : {}) });
                }
              },
            });
          }}
        >
          <FormField
            id="inbox-name"
            label="Name"
            required
            value={name}
            maxLength={240}
            disabled={save.isPending}
            onChange={(event) => {
              setName(event.target.value);
              setErrors(({ name: _stale, ...rest }) => rest);
            }}
            hint="Unique in this workspace, up to 60 characters."
            error={errors.name}
          />
          <SelectField
            id="inbox-team"
            label="Team"
            value={teamId}
            onValueChange={(value) => {
              setTeamId(value);
              setErrors(({ teamId: _stale, ...rest }) => rest);
            }}
            emptyLabel="No team"
            options={teamOptions}
            disabled={save.isPending || !teams.data}
            hint={teams.error ? "Teams could not be loaded. Close and try again." : "For finding the inbox; it does not decide who is in it."}
            error={errors.teamId}
          />
          <RadioGroupField
            name="inbox-assignment"
            legend="New conversations"
            required
            value={strategy}
            onChange={setStrategy}
            disabled={save.isPending}
            options={(["UNASSIGNED", "ROUND_ROBIN"] as const).map((value) => ({ value, label: strategyLabel[value], description: strategyDescription[value] }))}
          />
          {save.error && !(save.error instanceof ApiFailure && (save.error.details.name || save.error.details.teamId)) && (
            <ErrorState message={failureMessage(save.error)} requestId={failureReference(save.error)} />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel={inbox ? "Saving…" : "Creating…"}>
              {inbox ? "Save inbox" : "Create inbox"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The inbox's whole member list, as checkboxes over the workspace's active members. */
function MembersDialog({ inbox, onClose, onDone, returnFocusTo }: Closing & { inbox: Inbox }) {
  const workspaceId = useWorkspaceId();
  const members = useMembers(workspaceId);
  const [chosen, setChosen] = useState(() => new Set(inbox.members.map((member) => member.membershipId)));
  const save = useInboxCommand(workspaceId, (membershipIds: string[]) =>
    communicationApi.setMembers(workspaceId, inbox.id, { expectedVersion: inbox.version, membershipIds }),
  );
  const active: Member[] = (members.data?.pages.flatMap((page) => page.data) ?? []).filter((member) => member.status === "ACTIVE");
  const initial = new Set(inbox.members.map((member) => member.membershipId));
  const dirty = chosen.size !== initial.size || [...chosen].some((id) => !initial.has(id));
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Members of ${inbox.name}`}
        description="Members see every conversation in this inbox and can be assigned them."
        unsaved={dirty && !save.isPending}
        onCloseAutoFocus={refocus(returnFocusTo)}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate([...chosen], {
              onSuccess: (saved) => {
                onDone(`${saved.name} now has ${count(saved.members.length, "member", "members")}.`);
                onClose();
              },
            });
          }}
        >
          {failureScope(members) === "load" ? (
            <ErrorState message={failureMessage(members.error)} requestId={failureReference(members.error)} onRetry={() => void members.refetch()} />
          ) : !members.data ? (
            <div aria-busy="true" className="grid gap-2">
              <LoadingStatus label="Loading members" />
              <TableSkeleton columns={[{ label: "Member", cell: "title" }]} rows={3} />
            </div>
          ) : (
            <CheckList
              legend="Members"
              empty="No active members."
              disabled={save.isPending}
              items={active.map((member) => ({ id: member.membershipId, label: member.name, detail: roleLabel[member.role] }))}
              chosen={chosen}
              onChange={setChosen}
              more={
                members.hasNextPage && (
                  <Button size="sm" pending={members.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void members.fetchNextPage()}>
                    Show more members
                  </Button>
                )
              }
            />
          )}
          {save.error && <ErrorState tone={tone(save.error)} message={failureMessage(save.error)} requestId={failureReference(save.error)} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…" disabled={!members.data}>
              Save members
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The mailboxes that feed the inbox. A mailbox feeds one inbox at most, so others' are shown but not offered. The
 * caller's own mailbox is offered with what choosing it means: the inbox's members will read its email.
 */
function MailboxesDialog({ inbox, feedable, onClose, onDone, returnFocusTo }: Closing & { inbox: Inbox; feedable: readonly ChannelAccount[] }) {
  const workspaceId = useWorkspaceId();
  const [chosen, setChosen] = useState(() => new Set(inbox.channels.map((channel) => channel.id)));
  const save = useInboxCommand(workspaceId, (channelAccountIds: string[]) =>
    communicationApi.setChannels(workspaceId, inbox.id, { expectedVersion: inbox.version, channelAccountIds }),
  );
  const offered = feedable.filter((account) => account.status !== "DISCONNECTED" || chosen.has(account.id));
  const initial = new Set(inbox.channels.map((channel) => channel.id));
  const dirty = chosen.size !== initial.size || [...chosen].some((id) => !initial.has(id));
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Mailboxes for ${inbox.name}`}
        description="Email to these mailboxes becomes conversations in this inbox."
        unsaved={dirty && !save.isPending}
        onCloseAutoFocus={refocus(returnFocusTo)}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate([...chosen], {
              onSuccess: (saved) => {
                onDone(`${saved.name} is fed by ${count(saved.channels.length, "mailbox", "mailboxes")}.`);
                onClose();
              },
            });
          }}
        >
          <CheckList
            legend="Mailboxes"
            empty="No mailbox is connected. Connect a shared one under Shared mailboxes first."
            disabled={save.isPending}
            items={offered.map((account) => {
              const elsewhere = account.inboxId !== null && account.inboxId !== inbox.id;
              return {
                id: account.id,
                label: account.address,
                detail: elsewhere
                  ? "Feeds another inbox"
                  : account.kind === "PERSONAL"
                    ? "Your own mailbox. The inbox's members will read all its email."
                    : account.status === "PAUSED"
                      ? "Paused"
                      : account.providerName,
                disabled: elsewhere,
              };
            })}
            chosen={chosen}
            onChange={setChosen}
          />
          {save.error && <ErrorState tone={tone(save.error)} message={failureMessage(save.error)} requestId={failureReference(save.error)} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save mailboxes
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const tone = (error: unknown) => (error instanceof ApiFailure && error.status < 500 ? "warning" : "danger");

function CheckList({
  legend,
  items,
  chosen,
  onChange,
  disabled,
  empty,
  more,
}: {
  legend: string;
  items: ReadonlyArray<{ id: string; label: string; detail: string; disabled?: boolean }>;
  chosen: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  disabled: boolean;
  empty: string;
  more?: ReactNode;
}) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={disabled}>
      <legend className="mb-2 p-0 text-meta font-medium text-ink">
        {legend} <span className="font-normal text-ink-muted">({chosen.size} chosen)</span>
      </legend>
      {items.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0">
          {items.map((item) => {
            const id = `pick-${item.id}`;
            return (
              <li key={item.id}>
                <label
                  htmlFor={id}
                  className="flex min-w-0 cursor-pointer items-center gap-3 rounded-control px-2 py-2 hover:bg-surface-subtle has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
                >
                  <Checkbox
                    id={id}
                    checked={chosen.has(item.id)}
                    disabled={item.disabled}
                    onCheckedChange={(checked) => {
                      const next = new Set(chosen);
                      if (checked === true) next.add(item.id);
                      else next.delete(item.id);
                      onChange(next);
                    }}
                  />
                  <span className="grid min-w-0">
                    <span className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{item.label}</span>
                    <span className="text-xs text-ink-muted">{item.detail}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {more && <div>{more}</div>}
    </fieldset>
  );
}
