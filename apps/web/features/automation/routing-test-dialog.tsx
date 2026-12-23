"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ComboboxField, type ComboboxOption } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { searchRecords } from "../engagement/public";
import { failureMessage, failureReference, useSession, useWorkspaceId } from "../tenancy/public";
import { automationApi, type Routing, type RoutingTest } from "./api";

/** Says who the saved rules would give an existing lead to now. Nothing changes, and nobody loses a turn. */
export function RoutingTestDialog({ rules, onClose }: { rules: Routing["rules"]; onClose: () => void }) {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<ComboboxOption | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const found = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "lead", "try", search],
    queryFn: ({ signal }) => searchRecords(workspaceId, "lead", search, signal),
  });
  const test = useMutation({ mutationFn: (leadId: string) => automationApi.testRouting(workspaceId, leadId) });
  const options = found.data ?? [];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Test with a lead" description="Shows who the saved rules would give a lead to now. Nothing is changed, and nobody loses a turn.">
        <div className="grid gap-5">
          <ComboboxField
            id="routing-test-lead"
            label="Lead"
            value={chosen?.value ?? ""}
            selectedLabel={chosen?.label}
            options={options}
            onQueryChange={setQuery}
            loading={found.isPending || query.trim() !== search}
            placeholder="Choose a lead"
            searchPlaceholder="Search"
            emptyText={found.isError ? "The leads could not be loaded." : "No lead matches."}
            onChange={(value) => {
              setChosen(options.find((option) => option.value === value) ?? null);
              test.reset();
            }}
          />
          {found.isError && <ErrorState message={failureMessage(found.error)} requestId={failureReference(found.error)} onRetry={() => void found.refetch()} />}
          <div aria-live="polite" className="grid empty:hidden">
            {test.isPending && (
              <div aria-busy="true">
                <LoadingStatus label="Testing the rules" />
                <TextSkeleton className="w-64" />
              </div>
            )}
            {test.data && !test.isPending && (
              <p className="m-0 rounded-control bg-surface-subtle px-4 py-3 text-sm text-ink [overflow-wrap:anywhere]">{answer(test.data, rules)}</p>
            )}
          </div>
          {test.isError && <ErrorState message={failureMessage(test.error)} requestId={failureReference(test.error)} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button>Close</Button>
            </DialogClose>
            <Button variant="primary" disabled={!chosen} pending={test.isPending} pendingLabel="Testing…" onClick={() => chosen && test.mutate(chosen.value)}>
              Test
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function answer(result: RoutingTest, rules: Routing["rules"]): string {
  const place = rules.findIndex((rule) => rule.id === result.ruleId);
  const rule = rules[place];
  const named = rule ? `rule ${place + 1}, “${rule.name}”` : "a rule";
  switch (result.outcome) {
    case "RULE":
      return `${result.leadName} would go to ${result.memberName}, by ${named}.`;
    case "RULE_FALLBACK":
      return `${result.leadName} would go to ${result.memberName}, because nobody else of ${named} is available.`;
    case "WORKSPACE_FALLBACK":
      return `${result.leadName} would go to ${result.memberName}, because no rule finds anyone.`;
    default:
      return `${result.leadName} would stay unassigned, because no rule finds anyone.`;
  }
}
