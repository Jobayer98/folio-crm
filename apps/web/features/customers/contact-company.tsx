import Link from "next/link";
import { Badge } from "../../components/ui/badge";
import type { Contact } from "./api";

/**
 * A contact's company as the viewer may see it (BR-CUS-020): a link when visible, marked when archived (BR-CUS-016),
 * "Restricted company" with no name or link when it is outside the viewer's scope, "—" when there is none. `plain`
 * renders text only, for compact rows.
 */
export function ContactCompany({
  workspaceId,
  contact,
  plain,
  quiet,
}: { workspaceId: string; contact: Contact; plain?: boolean; quiet?: boolean }) {
  if (contact.companyRestricted) return <span className="text-ink-muted italic">Restricted company</span>;
  if (!contact.companyId || !contact.companyName) return plain ? <>No company</> : <span className="text-ink-subtle">—</span>;
  if (plain) return <>{`${contact.companyName}${contact.companyArchived ? " (archived)" : ""}`}</>;
  return (
    <>
      <Link href={`/w/${workspaceId}/companies/${contact.companyId}`} className={quiet ? "quiet-link" : undefined}>
        {contact.companyName}
      </Link>
      {contact.companyArchived && (
        <Badge tone="warning" className="ml-2 align-middle">
          Archived
        </Badge>
      )}
    </>
  );
}
