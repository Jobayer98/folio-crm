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

export const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];
