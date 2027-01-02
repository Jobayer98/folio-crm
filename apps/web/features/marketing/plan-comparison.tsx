"use client";

import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import styles from "./plan-comparison.module.css";

// Public examples only. Prices illustrate the owner's scenario, independent of Stripe and workspace plans.
const plans = [
  { name: "Starter", price: 0, seats: 3, rules: 5, history: 30, keys: 2 },
  { name: "Growth", price: 15, seats: 10, rules: 25, history: 90, keys: 10 },
  { name: "Business", price: 29, seats: 50, rules: 100, history: 365, keys: 20 },
] as const;
const sizes = Array.from({ length: Math.max(...plans.map((plan) => plan.seats)) }, (_, i) => i + 1);
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const seatsLabel = (size: number) => size === 1 ? "1 seat" : `${size} seats`;

export function PlanComparison({ children }: { children: ReactNode }) {
  const [size, setSize] = useState(5);
  const suggested = plans.find((plan) => plan.seats >= size);

  return (
    <section id="pricing" aria-labelledby="pricing-title" className={styles.section}>
      <div className={styles.intro}>
        <div>
          <span className={styles.label}>Sample pricing</span>
          <h2 id="pricing-title">Plans for your team</h2>
          <p>Choose your team size to see the lowest monthly cost in USD. These sample plans are for comparison only.</p>
        </div>
        <div className={styles.picker}>
          <label htmlFor="team-size">Team size</label>
          <Select value={String(size)} onValueChange={(value) => setSize(Number(value))}>
            <SelectTrigger id="team-size"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sizes.map((count) => (
                <SelectItem key={count} value={String(count)} className="min-h-11">{seatsLabel(count)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <p role="status" className={styles.recommendation}>
        {suggested && `For ${seatsLabel(size)}, ${suggested.name} costs ${dollars.format(suggested.price * size)} per month.`}
      </p>
      <div className={styles.grid}>
        {plans.map((plan) => (
          <article key={plan.name} aria-labelledby={plan.name} data-suggested={suggested === plan}>
            <header>
              <h3 id={plan.name}>{plan.name}</h3>
              {suggested === plan && <span>Suggested</span>}
            </header>
            <p className={styles.rate}><strong>{dollars.format(plan.price)}</strong> per seat / month</p>
            <ul>
              {[
                `Up to ${plan.seats} seats`,
                `${plan.rules} automation rules`,
                `${plan.history} days of run history`,
                `${plan.keys} API keys`,
              ].map((item) => (
                <li key={item}><Check size={17} aria-hidden="true" />{item}</li>
              ))}
            </ul>
            <p className={styles.total}>
              {size > plan.seats ? `Too small for ${seatsLabel(size)}` : (
                <><strong>{dollars.format(size * plan.price)} / month</strong> for {seatsLabel(size)}</>
              )}
            </p>
          </article>
        ))}
      </div>
      <div className={styles.more}>{children}</div>
    </section>
  );
}
