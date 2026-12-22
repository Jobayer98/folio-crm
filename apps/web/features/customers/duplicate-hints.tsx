"use client";
import { contactFieldRules, hintDomain, normalizePhone } from "@folio/contracts/customers";
import { ExternalLink, TriangleAlert } from "lucide-react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { hintsApi, type CompanyHintInput, type PersonHintInput } from "./api";
import { useDuplicateHints } from "./queries";

/**
 * What a contact or lead form sends for hints: only values that are already a valid email or a readable phone, so
 * half-typed input costs no request (the server would match nothing anyway). Null when there is nothing to check.
 */
export function personHintInput(
  email: string,
  phone: string,
  region: string,
  excludeId?: string | undefined,
): PersonHintInput | null {
  const typedEmail = email.trim();
  const typedPhone = phone.trim();
  const validEmail = typedEmail && contactFieldRules.email.safeParse(typedEmail).success ? typedEmail : "";
  const validPhone = typedPhone && normalizePhone(typedPhone, region || null).ok ? typedPhone : "";
  if (!validEmail && !validPhone) return null;
  return {
    email: validEmail,
    phone: validPhone,
    phoneRegion: validPhone && !validPhone.startsWith("+") ? region : "",
    excludeId,
  };
}

/** What a company form sends for hints: the trimmed name and a domain that is already a valid hostname. */
export function companyHintInput(name: string, domain: string, excludeId?: string | undefined): CompanyHintInput | null {
  // Code points, not UTF-16 units, so an emoji is never cut in half (BR-CUS-010 counts code points).
  const typedName = Array.from(name.trim()).slice(0, 200).join("");
  const validDomain = domain.trim() ? (hintDomain(domain) ?? "") : "";
  if (!typedName && !validDomain) return null;
  return { name: typedName, domain: validDomain, excludeId };
}

/** One look-alike record: a link that opens it in a new tab, a secondary line and why it matched. */
export interface DuplicateHint {
  id: string;
  href: string;
  name: string;
  /** Secondary text such as "Lead · New" or the company name; plain text. */
  detail?: string | undefined;
  reason: string;
}

/** "Email matches", "Email and phone match": why a record was suggested, in words (never colour alone). */
export function matchReason(matchedOn: readonly string[]) {
  const words: Record<string, string> = { email: "Email", phone: "Phone", name: "Name", domain: "Domain" };
  const parts = matchedOn.map((key) => words[key] ?? key);
  if (parts.length === 0) return "";
  if (parts.length === 1) return `${parts[0]} matches`;
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)?.toLowerCase()} match`;
}

/**
 * The duplicate-hint panel under the fields it checks. It is a polite live region that stays mounted, so screen readers
 * hear when matches appear; with no visible matches it is empty, which looks the same whether nothing matched or only
 * records the viewer cannot see. Names are rendered as text. Links open in a new tab so the form keeps its input.
 * Saving is never blocked.
 */
export function DuplicateHintPanel({
  id,
  title,
  note,
  hints,
  onMerge,
}: {
  id: string;
  title: string;
  note: string;
  hints: readonly DuplicateHint[];
  /** Offered only when editing a record the viewer may merge; the caller opens the merge dialog. */
  onMerge?: ((hintId: string) => void) | undefined;
}) {
  return (
    <div id={id} role="status" aria-live="polite" className="min-w-0">
      {hints.length > 0 && (
        <section
          aria-labelledby={`${id}-title`}
          className="grid gap-2 rounded-control border border-warning/30 bg-warning-tint px-4 py-3 text-ink"
        >
          <h3 id={`${id}-title`} className="m-0 flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
            {title}
          </h3>
          <ul className="m-0 grid list-none gap-0 p-0">
            {hints.map((hint) => (
              <li
                key={hint.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-warning/20 py-2 first:border-t-0"
              >
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                  <a
                    href={hint.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-baseline gap-1 font-medium text-action underline-offset-2 hover:underline focus-visible:underline"
                  >
                    {hint.name}
                    <ExternalLink className="size-3 shrink-0 self-center" aria-hidden="true" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  {hint.detail && <span className="text-ink-muted"> · {hint.detail}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <Badge>{hint.reason}</Badge>
                  {onMerge && (
                    <Button size="sm" variant="ghost" aria-label={`Merge with ${hint.name}`} onClick={() => onMerge(hint.id)}>
                      Merge…
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <p className="m-0 text-xs text-ink-muted">{note}</p>
        </section>
      )}
    </div>
  );
}

/** Possible duplicate contacts for the contact form. */
export function ContactHints({
  workspaceId,
  input,
  onMerge,
}: {
  workspaceId: string;
  input: PersonHintInput | null;
  onMerge?: ((contactId: string) => void) | undefined;
}) {
  const matches = useDuplicateHints(workspaceId, "contacts", input, hintsApi.contacts);
  return (
    <DuplicateHintPanel
      id="contact-duplicates"
      title="This person may already exist"
      note={onMerge ? "You can still save, or merge the two contacts." : "You can still save."}
      onMerge={onMerge}
      hints={matches.map((match) => ({
        id: match.id,
        href: `/w/${workspaceId}/contacts/${match.id}`,
        name: match.name || "Unnamed contact",
        detail: match.companyName ?? undefined,
        reason: matchReason(match.matchedOn),
      }))}
    />
  );
}

/** Similar companies for the company form. */
export function CompanyHints({
  workspaceId,
  input,
  onMerge,
}: {
  workspaceId: string;
  input: CompanyHintInput | null;
  onMerge?: ((companyId: string) => void) | undefined;
}) {
  const matches = useDuplicateHints(workspaceId, "companies", input, hintsApi.companies);
  return (
    <DuplicateHintPanel
      id="company-duplicates"
      title="Similar companies"
      note={onMerge ? "You can still save, or merge the two companies." : "You can still save."}
      onMerge={onMerge}
      hints={matches.map((match) => ({
        id: match.id,
        href: `/w/${workspaceId}/companies/${match.id}`,
        name: match.name,
        detail: match.domain ?? undefined,
        reason: matchReason(match.matchedOn),
      }))}
    />
  );
}
