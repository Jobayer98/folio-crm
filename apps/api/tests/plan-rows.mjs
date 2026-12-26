/** A plan on offer with one published version, written past the application. */
export async function sellPlan(admin, { code, name, interval = "MONTH", price, currency = "EUR", entitlements = {}, sample = false, isDefault = false, trialDays = null, modules = ["contacts"] }) {
  await admin.query("insert into billing_plans (code, name, currency, is_default) values ($1, $2, $3, $4)", [code, name, currency, isDefault]);
  await admin.query(
    `insert into billing_plan_versions (plan_code, number, state, name, monthly_minor, yearly_minor, trial_days, modules, entitlements, sample, published_at)
      values ($1, 1, 'PUBLISHED', $2, $3, $4, $5, $6, $7, $8, now())`,
    [code, name, interval === "MONTH" ? price : null, interval === "YEAR" ? price : null, trialDays, modules, JSON.stringify(entitlements), sample],
  );
}

/** A subscription to the version a plan has on offer. */
export async function subscribeTo(admin, workspaceId, planCode, state, { seats = 1, trial = null, period = null, grace = null } = {}) {
  const { rowCount } = await admin.query(
    `insert into subscriptions (workspace_id, plan_code, plan_version_id, interval, state, seats, trial_ends_at, period_ends_at, grace_ends_at)
      select $1, plan_code, id, case when monthly_minor is null then 'YEAR' else 'MONTH' end, $3, $4, $5, $6, $7 from billing_plan_versions where plan_code = $2 and state = 'PUBLISHED'`,
    [workspaceId, planCode, state, seats, trial, period, grace],
  );
  if (rowCount !== 1) throw new Error(`No plan ${planCode} is on offer.`);
}

/** Changes the limits of a published version, which nothing but a test's own role can do, and only without the trigger. */
export async function rewriteLimits(admin, planCode, change) {
  await admin.query("begin");
  try {
    await admin.query("alter table billing_plan_versions disable trigger billing_plan_versions_keep");
    await admin.query("update billing_plan_versions set entitlements = jsonb_strip_nulls(entitlements || $2::jsonb) where plan_code = $1 and state = 'PUBLISHED'", [planCode, JSON.stringify(change)]);
    await admin.query("alter table billing_plan_versions enable trigger billing_plan_versions_keep");
    await admin.query("commit");
  } catch (error) {
    await admin.query("rollback");
    throw error;
  }
}
