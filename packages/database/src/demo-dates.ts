import { readDatabaseEnv } from "@folio/config/env";
import pg from "pg";

/**
 * Run on the server, after the demo workspace was loaded and then every day: node packages/database/dist/demo-dates.js
 * The demo is made in one go, so every record would be as old as the others and every sale would take 0 days. This
 * dates the deals of the one workspace that DEMO_EMAIL owns from the activities logged on them, over the past weeks,
 * and with them the companies, contacts and leads, so that nothing is younger than a deal it belongs to.
 *
 * It has the application's own rights and no more. Deal history therefore keeps the moment it was written (BR-SAL-025).
 * Later runs move every date forward by the days since the run before, so that the demo looks as fresh as when it was
 * loaded; a second run on the same day changes nothing. The deal won last is always won today: the dashboard opens on
 * the current month, which would be empty in its first days. Exit 0 when the dates are right, 1 when refused or failed.
 */

/** Closed deals took from under half to nearly all of the time since they began. */
const CYCLES = [0.45, 0.75, 0.6, 0.9];

class Refused extends Error {}

const spreadDeals = `
  with begun as (
    select d.id, d.closed_at is not null as closed,
      least(d.created_at, (select min(a.occurred_at) from activities a where a.workspace_id = d.workspace_id and a.deal_id = d.id) - interval '1 day') as began
    from deals d where d.workspace_id = $1
  ), numbered as (
    select id, closed, began, row_number() over (partition by closed order by began, id) - 1 as n from begun
  )
  update deals d set
    created_at = b.began,
    closed_at = case when b.closed then b.began + (now() - b.began) * ($2::float8[])[b.n % cardinality($2::float8[]) + 1] end,
    updated_at = case when b.closed then b.began + (now() - b.began) * ($2::float8[])[b.n % cardinality($2::float8[]) + 1] else b.began + (now() - b.began) * 0.7 end
  from numbered b where d.workspace_id = $1 and d.id = b.id`;

/** Each statement takes the workspace; the deals' dates are set by then. */
const others = [
  // A lead was there some days before the deal it became; the others before their first activity, or within ten days.
  `with dated as (
     select l.id, dl.created_at as converted, coalesce(dl.created_at - interval '6 days',
       (select min(a.occurred_at) from activities a where a.workspace_id = l.workspace_id and a.lead_id = l.id) - interval '1 day',
       now() - interval '1 day' * (1 + row_number() over (partition by dl.id is null order by l.id) % 10)) as began
     from leads l left join deals dl on dl.workspace_id = l.workspace_id and dl.id = l.converted_deal_id
     where l.workspace_id = $1)
   update leads l set created_at = least(l.created_at, d.began), converted_at = coalesce(d.converted, l.converted_at),
     updated_at = coalesce(d.converted, least(l.updated_at, d.began + (now() - d.began) / 2))
   from dated d where l.workspace_id = $1 and l.id = d.id`,
  `update deal_contacts c set created_at = d.created_at from deals d where c.workspace_id = $1 and d.workspace_id = $1 and d.id = c.deal_id`,
  // Converting a lead makes its company, contact and deal at once; anyone else was known before the deal.
  `with first as (
     select d.company_id as id, min(case when l.id is null then d.created_at - interval '3 days' else d.created_at end) as began
     from deals d left join leads l on l.workspace_id = d.workspace_id and l.converted_deal_id = d.id
     where d.workspace_id = $1 and d.company_id is not null group by d.company_id)
   update companies c set created_at = least(c.created_at, f.began), updated_at = least(c.updated_at, f.began) from first f where c.workspace_id = $1 and c.id = f.id`,
  `with first as (
     select dc.contact_id as id, min(case when l.id is null then d.created_at - interval '2 days' else d.created_at end) as began
     from deal_contacts dc join deals d on d.workspace_id = dc.workspace_id and d.id = dc.deal_id
     left join leads l on l.workspace_id = d.workspace_id and l.converted_deal_id = d.id
     where dc.workspace_id = $1 group by dc.contact_id)
   update contacts c set created_at = least(c.created_at, f.began), updated_at = least(c.updated_at, f.began) from first f where c.workspace_id = $1 and c.id = f.id`,
];

/**
 * What is in the past stays there, also when somebody added a record since. An empty date stays empty: least() alone
 * would make it now. Activities keep the time they were made until they are moved, so the oldest of those times tells
 * how far the workspace has come.
 */
const past = (...columns: string[]) => columns.map((column) => `${column} = case when ${column} is not null then least(${column} + $2 * interval '1 day', now()) end`).join(", ");
const moves = [
  `update deals set ${past("created_at", "updated_at", "closed_at")}, expected_close_date = expected_close_date + $2::int where workspace_id = $1`,
  `update leads set ${past("created_at", "updated_at", "converted_at", "scored_at")} where workspace_id = $1`,
  `update companies set ${past("created_at", "updated_at")} where workspace_id = $1`,
  `update contacts set ${past("created_at", "updated_at")} where workspace_id = $1`,
  `update deal_contacts set ${past("created_at")} where workspace_id = $1`,
  `update activities set ${past("created_at", "updated_at", "occurred_at")} where workspace_id = $1`,
  `update tasks set ${past("created_at", "updated_at", "completed_at", "cancelled_at")}, due_at = due_at + $2 * interval '1 day' where workspace_id = $1`,
  `update reminders set remind_at = remind_at + $2 * interval '1 day' where workspace_id = $1 and status = 'SCHEDULED'`,
];

