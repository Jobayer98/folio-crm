"use client";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { isRecordId } from "../../lib/record-id";
import { formatDay, formatInZone } from "../engagement/public";
import { formatMoney } from "../sales/public";
import type { AuditEntry } from "./api";
import { entityName, fieldName, sentence } from "./labels";

/** What an entry's IDs stand for now. A name this map does not hold is shown as its kind alone. */
export interface Names {
  workspaceId: string;
  zone: string;
  currency: string;
  members: ReadonlyMap<string, string>;
  /** Pipelines and stages, archived ones included, and teams. */
  others: ReadonlyMap<string, string>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const pages: Record<string, string> = { lead: "leads", contact: "contacts", company: "companies", deal: "deals", quote: "quotes" };
const settings: Record<string, string> = { membership: "/members", invitation: "/members", team: "/teams", pipeline: "/pipelines", stage: "/pipelines", workspace: "" };

/** Where a record can be opened, if it has a page. */
export function recordHref(workspaceId: string, type: string, id: string): string | null {
  if (Object.hasOwn(pages, type)) return `/w/${workspaceId}/${pages[type]}/${id}`;
  return Object.hasOwn(settings, type) ? `/w/${workspaceId}/settings${settings[type]}` : null;
}

/** The record's name as the entry itself or the workspace's lists know it; otherwise null. */
export function recordName({ entity, changes }: AuditEntry, names: Names): string | null {
  const known = names.members.get(entity.id) ?? names.others.get(entity.id);
  if (known) return known;
  const latest = (key: string) => {
    const value = changes[key];
    const text = isObject(value) ? value.new : value;
    return typeof text === "string" && text ? text : null;
  };
  // A first name alone, from an entry that changed only that, would pass for the whole name.
  const person = latest("lastName") && [latest("firstName"), latest("lastName")].filter(Boolean).join(" ");
  return latest("title") ?? latest("name") ?? latest("subject") ?? (entity.type === "quote" ? latest("number") : null) ?? person ?? latest("email");
}

/** Every recorded field: its value, or the old one and the new one. Values are text, never markup. */
export function ChangeList({ entry, names }: { entry: AuditEntry; names: Names }) {
  const fields = Object.entries(entry.changes);
  if (fields.length === 0) return <p className="m-0 text-sm text-ink-muted">No details were recorded.</p>;
  return (
    <dl className="m-0 grid gap-x-4 gap-y-1.5 text-sm md:grid-cols-[11rem_minmax(0,1fr)]">
      {fields.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-ink-subtle">{fieldName(key)}</dt>
          <dd className="m-0 min-w-0 text-ink [overflow-wrap:anywhere] max-md:mb-1.5">
            <Change field={key} value={value} names={names} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Change({ field, value, names }: { field: string; value: unknown; names: Names }) {
  if (isObject(value) && value.changed === true) return <span className="text-ink-muted">Changed. The text itself is not kept here.</span>;
  if (!isObject(value) || !("old" in value || "new" in value)) return <Value field={field} value={value} names={names} />;
  return (
    <>
      <span className="sr-only">From </span>
      <del className="text-ink-subtle">
        <Value field={field} value={value.old} names={names} />
      </del>
      <ArrowRight className="mx-1.5 inline size-3.5 align-[-0.125em] text-ink-subtle" aria-hidden="true" />
      <span className="sr-only"> to </span>
      <Value field={field} value={value.new} names={names} />
    </>
  );
}

const kinds: Record<string, string> = { contactId: "contact", contactIds: "contact", companyId: "company", dealId: "deal" };
/** Fields that hold a code such as WALK_IN. Names, emails and the like are shown exactly as recorded. */
const codes = new Set(["status", "role", "source", "priority", "type", "category", "contactMode", "companyMode", "reason", "origin", "channel", "entity"]);
/** Codes that are names with a spelling of their own. */
const brands: Record<string, string> = { WHATSAPP: "WhatsApp" };

function Value({ field, value, names }: { field: string; value: unknown; names: Names }): ReactNode {
  if (value === null || value === undefined || value === "") return field.endsWith("MembershipId") ? "Nobody" : "Empty";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    if (value.length === 0) return "Empty";
    return value.map((item, place) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a recorded list never changes.
      <span key={place}>
        {place > 0 && ", "}
        <Value field={field} value={item} names={names} />
      </span>
    ));
  }
  if (isObject(value)) {
    if (typeof value.type === "string" && typeof value.id === "string") return <RecordLink type={value.type} id={value.id} names={names} />;
    return JSON.stringify(value);
  }
  const text = String(value);
  if (field.toLowerCase().endsWith("amount") || field === "unitPrice" || field === "subtotal") return formatMoney(text, names.currency);
  if (field === "probability") return `${text}%`;
  if (isRecordId(text)) {
    const kind = kinds[field];
    if (/membershipIds?$/i.test(field)) return names.members.get(text) ?? "A member";
    if (kind) return <RecordLink type={kind} id={text} names={names} />;
    return names.others.get(text) ?? (field.endsWith("Id") ? `A ${fieldName(field).toLowerCase()}` : "A record that no longer exists");
  }
  if (/(At|Date|Until)$/.test(field)) {
    if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return formatInZone(text, names.zone);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatDay(`${text}T00:00:00Z`, "UTC");
  }
  return codes.has(field) && /^[A-Za-z][A-Za-z_-]*$/.test(text) ? (Object.hasOwn(brands, text) ? brands[text] : sentence(text)) : text;
}

function RecordLink({ type, id, names }: { type: string; id: string; names: Names }) {
  const href = recordHref(names.workspaceId, type, id);
  if (!href) return entityName(type);
  return (
    <Link href={href} className="record-link">
      Open {entityName(type).toLowerCase()}
    </Link>
  );
}
