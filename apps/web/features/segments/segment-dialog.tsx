"use client";
import { segmentLimits } from "@folio/contracts/marketing";
import { UsersRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { useFocusRefused, useKeepFocus } from "../../lib/focus";
import { ConditionEditor } from "../analytics/public";
import { companyChoice } from "../customers/public";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import { segmentsApi, type CreateSegmentBody, type Segment, type SegmentCondition, type SegmentEntity } from "./api";
import { useLiveCount, useMemberOptions, useSegmentCommand } from "./queries";
import { changesOf, matchWords, nameProblem, people, refusals } from "./words";

const FORM = "segment-form";

/** Builds or changes a segment: its name, whom it is of, and the conditions, with who meets them now. */
export function SegmentDialog({
  workspaceId,
  segment,
  entities,
  onClose,
  onDone,
  onCloseAutoFocus,
}: {
  workspaceId: string;
  /** Null for a new one. */
  segment: Segment | null;
  /** The kinds of record the member can see; at least one. */
  entities: readonly SegmentEntity[];
  onClose: () => void;
  onDone: (segment: Segment) => void;
  /** Places the focus once the form is closed. */
  onCloseAutoFocus: (event: Event) => void;
}) {
  const [name, setName] = useState(segment?.name ?? "");
  // An object, so that the same refusal twice still renders, which is what moves the focus.
  const [nameError, setNameError] = useState<{ message: string } | null>(null);
  const [entity, setEntity] = useState<SegmentEntity>(segment?.entity ?? entities[0] ?? "CONTACT");
  // The editor tells the saved condition as it reads it, which is what a change is measured against.
  const [condition, setCondition] = useState<{ opened?: string | null; now: string | null }>({ now: null });
  const told = useCallback((now: string | null) => setCondition(({ opened = now }) => ({ opened, now })), []);
  const { options: members, loading: membersLoading } = useMemberOptions(workspaceId);
  const opened = { name: segment?.name ?? "", condition: segment ? (condition.opened ?? null) : null };

  const save = useSegmentCommand(workspaceId, ({ name, condition }: { name?: string; condition?: string }) => {
    const changes = { ...(name === undefined ? {} : { name }), ...(condition === undefined ? {} : { filter: JSON.parse(condition) as SegmentCondition }) };
    return segment ? segmentsApi.update(workspaceId, segment, changes) : segmentsApi.create(workspaceId, { entity, ...changes } as CreateSegmentBody);
  });
  const focusAfter = useKeepFocus(save.isPending);
  const refuse = useFocusRefused(save.isPending, () => document.querySelector<HTMLElement>("#segment-name[aria-invalid=true]"));
  const check = () => {
    const problem = nameProblem(name);
    setNameError(problem ? { message: problem } : null);
    if (problem) refuse();
    return problem === null;
  };
  const refusal = save.error instanceof ApiFailure ? refusals[save.error.code] : undefined;
  const many = people[entity].many;
  const failure = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // On a phone it is below what the form shows, under its buttons.
    if (save.error) failure.current?.scrollIntoView({ block: "center" });
  }, [save.error]);

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={segment ? "Edit segment" : "New segment"}
        description="A segment keeps its conditions, not a list of names. Who is in it is worked out each time."
        onCloseAutoFocus={onCloseAutoFocus}
        className="md:w-[min(52rem,calc(100vw-2rem))]"
        unsaved={name.trim() !== opened.name || condition.now !== (condition.opened ?? null)}
      >
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_14rem]">
          <FormField
            id="segment-name"
            form={FORM}
            label="Name"
            required
            autoComplete="off"
            maxLength={segmentLimits.nameLength}
            value={name}
            error={nameError?.message}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
          <SelectField
            id="segment-entity"
            label="People from"
            required
            disabled={segment !== null}
            value={entity}
            options={(segment ? [segment.entity] : entities).map((value) => ({ value, label: people[value].label }))}
            hint={segment ? "This can't be changed." : undefined}
            onValueChange={(next) => {
              // The other kind has fields of its own, so its conditions start empty.
              setEntity(next as SegmentEntity);
              setCondition({ now: null });
            }}
          />
        </div>
        <ConditionEditor
          key={entity}
          formId={FORM}
          workspaceId={workspaceId}
          entity={entity === "LEAD" ? "leads" : "contacts"}
          value={segment ? JSON.stringify(segment.filter) : ""}
          members={members}
          membersLoading={membersLoading}
          company={companyChoice}
          check={check}
          onCondition={told}
          submitLabel="Save segment"
          pending={save.isPending}
          pendingLabel="Saving…"
          after={
            <>
              <LiveCount workspaceId={workspaceId} entity={entity} condition={condition.now} />
              {save.error && (
                <div ref={failure}>
                  <ErrorState message={refusal ?? failureMessage(save.error)} requestId={failureReference(save.error)} />
                </div>
              )}
            </>
          }
          onApply={(finished) => {
            const changes = changesOf(opened, { name, condition: finished });
            // Only a saved segment can be unchanged: a new one has a name and conditions by now.
            if (!changes) return onClose();
            save.mutate(changes, { onSuccess: onDone, onError: () => focusAfter(`${FORM}-submit`) });
          }}
        >
          <h3 className="label-required m-0 text-meta font-medium text-ink">Which {many} are in it</h3>
        </ConditionEditor>
      </DialogContent>
    </Dialog>
  );
}

/** Who meets the conditions as they are in the form now. */
function LiveCount({ workspaceId, entity, condition }: { workspaceId: string; entity: SegmentEntity; condition: string | null }) {
  const { count, counting } = useLiveCount(workspaceId, entity, condition);
  const { many } = people[entity];
  if (condition !== null && !counting && count.isError) {
    return <ErrorState tone="warning" message={`The ${many} could not be counted. ${failureMessage(count.error)}`} requestId={failureReference(count.error)} onRetry={() => void count.refetch()} />;
  }
  const words = condition === null ? "Finish the conditions to see who matches" : counting || count.data === undefined ? "Counting…" : matchWords(count.data, entity);
  return (
    <div role="status" aria-busy={condition !== null && counting} className="flex items-start gap-3 rounded-control border border-info/30 bg-info-tint px-4 py-3 text-ink">
      {condition !== null && counting ? <Spinner className="mt-0.5 size-4 shrink-0 text-info" /> : <UsersRound className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />}
      <span className="grid min-w-0 gap-0.5">
        <span className="font-medium tabular-nums">{words}</span>
        <span className="text-meta text-ink-muted">Counted from the {many} you can see.</span>
      </span>
    </div>
  );
}