/**
 * A meeting two weeks past comes back four weeks later, on the same weekday and hour, and one that is over has taken
 * place: the calendar stays filled without meetings on a Sunday. Nobody is reminded of an invented meeting.
 */
const pastMeetings = `
  update meetings set starts_at = (starts_at at time zone $2 + interval '28 days' * ceil(extract(epoch from now() - interval '14 days' - ends_at) / 2419200)) at time zone $2,
     ends_at = (starts_at at time zone $2 + interval '28 days' * ceil(extract(epoch from now() - interval '14 days' - ends_at) / 2419200)) at time zone $2 + (ends_at - starts_at),
     status = 'SCHEDULED', remind_at = null, reminder_done_at = now(), updated_at = now()
   where workspace_id = $1 and status <> 'CANCELED' and ends_at < now() - interval '14 days'`;
const overMeetings = "update meetings set status = 'COMPLETED' where workspace_id = $1 and status = 'SCHEDULED' and ends_at < now() - interval '12 hours'";
// A recorded warning or missed target stays as it happened (the database refuses a change), and so does its ticket.
const later = (...columns: string[]) => columns.map((column) => `${column} = ${column} + $2 * interval '1 day'`).join(", ");
const ticketMove = `
  update tickets set ${past("created_at", "updated_at", "first_responded_at", "resolved_at", "closed_at", "first_response_running_since", "resolution_running_since")},
    ${later("first_response_due_at", "first_response_warn_at", "resolution_due_at", "resolution_warn_at", "next_alert_at")}
  where workspace_id = $1 and first_response_warned_at is null and first_response_breached_at is null and resolution_warned_at is null and resolution_breached_at is null`;

const wonToday = `
  update deals set closed_at = date_trunc('day', now(), $2), updated_at = date_trunc('day', now(), $2)
  where workspace_id = $1 and id = (
    select d.id from deals d join pipeline_stages s on s.workspace_id = d.workspace_id and s.id = d.stage_id
    where d.workspace_id = $1 and s.category = 'WON' and d.created_at < date_trunc('day', now(), $2) order by d.closed_at desc, d.id limit 1)`;

async function refresh(client: pg.Client, email: string): Promise<string> {
  const { rows: people } = await client.query<{ id: string }>("select id from users where normalized_email = $1", [email]);
  const owner = people[0]?.id;
  if (!owner) throw new Refused("DEMO_EMAIL has no account. Load the demo workspace first.");
  await client.query("select set_config('app.user_id', $1, true)", [owner]);
  const { rows: owned } = await client.query<{ workspace_id: string }>("select workspace_id from workspace_memberships where user_id = $1 and role = 'OWNER' and status = 'ACTIVE'", [owner]);
  const [target] = owned;
  if (!target || owned.length > 1) throw new Refused(`The account of DEMO_EMAIL must own exactly one workspace; it owns ${owned.length}.`);
  const id = target.workspace_id;
  await client.query("select set_config('app.workspace_id', $1, true)", [id]);
  // Two runs at once wait for each other here.
  const { rows: found } = await client.query<{ timezone: string }>("select timezone from workspaces where id = $1 for no key update", [id]);
  const zone = found[0]?.timezone;
  // Deal history keeps the moment of loading, so a deal that begins at another time has been spread.
  const { rows: state } = await client.query<{ spread: boolean; days: number }>(
    `select exists (select 1 from deals d join deal_history h on h.workspace_id = d.workspace_id and h.deal_id = d.id and h.kind = 'CREATED'
         where d.workspace_id = $1 and abs(extract(epoch from d.created_at - h.changed_at)) > 3600) as spread,
       coalesce((now() at time zone $2)::date - (min(a.created_at) at time zone $2)::date, 0) as days
     from activities a where a.workspace_id = $1`,
    [id, zone],
  );
  const { spread = false, days = 0 } = state[0] ?? {};
  if (!spread) {
    await client.query(spreadDeals, [id, CYCLES]);
    for (const statement of others) await client.query(statement, [id]);
  }
  if (days > 0) {
    for (const statement of [...moves, ticketMove]) await client.query(statement, [id, days]);
    await client.query(pastMeetings, [id, zone]);
    await client.query(overMeetings, [id]);
  }
  if (spread && days <= 0) return "The demo's dates are up to date.";
  await client.query(wonToday, [id, zone]);
  return spread ? `The demo's dates moved forward by ${days} ${days === 1 ? "day" : "days"}.` : "The demo's dates are spread over the past weeks.";
}

async function main() {
  const email = process.env.DEMO_EMAIL?.trim().toLowerCase();
  if (!email) throw new Refused("Set DEMO_EMAIL first.");
  const client = new pg.Client({ ...readDatabaseEnv(process.env, "runtime"), connectionTimeoutMillis: 5000, statement_timeout: 60000 });
  await client.connect();
  try {
    await client.query("begin");
    const said = await refresh(client, email);
    await client.query("commit");
    console.log(said);
  } finally {
    // Ends an open transaction as well: a failure changes nothing.
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Refused ? error.message : error);
  process.exitCode = 1;
});
