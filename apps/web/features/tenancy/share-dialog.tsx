"use client";
import { shareRecordInput } from "@folio/contracts/tenancy";
import { Users, X } from "lucide-react";
import { type RefObject, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, type RecordShare, type ShareEntity, failureMessage, failureReference, failureScope, tenancyApi } from "./api";
import { roleLabel } from "./labels";
import { useMembers, useMembership, useRecordShares, useShareCommand, useTeams } from "./queries";

const accessOptions = [
  { value: "READ", label: "Can view" },
  { value: "EDIT", label: "Can edit" },
] as const;
const accessLabel = { READ: "Can view", EDIT: "Can edit" } as const;
const nouns: Record<ShareEntity, string> = { lead: "lead", contact: "contact", company: "company", deal: "deal" };

/**
 * Shares one record with members or teams (BR-TEN-037). A share opens the record, or also lets the grantee edit it; it
 * never lets them archive, reassign, convert, merge or share it. The server decides who may share; this dialog shows
 * what it answers.
 */
export function ShareDialog({
  workspaceId,
  entity,
  recordId,
  recordName,
  open,
  onClose,
  onDone,
  returnFocusTo,
}: {
  workspaceId: string;
  entity: ShareEntity;
  recordId: string;
  recordName: string;
  open: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const shares = useRecordShares(workspaceId, entity, recordId);
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const [grantee, setGrantee] = useState("");
  const [access, setAccess] = useState<"READ" | "EDIT">("READ");
  const [error, setError] = useState<string | undefined>();
  const add = useShareCommand(workspaceId, entity, recordId, (input: { granteeType: "MEMBER" | "TEAM"; granteeId: string; access: "READ" | "EDIT" }) =>
    tenancyApi.share(workspaceId, entity, recordId, input),
  );
  const noun = nouns[entity];
  const me = membership.data?.membershipId;
  const active = (members.data?.pages.flatMap((page) => page.data) ?? []).filter((m) => m.status === "ACTIVE" && m.membershipId !== me);
  // Options carry their kind in the value, since member and team IDs share one list.
  const options = [
    ...(teams.data ?? []).map((team) => ({ value: `TEAM:${team.teamId}`, label: team.name, detail: "· Team" })),
    ...active.map((m) => ({ value: `MEMBER:${m.membershipId}`, label: m.name, detail: `· ${roleLabel[m.role] ?? "Custom role"}` })),
  ];
  const close = (next: boolean) => {
    if (next || add.isPending) return;
    onClose();
  };
  const fieldError = add.error instanceof ApiFailure ? add.error.details.granteeId : undefined;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={`Share ${recordName}`}
        description={`People you share with can open this ${noun}, or also edit it. They can't archive, reassign or share it.`}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const [granteeType, granteeId] = grantee.split(":");
            const parsed = shareRecordInput.safeParse({ granteeType, granteeId, access });
            if (!parsed.success) {
              setError("Choose a member or a team.");
              return;
            }
            setError(undefined);
            const label = options.find((o) => o.value === grantee)?.label ?? "them";
            add.mutate(parsed.data, {
              onSuccess: () => {
                // The next share starts from the narrower access again.
                setGrantee("");
                setAccess("READ");
                onDone(`Shared with ${label}.`);
              },
            });
          }}
        >
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_10rem] md:items-start">
            <ComboboxField
              id="share-grantee"
              label="Share with"
              required
              value={grantee}
              onChange={(value) => {
                setGrantee(value);
                setError(undefined);
                add.reset();
              }}
              disabled={add.isPending}
              placeholder="Choose a member or team"
              searchPlaceholder="Search members and teams"
              emptyText="No member or team matches."
              options={options}
              error={error ?? fieldError}
            />
            <SelectField
              id="share-access"
              label="Access"
              value={access}
              onValueChange={(value) => setAccess(value === "EDIT" ? "EDIT" : "READ")}
              options={accessOptions}
              disabled={add.isPending}
            />
          </div>
          {add.error && !fieldError && <ErrorState message={failureMessage(add.error)} requestId={failureReference(add.error)} />}
          <div className="flex justify-end">
            <Button type="submit" variant="primary" pending={add.isPending} pendingLabel="Sharing…">
              Share
            </Button>
          </div>
        </form>

        <section aria-labelledby="share-list-heading" className="grid gap-2">
          <h3 id="share-list-heading" className="m-0 text-sm font-semibold">
            Shared with
          </h3>
          {failureScope(shares) === "refresh" && <RefreshFailure requestId={failureReference(shares.error)} onRetry={() => void shares.refetch()} />}
          {failureScope(shares) === "load" ? (
            <ErrorState message={failureMessage(shares.error)} requestId={failureReference(shares.error)} onRetry={() => void shares.refetch()} />
          ) : !shares.data ? (
            <div aria-busy="true" className="grid gap-2">
              <LoadingStatus label="Loading shares" />
              <div aria-hidden="true" className="grid gap-2">
                {times(2).map((row) => (
                  <TextSkeleton key={row} line="h-8" className="w-full" />
                ))}
              </div>
            </div>
          ) : shares.data.length === 0 ? (
            <p className="m-0 flex items-center gap-2 text-sm text-ink-muted">
              <Users className="size-4 shrink-0" aria-hidden="true" />
              Only people whose role reaches this {noun} can see it.
            </p>
          ) : (
            <ul className="m-0 grid max-h-64 list-none gap-1 overflow-y-auto p-0">
              {shares.data.map((share) => (
                <ShareRow key={share.shareId} workspaceId={workspaceId} entity={entity} recordId={recordId} share={share} onDone={onDone} />
              ))}
            </ul>
          )}
        </section>

        <DialogFooter>
          <DialogClose asChild>
            <Button disabled={add.isPending}>Done</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShareRow({
  workspaceId,
  entity,
  recordId,
  share,
  onDone,
}: {
  workspaceId: string;
  entity: ShareEntity;
  recordId: string;
  share: RecordShare;
  onDone: (message: string) => void;
}) {
  const remove = useShareCommand(workspaceId, entity, recordId, () => tenancyApi.revokeShare(workspaceId, entity, recordId, share.shareId));
  return (
    <li className="grid gap-1 rounded-control px-2 py-1.5 hover:bg-surface-subtle">
      <div className="flex min-h-9 min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
          {share.granteeName}
          {share.granteeType === "TEAM" && <span className="text-ink-muted"> · Team</span>}
        </span>
        <Badge>{accessLabel[share.access]}</Badge>
        <Button
          variant="ghost"
          size="icon"
          className="size-9"
          aria-label={`Stop sharing with ${share.granteeName}`}
          pending={remove.isPending}
          onClick={() =>
            // The row unmounts once the list refetches, so the result is taken from the promise.
            remove.mutateAsync(undefined).then(
              () => onDone(`Stopped sharing with ${share.granteeName}.`),
              () => {},
            )
          }
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      {remove.error && (
        <p role="alert" className="m-0 text-sm text-danger">
          {failureMessage(remove.error)}
        </p>
      )}
    </li>
  );
}
