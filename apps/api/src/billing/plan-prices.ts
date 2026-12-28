import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readBillingSettings } from "@folio/config/env";
import { billingPlanVersions as versions, billingPlans as plans } from "@folio/database/schema/billing";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { Database, Jobs, OperatorDatabase, apiError, failureCode, log } from "../platform/public.js";
import { type PlanRow, type PlanVersion, type VersionPrices, storePrices, versionAddons } from "./plan-changes.js";
import { BillingProvider, BillingProviderRefused, BillingProviderUnavailable, type PriceRequest } from "./provider.js";

const unreachable = () => apiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "The payment provider did not create the prices. Nothing was published. Try again in a minute.");

type Priced = Pick<PlanVersion, "id" | "name" | "monthlyMinor" | "yearlyMinor" | "addons">;

/** The provider's prices of published versions (BR-OPS-022). It asks the provider, so it runs outside a unit of work. */
@Injectable()
export class PlanPrices implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(BillingProvider) private readonly provider: BillingProvider,
  ) {}

  onModuleInit() {
    if (!readBillingSettings(process.env).enabled || !this.provider.ready || !this.console.configured) return;
    this.jobs.every({ name: "billing.missing-prices", everySeconds: 900, run: () => this.createMissing() });
  }

  /** Whether this server can sell at all, and for real money or not. */
  get payments(): "LIVE" | "TEST" | "OFF" {
    return this.provider.ready ? (this.provider.live ? "LIVE" : "TEST") : "OFF";
  }

  /** Prices for a draft that is about to be published, or 503. Null without the provider's keys: they follow once it has them. */
  async create(plan: Pick<PlanRow, "code" | "currency">, version: Priced): Promise<VersionPrices | null> {
    if (!this.provider.ready) return null;
    try {
      return await this.ask(plan, version);
    } catch (error) {
      if (error instanceof BillingProviderRefused) log.error("The payment provider refused a price.", { errorCode: error.code });
      if (error instanceof BillingProviderRefused || error instanceof BillingProviderUnavailable) throw unreachable();
      throw error;
    }
  }

  /** Versions that were published before the server had the provider's keys, or while it had those of the test mode. */
  async createMissing(): Promise<void> {
    const { live } = this.provider;
    const missing = await this.database.run({}, async (tx) => {
      const found = await tx
        .select({ id: versions.id, code: plans.code, currency: plans.currency, name: versions.name, monthlyMinor: versions.monthlyMinor, yearlyMinor: versions.yearlyMinor })
        .from(versions)
        .innerJoin(plans, eq(plans.code, versions.planCode))
        .where(and(eq(plans.active, true), eq(versions.state, "PUBLISHED"), isNotNull(versions.publishedBy), sql`${versions.pricesLive} is distinct from ${live}`));
      const addons = await versionAddons(tx, found.map(({ id }) => id));
      return found.map((version) => ({ ...version, addons: addons.get(version.id) ?? [] }));
    });
    for (const version of missing) {
      try {
        const prices = await this.ask(version, version);
        await this.console.run((tx) => storePrices(tx, version.id, prices));
      } catch (error) {
        log.error("The payment provider has no price for a plan yet.", { errorCode: error instanceof BillingProviderRefused ? error.code : failureCode(error) });
        if (error instanceof BillingProviderUnavailable) return;
      }
    }
  }

  private async ask({ code, currency }: Pick<PlanRow, "code" | "currency">, { id, name, monthlyMinor, yearlyMinor, addons }: Priced): Promise<VersionPrices> {
    const pair = async (of: Pick<PriceRequest, "itemId" | "productId" | "productName">, monthly: number | null, yearly: number | null) => {
      const price = (interval: "MONTH" | "YEAR", amountMinor: number | null) => (amountMinor === null ? null : this.provider.price({ ...of, interval, amountMinor, currency }));
      // One after the other: both need the product.
      const monthlyPriceId = await price("MONTH", monthly);
      return { monthlyPriceId, yearlyPriceId: await price("YEAR", yearly) };
    };
    // One product for all versions of a plan, so that a new name shows everywhere.
    const prices = await pair({ itemId: id, productId: `folio_plan_${code}`, productName: name }, monthlyMinor, yearlyMinor);
    const priced: VersionPrices["addons"] = [];
    for (const addon of addons) {
      // Only what can be bought together with the plan.
      const [monthly, yearly] = [monthlyMinor === null ? null : addon.monthlyMinor, yearlyMinor === null ? null : addon.yearlyMinor];
      priced.push({ id: addon.id, ...(await pair({ itemId: addon.id, productId: `folio_addon_${addon.id}`, productName: addon.name }, monthly, yearly)) });
    }
    return { ...prices, pricesLive: this.provider.live, addons: priced };
  }
}
