"use client";
import { type MappingRule, type MappingTarget, type Transform, attributionKeys, mappingRules } from "@folio/contracts/acquisition";
import { ChevronLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureReference, regions, useWorkspaceId } from "../tenancy/public";
import { acquisitionApi, type CaptureSourceDetail } from "./api";
import { captureFailure, cleanUpText, leadRows, newLeadsGoTo, targetLabel } from "./labels";
import { useCaptureCommand } from "./queries";
import { TestPanel } from "./test-panel";

type NameMode = "one" | "two";
type Paths = Partial<Record<MappingTarget, string>>;
/** Field errors by target, plus the two group rules. */
type Errors = Partial<Record<MappingTarget | "name" | "emailOrPhone", string>>;

const attributionTargets = attributionKeys.map((key) => `attribution.${key}` as const);
const defaults = new Map<MappingTarget, Transform[]>([...leadRows.map((row) => [row.target, row.transforms] as const), ...attributionTargets.map((target) => [target, [{ op: "trim" }] as Transform[]] as const)]);

const savedRules = (source: CaptureSourceDetail) => (source.mapping?.rules ?? []) as MappingRule[];

/** The steps a target is saved with: the saved ones when it had any, else the defaults; the phone country as chosen. */
function stepsFor(target: MappingTarget, saved: MappingRule | undefined, region: string): Transform[] | undefined {
  const base = saved?.transforms ?? defaults.get(target) ?? [];
  if (target !== "phone") return base.length ? base : undefined;
  return [...base.filter((step) => step.op !== "phone"), region ? { op: "phone", region } : { op: "phone" }];
}

/**
 * Edits the mapping as one row per Folio field (Acquisition §J). Required fields carry the red `*` as on the lead form:
 * the last name, and one group for email or phone. Saving creates a new version; earlier ones never change.
 */
