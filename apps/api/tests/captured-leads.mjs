import { randomUUID } from "node:crypto";

/** Writes captured leads of a workspace straight into the database, in the states and at the times a report needs. */
export async function capturedLeads(admin, workspaceId, createdBy) {
  const { rows: [source] } = await admin.query(
    "insert into capture_sources (workspace_id, kind, display_name, lead_source, created_by_membership_id) values ($1, 'FORM', 'Quote form', 'WEBSITE', $2) returning id",
    [workspaceId, createdBy],
  );
  const { rows: [contact] } = await admin.query("insert into contacts (workspace_id, last_name, email) values ($1, 'Converted', 'converted@example.com') returning id", [workspaceId]);
  return async function capture({ at, leadSource = "WEBSITE", status = "NEW", owner = null, attribution = {}, archived = false, test = false }) {
    const converted = status === "CONVERTED";
    const { rows: [lead] } = await admin.query(
      `insert into leads (workspace_id, last_name, email, source, status, owner_membership_id, converted_at, converted_contact_id, disqualification_reason, archived_at)
       values ($1, 'Captured', $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [workspaceId, `${randomUUID()}@example.com`, leadSource, status, owner, converted ? new Date() : null, converted ? contact.id : null, status === "DISQUALIFIED" ? "No budget" : null, archived ? new Date() : null],
    );
    await admin.query(
      `insert into lead_submissions (workspace_id, source_id, delivery_id, external_submission_id, received_at, outcome, lead_id, owner_applied, attribution, is_test)
       values ($1, $2, $3, $4, $5, 'CREATED', $6, 'UNASSIGNED', $7, $8)`,
      [workspaceId, source.id, randomUUID(), randomUUID(), at, lead.id, JSON.stringify(attribution), test],
    );
    return lead.id;
  };
}
