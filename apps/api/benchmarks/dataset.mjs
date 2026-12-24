// The large dataset of the benchmarks.

const words = {
  first: "Amara Ben Chloe Dan Elena Farah George Hana Ivan Julia Kwame Lena Marco Nadia Oscar Priya Quinn Rosa Sam Tara Umar Vera Will Xenia Yusuf Zoe Anders Beatriz Carlos Dina",
  last: "Okafor Smith Garcia Mueller Rossi Tanaka Ahmed Novak Silva Johnson Kim Dubois Andersson Kowalski Brown Petrov Hartwell Nguyen Costa Fischer Ali Moreau Larsen Haddad Walker Ivanova Santos Weber Cohen Murphy",
  trade: "Freight Print Coffee Garden Harbor Marine Dental Travel Textile Glass Solar Timber Music Bakery Fitness Legal Media Design Storage Electric",
  form: "Partners Studio Supply Works Group Trading Services Labs Collective Company",
};
/** A random word of a list; the row number keeps PostgreSQL from picking once for all rows. */
const pick = (list) => `(string_to_array('${words[list]}', ' '))[1 + floor(random() * ${words[list].split(" ").length})::int + 0 * n]`;

/**
 * Fills one workspace ("Large", 50 members) to `size` and a second one ("Beside") to three tenths of it, with the shape
 * of real data: two years of records, one in ten archived, nine deals in ten closed.
 */