export function MappingDialog({
  source,
  open,
  onOpenChange,
  onDone,
}: {
  source: CaptureSourceDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const saved = useMemo(() => new Map(savedRules(source).map((rule) => [rule.to, rule] as const)), [source]);
  const initialPaths = useMemo(() => Object.fromEntries([...saved].map(([target, rule]) => [target, rule.from])) as Paths, [saved]);
  const initialMode: NameMode = saved.has("firstName") || saved.has("lastName") ? "two" : "one";
  const initialRegion = saved.get("phone")?.transforms?.find((step) => step.op === "phone")?.region ?? "";
  const [mode, setMode] = useState<NameMode>(initialMode);
  const [paths, setPaths] = useState<Paths>(initialPaths);
  const [region, setRegion] = useState(initialRegion);
  const [errors, setErrors] = useState<Errors>({});
  const [step, setStep] = useState<"edit" | "test">("edit");
  const regionOptions = useMemo(() => regions(), []);
  const save = useCaptureCommand(workspaceId, (rules: MappingRule[]) =>
    acquisitionApi.saveMapping(workspaceId, source.id, { expectedVersion: source.version, rules }),
  );
  const dirty = mode !== initialMode || region !== initialRegion || JSON.stringify(paths) !== JSON.stringify(initialPaths);
  const close = (next: boolean) => {
    if (save.isPending) return;
    onOpenChange(next);
    if (!next) {
      setMode(initialMode);
      setPaths(initialPaths);
      setRegion(initialRegion);
      setErrors({});
      setStep("edit");
      save.reset();
    }
  };

  const visible = (target: MappingTarget) => (target === "fullName" ? mode === "one" : target === "firstName" || target === "lastName" ? mode === "two" : true);
  const build = (): MappingRule[] => {
    const rules: MappingRule[] = [];
    for (const target of [...leadRows.map((row) => row.target), ...attributionTargets]) {
      const from = paths[target]?.trim();
      if (!from || !visible(target)) continue;
      const transforms = stepsFor(target, saved.get(target), region);
      rules.push(transforms ? { from, to: target, transforms } : { from, to: target });
    }
    return rules;
  };
  /** The client's view of the rules: the grammar, then the required fields. The server checks both again. */
  const check = (rules: MappingRule[]): Errors => {
    const found: Errors = {};
    const parsed = mappingRules.safeParse(rules);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const rule = typeof issue.path[0] === "number" ? rules[issue.path[0]] : undefined;
        if (rule && !found[rule.to]) found[rule.to] = issue.message;
      }
    }
    const targets = new Set(rules.map((rule) => rule.to));
    if (mode === "one" && !targets.has("fullName")) found.fullName = "Enter the incoming field that holds the name.";
    if (mode === "two" && !targets.has("lastName")) found.lastName = "Enter the incoming field that holds the last name.";
    if (!targets.has("email") && !targets.has("phone")) found.emailOrPhone = "Enter the incoming field for the email, the phone or both.";
    return found;
  };
  const submit = () => {
    const rules = build();
    const found = check(rules);
    setErrors(found);
    if (Object.keys(found).length) return;
    save.mutate(rules, {
      onSuccess: (result) => {
        onDone(`Mapping saved as version ${result.version}`);
        close(false);
      },
      onError: (error) => {
        // The server names the failing rule as "rules.N...": shown on that rule's row.
        if (!(error instanceof ApiFailure)) return;
        const next: Errors = {};
        for (const [name, message] of Object.entries(error.details)) {
          const index = /^rules\.(\d+)/.exec(name)?.[1];
          const rule = index === undefined ? undefined : rules[Number(index)];
          if (rule) next[rule.to] = message;
        }
        setErrors(next);
      },
    });
  };
  const test = () => {
    const rules = build();
    const found = check(rules);
    setErrors(found);
    if (!Object.keys(found).length) setStep("test");
  };
  const failure = save.error && !Object.keys(errors).length ? save.error : null;
  const field = (target: MappingTarget, required = false) => (
    <FormField
      key={target}
      id={`mapping-${target.replace(".", "-")}`}
      label={targetLabel(target)}
      required={required}
      value={paths[target] ?? ""}
      maxLength={200}
      autoComplete="off"
      spellCheck={false}
      className="font-mono"
      disabled={save.isPending}
      onChange={(event) => setPaths({ ...paths, [target]: event.target.value })}
      // Campaign fields share one note, given once above them.
      hint={target.startsWith("attribution.") ? undefined : cleanUpText({ to: target, transforms: stepsFor(target, saved.get(target), region) })}
      error={errors[target]}
    />
  );
  const nextVersion = (source.currentMappingVersion ?? 0) + 1;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={step === "edit" ? "Edit mapping" : "Test the mapping"}
        description={
          step === "edit"
            ? `For each Folio field, the field in your request that fills it. Use dots for nested fields. Saving creates version ${nextVersion}${source.currentMappingVersion ? `; enquiries already processed keep version ${source.currentMappingVersion}` : ""}.`
            : "These are the fields you entered, not yet saved."
        }
        className="w-[min(44rem,calc(100vw-2rem))]"
        unsaved={dirty && !save.isPending}
      >
        {step === "test" ? (
          <>
            <TestPanel sourceId={source.id} rules={build()} ownerName={newLeadsGoTo(source)} />
            <DialogFooter>
              <Button onClick={() => setStep("edit")}>
                <ChevronLeft aria-hidden="true" />
                Back to the mapping
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            noValidate
            className="grid min-w-0 gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
              <div className="grid gap-4">
                <RadioGroupField
                  name="mapping-name-mode"
                  legend="The name arrives as"
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "one", label: "One field", description: "The last word becomes the last name, the rest the first name." },
                    { value: "two", label: "Separate first and last names" },
                  ]}
                />
                {mode === "one" ? (
                  field("fullName", true)
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {field("firstName")}
                    {field("lastName", true)}
                  </div>
                )}
                {field("companyName")}
              </div>
              <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" aria-describedby={errors.emailOrPhone ? "mapping-method-error" : "mapping-method-hint"}>
                <legend className="label-required mb-2 p-0 text-meta font-medium text-ink">Email or phone</legend>
                <div className="grid gap-4 md:grid-cols-2">
                  {field("email")}
                  {field("phone")}
                </div>
                <ComboboxField
                  id="mapping-phone-region"
                  label="Phone country"
                  value={region}
                  onChange={setRegion}
                  options={[{ value: "", label: "The workspace's phone country" }, ...regionOptions]}
                  placeholder="The workspace's phone country"
                  searchPlaceholder="Search countries"
                  emptyText="No country matches."
                  hint="For numbers sent without a + and country code."
                />
                {errors.emailOrPhone ? (
                  <span role="alert" id="mapping-method-error" className="text-sm text-danger">
                    {errors.emailOrPhone}
                  </span>
                ) : (
                  <span id="mapping-method-hint" className="text-sm text-ink-muted">
                    Map at least one. An enquiry with neither is rejected.
                  </span>
                )}
              </fieldset>
              <div className="grid gap-4 md:grid-cols-2">
                {field("submittedAt")}
                {field("consentTextRef")}
              </div>
              <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
                <legend className="mb-1 p-0 text-meta font-medium text-ink">Campaign tracking</legend>
                <p className="m-0 text-sm text-ink-muted">Trimmed and kept with each submission, not on the lead itself. Map only what your form sends.</p>
                <div className="grid gap-4 md:grid-cols-2">{attributionTargets.map((target) => field(target))}</div>
              </fieldset>
            </fieldset>
            {failure && <ErrorState message={captureFailure(failure)} requestId={failureReference(failure)} />}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={save.isPending}>Cancel</Button>
              </DialogClose>
              <Button disabled={save.isPending} onClick={test}>
                Test first
              </Button>
              <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
                Save mapping
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
