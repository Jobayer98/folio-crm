"use client";
import { fieldKey } from "@folio/contracts/customization";
import type { CustomValues } from "@folio/contracts/custom-values";
import { Columns3 } from "lucide-react";
import Link from "next/link";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useMembership, useWorkspaceSettings } from "../tenancy/public";
import type { CustomField, CustomFieldEntity, CustomFieldType } from "./api";
import { CustomFieldValue } from "./custom-values";
import { useCustomFields } from "./queries";

/** As many columns as a saved view may hold (BR-CFG-010). */
export const columnLimit = 20;
const sortableTypes: readonly CustomFieldType[] = ["TEXT", "URL", "EMAIL", "NUMBER", "MONEY", "DATE", "SELECT"];

/** The sort key of a custom column, as the query descriptors name it. */
export const customSort = (key: string) => `custom.${key}` as const;
export type CustomSort = ReturnType<typeof customSort>;
export const isCustomSort = (sort: string): sort is CustomSort => sort.startsWith("custom.") && fieldKey.safeParse(sort.slice(7)).success;

/** The custom columns an address asks for (`columns=badge,interest`): valid keys, each once, at most twenty. */
export function readColumns(params: URLSearchParams): string[] {
  const keys = (params.get("columns") ?? "").split(",").filter((key) => fieldKey.safeParse(key).success);
  return [...new Set(keys)].slice(0, columnLimit);
}

/** The `columns` parameter for the chosen keys, or nothing when none are chosen. */
export const writeColumns = (keys: readonly string[]) => (keys.length ? keys.join(",") : "");

/**
 * The chosen custom columns that still exist and are active, in the chosen order, with what a header needs. Keys of
 * fields since archived or removed are ignored, so an old link still opens.
 */
export function useCustomColumns(workspaceId: string, entity: CustomFieldEntity, keys: readonly string[]) {
  const query = useCustomFields(workspaceId, entity);
  const settings = useWorkspaceSettings(workspaceId);
  const active = (query.data ?? []).filter((field) => !field.archived);
  const columns = keys.flatMap((key) => active.filter((field) => field.key === key));
  return {
    available: active,
    columns,
    currency: settings.data?.currency,
    sortable: (field: CustomField) => sortableTypes.includes(field.type),
  };
}

/** One custom value in a list cell; empty shows the usual dash. */
export function CustomCell({ field, values, currency }: { field: CustomField; values: CustomValues; currency: string | undefined }) {
  const value = values[field.key];
  if (value === undefined) return <span className="text-ink-subtle">—</span>;
  return <CustomFieldValue field={field} value={value} currency={currency} />;
}

/**
 * The list toolbar's Columns menu: the workspace's own fields as columns to show, in definition order, at most twenty.
 * With no fields yet it says so, and points Owners and Admins to Settings.
 */
export function ColumnsMenu({
  workspaceId,
  entity,
  chosen,
  onChange,
}: {
  workspaceId: string;
  entity: CustomFieldEntity;
  chosen: readonly string[];
  onChange: (keys: string[]) => void;
}) {
  const { available } = useCustomColumns(workspaceId, entity, chosen);
  const membership = useMembership(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("customization.manage"));
  const shown = chosen.filter((key) => available.some((field) => field.key === key));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">
          <Columns3 aria-hidden="true" />
          Columns{shown.length > 0 && <span className="text-ink-muted"> · {shown.length}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Your workspace's fields</DropdownMenuLabel>
        {available.length === 0 ? (
          canManage ? (
            <DropdownMenuItem asChild>
              <Link href={`/w/${workspaceId}/settings/customization`}>Add fields in Settings</Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled>No fields of your own yet</DropdownMenuItem>
          )
        ) : (
          available.map((field) => {
            const checked = shown.includes(field.key);
            return (
              <DropdownMenuCheckboxItem
                key={field.id}
                checked={checked}
                disabled={!checked && shown.length >= columnLimit}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(next) => onChange(next ? [...shown, field.key] : shown.filter((key) => key !== field.key))}
              >
                {field.label}
              </DropdownMenuCheckboxItem>
            );
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A table row's cells for the shown custom columns. */
export function CustomTableCells({ columns, values, currency }: { columns: CustomField[]; values: CustomValues; currency: string | undefined }) {
  return (
    <>
      {columns.map((field) => (
        <td key={field.id} className="max-w-56 px-4 py-3 text-ink-muted [overflow-wrap:anywhere]">
          <CustomCell field={field} values={values} currency={currency} />
        </td>
      ))}
    </>
  );
}

/** The shown custom columns as label and value lines, for a list's stacked rows below 768 px. */
export function CustomRowFacts({ columns, values, currency }: { columns: CustomField[]; values: CustomValues; currency: string | undefined }) {
  if (columns.length === 0) return null;
  return (
    <dl className="m-0 grid gap-0.5 text-sm">
      {columns.map((field) => (
        <div key={field.id} className="flex min-w-0 gap-1.5">
          <dt className="shrink-0 text-ink-subtle">{field.label}:</dt>
          <dd className="m-0 min-w-0 text-ink-muted [overflow-wrap:anywhere]">
            <CustomCell field={field} values={values} currency={currency} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
