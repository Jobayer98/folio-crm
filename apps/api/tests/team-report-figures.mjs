/**
 * A quarter of work for the team report (Q1 2026 in New York: from 2026-01-01T05:00Z up to 2026-04-01T04:00Z), with rows
 * on both sides of each edge. What each viewer should read from it is worked out by hand in the tests.
 */
export async function storeQuarter(admin, { workspaceId, rae, otto, mina, dana }) {
  const one = async (query, params) => (await admin.query(query, params)).rows[0].id;
  const pipeline = await one("insert into pipelines (workspace_id, name) values ($1, 'Report') returning id", [workspaceId]);
  const stage = {};
  for (const [position, category] of ["OPEN", "WON", "LOST"].entries()) {
    stage[category] = await one(
      "insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, $3, $3, $4, $5) returning id",
      [workspaceId, pipeline, category, { OPEN: 10, WON: 100, LOST: 0 }[category], position + 1],
    );
  }
  const contact = await one("insert into contacts (workspace_id, last_name, email) values ($1, 'Converted', 'converted@example.test') returning id", [workspaceId]);
  /** A lead with the owners it had, oldest first: [member, time]. */
  const lead = async (name, owners, { convertedAt = null, archived = false } = {}) => {
    const id = await one(
      `insert into leads (workspace_id, last_name, email, owner_membership_id, status, converted_at, converted_contact_id, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [workspaceId, name, `${name.toLowerCase()}@example.test`, owners.at(-1)[0], convertedAt ? "CONVERTED" : "NEW", convertedAt, convertedAt ? contact : null, archived ? new Date() : null],
    );
    for (const [member, at] of owners) await admin.query("insert into lead_assignments (workspace_id, lead_id, owner_membership_id, assigned_at) values ($1, $2, $3, $4)", [workspaceId, id, member, at]);
    return id;
  };
  const first = await lead("First", [[rae, "2026-01-01T05:00:00Z"]], { convertedAt: "2026-02-01T12:00:00Z" });
  await lead("Last", [[rae, "2026-04-01T03:59:59Z"]]);
  await lead("Before", [[rae, "2026-01-01T04:59:59Z"]], { convertedAt: "2026-03-01T12:00:00Z" });
  await lead("After", [[rae, "2026-04-01T04:00:00Z"]]);
  await lead("Returned", [[rae, "2026-01-10T12:00:00Z"], [otto, "2026-01-20T12:00:00Z"], [rae, "2026-02-10T12:00:00Z"]]);
  await lead("Archived", [[rae, "2026-01-05T12:00:00Z"]], { archived: true });
  const moved = await lead("Moved", [[rae, "2026-02-01T12:00:00Z"], [otto, "2026-02-02T12:00:00Z"]], { convertedAt: "2026-03-02T12:00:00Z" });

  let order = 0;
  const deal = (owner, category, amount, closedAt, archived = false) => {
    order += 1024;
    return admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, closing_amount, owner_membership_id, sort_order, closed_at, archived_at)
       values ($1, $2, $3, $4, $5::numeric, case when $7::timestamptz is null then null else $5::numeric end, $6, $8, $7, $9)`,
      [workspaceId, pipeline, stage[category], `${category} ${amount}`, amount, owner, closedAt, order, archived ? new Date() : null],
    );
  };
  await deal(rae, "WON", "100.50", "2026-01-01T05:00:00Z");
  await deal(rae, "WON", "300.00", "2026-03-15T12:00:00Z");
  await deal(rae, "WON", "200.25", "2026-04-01T04:00:00Z");
  await deal(rae, "WON", "999.00", "2026-02-01T12:00:00Z", true);
  await deal(rae, "LOST", "70.00", "2026-02-01T12:00:00Z");
  await deal(rae, "OPEN", "80.00", null);
  await deal(otto, "LOST", "60.00", "2026-02-01T12:00:00Z");
  await deal(dana, "WON", "50.00", "2026-02-01T12:00:00Z");

  const activity = (author, type, leadId, at, { rule = false, archived = false } = {}) =>
    admin.query(
      `insert into activities (workspace_id, type, subject, occurred_at, lead_id, author_membership_id, rule_id, rule_name, archived_at)
       values ($1, $2, 'Work', $3, $4, $5, case when $6 then gen_random_uuid() end, case when $6 then 'Rule' end, $7)`,
      [workspaceId, type, at, leadId, author, rule, archived ? new Date() : null],
    );
  await activity(rae, "CALL", first, "2026-01-01T05:00:00Z");
  await activity(rae, "CALL", first, "2026-01-01T04:59:59Z");
  await activity(rae, "EMAIL", first, "2026-02-01T12:00:00Z");
  await activity(rae, "NOTE", first, "2026-02-01T12:00:00Z", { rule: true });
  await activity(rae, "MEETING", first, "2026-02-01T12:00:00Z", { archived: true });
  await activity(rae, "NOTE", moved, "2026-02-01T13:00:00Z");
  // Around 8 March, when the clocks go forward in New York and the day has 23 hours.
  for (const at of ["2026-03-08T04:59:59Z", "2026-03-08T05:00:00Z", "2026-03-09T03:59:59Z", "2026-03-09T04:00:00Z"]) await activity(otto, "CALL", moved, at);

  const task = (leadId, status, dueAt, doneAt = null) =>
    admin.query(
      `insert into tasks (workspace_id, title, due_at, status, completed_at, cancelled_at, lead_id, assignee_membership_id)
       values ($1, 'Follow up', $2, $3::text, case when $3::text = 'COMPLETED' then $4::timestamptz end, case when $3::text = 'CANCELLED' then $4::timestamptz end, $5, $6)`,
      [workspaceId, dueAt, status, doneAt, leadId, rae],
    );
  await task(first, "COMPLETED", "2026-01-20T12:00:00Z", "2026-02-01T12:00:00Z");
  await task(first, "PENDING", "2026-03-01T12:00:00Z");
  await task(first, "COMPLETED", "2026-03-20T12:00:00Z", "2026-04-10T12:00:00Z");
  await task(first, "CANCELLED", "2026-03-20T12:00:00Z", "2026-03-25T12:00:00Z");
  await task(first, "PENDING", "2026-04-05T12:00:00Z");
  await task(moved, "PENDING", "2026-03-05T12:00:00Z");

  const mailbox = async (kind, owner) => {
    const connection = await one(
      "insert into integration_connections (workspace_id, provider, display_name, ceiling, created_by_membership_id) values ($1, 'google-mail', 'Mail', '{}', $2) returning id",
      [workspaceId, mina],
    );
    return one(
      "insert into channel_accounts (workspace_id, connection_id, kind, owner_membership_id, address, display_name) values ($1, $2, $3, $4, $5, 'Mail') returning id",
      [workspaceId, connection, kind, owner, `${kind.toLowerCase()}@folio.example.test`],
    );
  };
  const own = await mailbox("PERSONAL", rae);
  const shared = await mailbox("SHARED", null);
  /** Messages as [direction, minutes after the start, author, status, visibility]. */
  const conversation = async (account, start, messages) => {
    const at = (minutes) => new Date(Date.parse(start) + minutes * 60_000);
    const id = await one("insert into conversations (workspace_id, channel_account_id, subject, matched, last_message_at) values ($1, $2, 'Question', false, $3) returning id", [
      workspaceId,
      account,
      at(Math.max(...messages.map((message) => message[1]))),
    ]);
    for (const [direction, minutes, author = null, status = null, visibility = "EXTERNAL"] of messages) {
      await admin.query(
        `insert into messages (workspace_id, conversation_id, channel_account_id, direction, visibility, sent_at, author_membership_id, status, failure_code)
         values ($1, $2, $3, $4, $5, $6, $7, $8::text, case when $8::text = 'FAILED' then 'REJECTED' end)`,
        [workspaceId, id, account, direction, visibility, at(minutes), author, status],
      );
    }
  };
  // Answered from the mailbox itself, so by its owner; the later answer is not the first.
  await conversation(own, "2026-01-05T15:00:00Z", [["INBOUND", 0], ["OUTBOUND", 10], ["OUTBOUND", 20, otto, "SENT"]]);
  // Neither a note nor an email that was not sent is an answer.
  await conversation(own, "2026-02-05T15:00:00Z", [["INBOUND", 0], ["OUTBOUND", 5, mina, null, "INTERNAL"], ["OUTBOUND", 7, rae, "FAILED"], ["OUTBOUND", 30, rae, "SENT"]]);
  await conversation(shared, "2026-02-05T15:00:00Z", [["INBOUND", 0], ["OUTBOUND", 60, otto, "DELIVERED"]]);
  await conversation(shared, "2026-02-06T15:00:00Z", [["INBOUND", 0], ["OUTBOUND", 1]]);
  await conversation(own, "2026-03-31T15:00:00Z", [["INBOUND", 0], ["OUTBOUND", 2880, rae, "SENT"]]);
  await conversation(own, "2026-03-01T15:00:00Z", [["INBOUND", 0]]);
}