export async function seedLarge({ admin, user, workspace }, size) {
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const others = [];
  for (let i = 0; i < 47; i += 1) others.push(await user(`Member ${i}`));
  const members = [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    ...others.map((one) => ({ user: one, role: "REP" })),
  ];
  const large = await workspace("Large", members);
  const beside = await workspace("Beside", [{ user: others[0], role: "OWNER" }]);
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [large.id]);
  for (const [i, id] of large.memberships.slice(1, 11).entries()) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [large.id, team.id, id, i === 0]);
  }
  for (const [ws, share] of [[large, 1], [beside, 0.3]]) {
    const n = (kind) => Math.round(size[kind] * share);
    // One record in fifty has no owner, one in ten is archived, and times spread over two years.
    const owned = `case when random() < 0.02 then null else ($2::uuid[])[1 + floor(random() * ${ws.memberships.length})::int + 0 * n] end`;
    const archived = "case when random() < 0.1 then now() end";
    const created = "now() - random() * interval '730 days'";
    const args = [ws.id, ws.memberships];
    await admin.query("set statement_timeout = 0");
    await admin.query(
      `insert into companies (workspace_id, name, domain, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("last")} || ' ' || ${pick("trade")} || ' ' || ${pick("form")}, 'company' || n || '.example.test', ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("companies")}) n`, args);
    await admin.query(
      `insert into contacts (workspace_id, first_name, last_name, email, job_title, company_id, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("first")}, ${pick("last")}, 'person' || n || '@example.test', 'Buyer', c.ids[1 + floor(random() * cardinality(c.ids))::int + 0 * n], ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("contacts")}) n, (select array_agg(id) ids from companies where workspace_id = $1) c`, args);
    await admin.query(
      `insert into leads (workspace_id, first_name, last_name, company_name, email, source, status, owner_membership_id, archived_at, created_at, updated_at)
       select $1, ${pick("first")}, ${pick("last")}, ${pick("trade")} || ' ' || ${pick("form")}, 'lead' || n || '@example.test', 'REFERRAL', (array['NEW', 'CONTACTED', 'QUALIFIED'])[1 + n % 3], ${owned}, ${archived}, ${created}, ${created}
       from generate_series(1, ${n("leads")}) n`, args);
    const { rows: [pipeline] } = await admin.query("insert into pipelines (workspace_id, name) values ($1, 'Sales') returning id", [ws.id]);
    const stages = [];
    for (const [i, [name, category, probability]] of [["New", "OPEN", 10], ["Qualified", "OPEN", 30], ["Proposal", "OPEN", 50], ["Negotiation", "OPEN", 75], ["Won", "WON", 100], ["Lost", "LOST", 0]].entries()) {
      const { rows: [stage] } = await admin.query(
        "insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, $3, $4, $5, $6) returning id",
        [ws.id, pipeline.id, name, category, probability, i + 1]);
      stages.push(stage.id);
    }
    ws.pipeline = pipeline.id;
    ws.stages = stages;
    // Nine deals in ten are closed. Every deal entered the open stages in turn, a day or more apart.
    await admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, archived_at, created_at, updated_at, sort_order, closed_at, closing_amount)
       select $1, $3, ($4::uuid[])[place], title, amount, owner, archived, created, created, n * 1024, case when place > 4 then created + interval '30 days' end, case when place > 4 then amount end
       from (
         select n, case when random() < 0.1 then 1 + n % 4 else 5 + n % 2 end place, ${pick("trade")} || ' ' || ${pick("form")} || ' ' || n title,
           round((random() * 50000)::numeric, 2) amount, ${owned} owner, ${archived} archived, ${created} - interval '30 days' created
         from generate_series(1, ${n("deals")}) n
       ) d`, [...args, pipeline.id, stages]);
    await admin.query(
      `insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, from_stage_id, to_stage_id, to_category, to_probability, amount, closing_amount, lost_reason, changed_at)
       select $1, d.id, s.n, case when s.n = 1 then 'CREATED' when s.n <= 4 then 'STAGE_CHANGED' else p.category end, $2, case when s.n > 1 then ($3::uuid[])[s.n - 1] end, p.id, p.category, p.probability, d.amount,
         case when s.n = 5 then d.amount end, case when s.n = 5 and p.category = 'LOST' then 'Price' end, d.created_at + (s.n - 1) * interval '7 days'
       from deals d cross join generate_series(1, 5) s(n)
       join pipeline_stages p on p.id = case when s.n < 5 then ($3::uuid[])[s.n] else d.stage_id end
       where d.workspace_id = $1 and s.n <= case when d.closed_at is null then array_position($3::uuid[], d.stage_id) else 5 end`, [ws.id, pipeline.id, stages]);
  }
  await admin.query("vacuum analyze");
  return { large, people: { Owner: owner, Manager: manager, Rep: rep } };
}

/** 100,000 conversations with 200,000 messages in the workspace of `seedLarge`. */
export async function seedConversations(admin, large) {
  // Four shared mailboxes with an inbox each hold 60 % of the conversations, ten personal ones the rest. Seven in ten
  // are linked to a contact. Every conversation has two messages of about 600 characters.
  await admin.query(
    `with made as (
       insert into integration_connections (workspace_id, provider, scope, owner_membership_id, display_name, ceiling, created_by_membership_id)
       select $1, 'gmail', case when n <= 4 then 'WORKSPACE' else 'PERSONAL' end, case when n > 4 then ($2::uuid[])[n - 2] end, 'Mailbox ' || n, '{}', $3
       from generate_series(1, 14) n returning id, owner_membership_id, display_name)
     insert into channel_accounts (workspace_id, connection_id, kind, owner_membership_id, address, display_name)
     select $1, id, case when owner_membership_id is null then 'SHARED' else 'PERSONAL' end, owner_membership_id, replace(lower(display_name), ' ', '') || '@folio.test', display_name from made`,
    [large.id, large.memberships, large.memberships[0]]);
  await admin.query("insert into inboxes (workspace_id, name) select $1, 'Inbox ' || n from generate_series(1, 4) n", [large.id]);
  await admin.query(
    `insert into inbox_channels (workspace_id, channel_account_id, inbox_id)
     select $1, a.id, i.id from channel_accounts a join inboxes i on i.workspace_id = $1 and i.name = replace(a.display_name, 'Mailbox', 'Inbox') where a.workspace_id = $1 and a.kind = 'SHARED'`, [large.id]);
  // The Rep and nine others work one inbox.
  await admin.query("insert into inbox_members (workspace_id, inbox_id, membership_id) select $1, i.id, m from inboxes i, unnest($2::uuid[]) m where i.workspace_id = $1 and i.name = 'Inbox 1'", [large.id, large.memberships.slice(2, 12)]);
  await admin.query(
    `insert into conversations (workspace_id, channel_account_id, inbox_id, subject, status, matched, assignee_membership_id, last_message_at)
     select $1, a.id, c.inbox_id, 'Order ' || n || ' and delivery', (array['OPEN', 'PENDING', 'CLOSED', 'CLOSED', 'CLOSED'])[1 + n % 5], a.kind = 'PERSONAL' or n % 10 < 7,
       case when a.kind = 'SHARED' and n % 3 = 0 then ($2::uuid[])[3 + n % 10] end, now() - n * interval '9 minutes'
     from generate_series(1, 100000) n
     join (select *, substring(display_name from '[0-9]+$')::int no from channel_accounts where workspace_id = $1) a on a.no = case when n % 5 < 3 then 1 + (n / 5) % 4 else 5 + (n / 5) % 10 end
     left join inbox_channels c on c.workspace_id = a.workspace_id and c.channel_account_id = a.id`, [large.id, large.memberships]);
  await admin.query(
    `insert into messages (workspace_id, conversation_id, channel_account_id, direction, from_address, from_name, to_addresses, sent_at, subject, body_text, status)
     select $1, c.id, c.channel_account_id, case when m = 1 then 'INBOUND' else 'OUTBOUND' end, 'person' || (1 + abs(hashtext(c.id::text)) % 30000) || '@example.test', 'A person', array['someone@example.test'],
       c.last_message_at - (2 - m) * interval '5 minutes', c.subject, repeat('We would like to ask about the ' || (array['invoice', 'delivery', 'coffee', 'contract'])[1 + abs(hashtext(c.id::text)) % 4] || ' of last week. ', 12), case when m = 2 then 'SENT' end
     from conversations c cross join generate_series(1, 2) m where c.workspace_id = $1`, [large.id]);
  await admin.query(
    `insert into conversation_links (workspace_id, conversation_id, contact_id, origin)
     select $1, c.id, p.ids[1 + abs(hashtext(c.id::text)) % cardinality(p.ids)], 'AUTO'
     from conversations c, (select array_agg(id) ids from contacts where workspace_id = $1) p where c.workspace_id = $1 and abs(hashtext(c.id::text || 'x')) % 10 < 7`, [large.id]);
}

export const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];
