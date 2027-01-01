/** Every module that is built, as the plan file sells them. */
export const BUILT_MODULES = ["contacts", "leads", "deals", "activities", "reports", "customization", "imports", "files", "conversations", "lead_capture", "automation", "sales_operations", "api", "calendar", "marketing", "support"];

/** A plan on offer with one published version, written past the application. */
export async function sellPlan(admin, { code, name, interval = "MONTH", price, yearly = null, currency = "EUR", entitlements = {}, sample = false, isDefault = false, trialDays = null, modules = BUILT_MODULES }) {
  await admin.query("insert into billing_plans (code, name, currency, is_default) values ($1, $2, $3, $4)", [code, name, currency, isDefault]);
  await admin.query(
    `insert into billing_plan_versions (plan_code, number, state, name, monthly_minor, yearly_minor, trial_days, modules, entitlements, sample, published_at)
      values ($1, 1, 'PUBLISHED', $2, $3, $4, $5, $6, $7, $8, now())`,
    [code, name, interval === "MONTH" ? price : null, interval === "YEAR" ? price : yearly, trialDays, modules, JSON.stringify(entitlements), sample],
  );
}

/** A subscription to the version a plan has on offer. */
export async function subscribeTo(admin, workspaceId, planCode, state, { seats = 1, trial = null, period = null, grace = null, yearly = false } = {}) {
  const { rowCount } = await admin.query(
    `insert into subscriptions (workspace_id, plan_code, plan_version_id, interval, state, seats, trial_ends_at, period_ends_at, grace_ends_at)
      select $1, plan_code, id, case when monthly_minor is null or $8 then 'YEAR' else 'MONTH' end, $3, $4, $5, $6, $7 from billing_plan_versions where plan_code = $2 and state = 'PUBLISHED'`,
    [workspaceId, planCode, state, seats, trial, period, grace, yearly],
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

/** Gives a published version add-ons with prices at the provider, past the trigger that keeps it as it is. */
export async function addAddons(admin, planCode, addons) {
  await admin.query("begin");
  try {
    await admin.query("alter table billing_addons disable trigger billing_addons_keep");
    for (const [position, { name, entitlement, amount, monthly, yearly = null }] of addons.entries()) {
      await admin.query(
        `insert into billing_addons (plan_version_id, position, name, entitlement, amount, monthly_minor, yearly_minor, monthly_price_id, yearly_price_id)
          select id, $2, $3, $4, $5, $6, $7, 'price_addon_month_' || $2::int, case when $7::int is not null then 'price_addon_year_' || $2::int end from billing_plan_versions where plan_code = $1 and state = 'PUBLISHED'`,
        [planCode, position, name, entitlement, amount, monthly, yearly],
      );
    }
    await admin.query("alter table billing_addons enable trigger billing_addons_keep");
    await admin.query("commit");
  } catch (error) {
    await admin.query("rollback");
    throw error;
  }
}

/** A coupon for these plans, valid from yesterday. */
export async function writeCoupon(admin, { code, name = code, percent = null, amount = null, currency = null, duration = "ONCE", months = null, days = 30, maxUses = null, enabled = true, plans }) {
  const { rows } = await admin.query(
    `insert into billing_coupons (code, name, kind, percent, amount_minor, currency, duration, months, valid_from, valid_until, max_uses, enabled)
      values ($1, $2, $3, $4, $5, $6, $7, $8, (now() at time zone 'UTC')::date - 1, (now() at time zone 'UTC')::date + $9::int, $10, $11) returning id`,
    [code, name, percent === null ? "AMOUNT" : "PERCENT", percent, amount, currency, duration, months, days, maxUses, enabled],
  );
  for (const plan of plans) await admin.query("insert into billing_coupon_plans (coupon_id, plan_code) values ($1, $2)", [rows[0].id, plan]);
  return rows[0].id;
}
