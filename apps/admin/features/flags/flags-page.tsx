"use client";
import { type OperatorFlagFields, operatorFlagCreate, operatorPlanModules } from "@folio/contracts/operator-console";
import { ArrowRight, Flag as FlagIcon, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FlagBadge } from "../../components/feature-access";
import { SelectField, TextArea, TextField } from "../../components/fields";
import { Dialog, useToast } from "../../components/overlays";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Button, FailureCallout, PageHeader, Titled } from "../../components/ui";
import { type Schema, ApiFailure, api } from "../../lib/api";
import { useForm } from "../../lib/form";
import { dateTime, number, relative } from "../../lib/format";
import { useModules } from "../modules/public";
import { Page, useSession } from "../shell/public";
import { type Flag, useRefresh } from "./data";

const config: TableConfig<Flag> = {
  label: "Feature flags",
  path: "flags",
  defaultSort: "-updated",
  defaultSize: 25,
  search: "Search flags or keys",
  rowKey: ({ id }) => id,
  rowName: ({ name }) => name,
  rowHref: ({ id }) => `/flags/${id}`,
  rowActions: ({ id }) => [{ label: "Open flag", icon: ArrowRight, href: `/flags/${id}` }],
  empty: { icon: FlagIcon, title: "No flags yet", text: "A flag releases a part of a module to some businesses first. Everything without a flag is released to all." },
  columns: [
    { key: "name", label: "Flag", sort: "name", render: ({ name, key }) => <Titled title={name} detail={key} /> },
    { key: "module", label: "Module", sort: "module", render: ({ moduleName }) => moduleName },
    { key: "production", label: "Production", sort: "state", render: ({ enabled, production }) => <FlagBadge enabled={enabled} stage={production} /> },
    { key: "staging", label: "Staging", render: ({ enabled, staging }) => <FlagBadge enabled={enabled} stage={staging} /> },
    { key: "targets", label: "Targets", sort: "targets", numeric: true, render: ({ targets }) => number(targets) },
    { key: "updated", label: "Changed", sort: "updated", render: ({ updatedAt }) => <span className="nowrap" title={dateTime(updatedAt)}>{relative(updatedAt)}</span> },
  ],
};
const spec = specOf(config, ["module", "state"]);
const stateFilter: Filter = {
  name: "state",
  label: "Production",
  options: [
    { value: "ON", label: "On" },
    { value: "OFF", label: "Off" },
    { value: "STOPPED", label: "Off everywhere" },
  ],
};

/** The switches that release parts of modules to some businesses first. */
export function FlagsPage() {
  return (
    <Page title="Feature Flags" permission="features.view">
      <Flags />
    </Page>
  );
}

function Flags() {
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const modules = useModules().data;
  const filters = useMemo<Filter[]>(() => [{ name: "module", label: "Module", options: operatorPlanModules.map((value) => ({ value, label: modules?.find(({ key }) => key === value)?.name ?? value })) }, stateFilter], [modules]);
  return (
    <>
      <PageHeader
        title="Feature Flags"
        description="Release a feature to some businesses first. A flag never gives what a plan or a role does not allow."
        actions={
          can("features.manage") && (
            <Button icon={Plus} variant="primary" onClick={() => setCreating(true)}>
              Create flag
            </Button>
          )
        }
      />
      <DataTable config={config} spec={spec} filters={filters} />
      <Dialog open={creating} onOpenChange={setCreating} title="Create feature flag" description="A new flag is off in every environment.">
        <CreateForm close={() => setCreating(false)} />
      </Dialog>
    </>
  );
}

/** "New pipeline board" suggests "new_pipeline_board". */
const suggested = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 40)
    .replace(/_+$/, "");

function CreateForm({ close }: { close: () => void }) {
  const router = useRouter();
  const refresh = useRefresh();
  const toast = useToast();
  const modules = useModules();
  const [key, setKey] = useState("");
  const [typedKey, setTypedKey] = useState(false);
  const { errors, failed, pending, onSubmit } = useForm(
    (values) => {
      const checked = operatorFlagCreate.safeParse(values);
      const problems: Record<string, string> = {};
      if (!checked.success) for (const { path, message } of checked.error.issues) problems[String(path[0])] ??= message;
      return problems;
    },
    async (values) => {
      try {
        const { data } = await api<Schema["OperatorFlagResponse"]>("POST", "flags", { body: operatorFlagCreate.parse(values) satisfies OperatorFlagFields });
        void refresh();
        toast("Flag created", { detail: "It is off everywhere." });
        router.push(`/flags/${data.id}`);
      } catch (error) {
        // Said at the field, where it can be put right.
        if (error instanceof ApiFailure && error.code === "DUPLICATE_KEY") throw new ApiFailure(400, "INVALID_INPUT", error.message, { key: "Another flag has this key." }, error.requestId);
        throw error;
      }
    },
  );
  return (
    <form method="post" noValidate onSubmit={onSubmit}>
      <div className="modal-body">
        {failed !== undefined && <FailureCallout error={failed} />}
        <TextField label="Name" name="name" required maxLength={60} autoComplete="off" error={errors.name} onChange={({ target }) => !typedKey && setKey(suggested(target.value))} />
        <TextField
          label="Key"
          name="key"
          required
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          inputClass="mono"
          hint="Lower-case letters, digits and underscores. It can’t be changed later: the code asks for it."
          error={errors.key}
          value={key}
          onChange={({ target }) => {
            setTypedKey(target.value !== "");
            setKey(target.value);
          }}
        />
        <SelectField label="Module" name="module" required defaultValue="" error={errors.module} hint={modules.isError ? "The names could not be loaded, so the keys are shown." : "The flag works only for businesses that have this module."}>
          <option value="">Choose a module</option>
          {operatorPlanModules.map((value) => (
            <option key={value} value={value}>
              {modules.data?.find((module) => module.key === value)?.name ?? value}
            </option>
          ))}
        </SelectField>
        <TextArea label="What it releases" name="description" required maxLength={160} rows={2} error={errors.description} />
      </div>
      <footer className="modal-foot">
        <Button onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary" pending={pending} pendingLabel="Creating…">
          Create flag
        </Button>
      </footer>
    </form>
  );
}
