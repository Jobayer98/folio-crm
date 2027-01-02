"use client";

import { ChartNoAxesColumn, Columns3 } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import styles from "./pipeline-preview.module.css";

// Four examples from the fictional Fernhill & Wren workspace, independent of signed-in data.
const deals = [
  { name: "Client portal", stage: "New", amount: 9800, probability: 10, owner: "AM" },
  { name: "Brand refresh and packaging", stage: "Qualified", amount: 6500, probability: 25, owner: "PN" },
  { name: "Appointment booking site", stage: "Proposal", amount: 3900, probability: 50, owner: "TR" },
  { name: "Website redesign", stage: "Negotiation", amount: 8400, probability: 75, owner: "AM" },
];
const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });

export function PipelinePreview() {
  const [forecast, setForecast] = useState(false);
  const rows = deals.map((deal) => ({
    ...deal,
    value: forecast ? deal.amount * deal.probability / 100 : deal.amount,
  }));

  return (
    <section className={styles.preview} aria-label="Example sales workspace">
      <div className={styles.toolbar}>
        <span>Sample workspace</span>
        <fieldset aria-label="Sales view" className={styles.views}>
          <Button variant="ghost" aria-pressed={!forecast} onClick={() => setForecast(false)}>
            <Columns3 aria-hidden="true" /> Pipeline
          </Button>
          <Button variant="ghost" aria-pressed={forecast} onClick={() => setForecast(true)}>
            <ChartNoAxesColumn aria-hidden="true" /> Forecast
          </Button>
        </fieldset>
      </div>
      <div className={styles.summary} aria-live="polite" aria-atomic="true">
        <span>{forecast ? "Weighted forecast" : "Open pipeline"}</span>
        <strong>{money.format(rows.reduce((sum, row) => sum + row.value, 0))}</strong>
        <span>{forecast ? "Weighted by win probability" : `${rows.length} deals`}</span>
      </div>
      <ul aria-label={forecast ? "Forecast by deal" : "Open deals"}>
        {rows.map((deal) => (
          <li key={deal.name}>
            <span className={styles.avatar} aria-hidden="true">{deal.owner}</span>
            <span className={styles.name}>{deal.name}</span>
            {forecast ? (
              <span className={styles.chance}>
                <meter aria-label="Win probability" value={deal.probability} max="100" /> {deal.probability}%
              </span>
            ) : <span className={styles.stage}>{deal.stage}</span>}
            <strong>{money.format(deal.value)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
