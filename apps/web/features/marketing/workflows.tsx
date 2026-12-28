"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { NextLink } from "./page-parts";
import styles from "./pages.module.css";

const examples = [
  {
    team: "Agencies",
    title: "From a brief to a signed proposal",
    intro: "A client needs a brand refresh before a launch. The account manager and creative lead share the work.",
    steps: [
      ["Discovery", "Save the enquiry as a lead and log the launch date and budget after the first call."],
      ["Proposal", "Convert the lead, add the project value and assign the creative lead a task to review the scope."],
      ["Decision", "Schedule a follow-up after sending the proposal. Mark the deal as won once the client signs."],
    ],
  },
  {
    team: "Retailers",
    title: "From a showroom visit to an order",
    intro: "A customer wants a dining table but needs to check the measurements at home.",
    steps: [
      ["Visit", "Record the preferred finish and size in a note with the customer’s contact details."],
      ["Callback", "Assign a call for tomorrow. The next shift can read the note before picking up the phone."],
      ["Order", "Record the agreed price on the deal and mark it as won when the customer confirms."],
    ],
  },
  {
    team: "B2B sales",
    title: "From a renewal call to a new contract",
    intro: "An existing customer wants to expand a service contract. Operations and finance both need to approve.",
    steps: [
      ["Account review", "Link the contacts to the company and record who will review the new contract."],
      ["Negotiation", "Open a renewal deal, update its value and schedule a task to confirm the revised scope."],
      ["Approval", "Move the deal through sign-off. Once it’s won, review the result in the sales dashboard."],
    ],
  },
] as const;

export function Workflows() {
  const [example, choose] = useState<(typeof examples)[number]>(examples[0]);
  return (
    <section className={styles.content}>
      <div>
        <h2 id="teams">Choose your team</h2>
        <fieldset aria-labelledby="teams" className={styles.choices}>
          {examples.map((option) => (
            <Button key={option.team} variant="ghost" aria-pressed={option === example} onClick={() => choose(option)}>
              {option.team}<ArrowRight aria-hidden="true" />
            </Button>
          ))}
        </fieldset>
      </div>
      <div>
        <div aria-live="polite" aria-atomic="true">
          <article className={styles.example} key={example.team}>
            <h3>{example.title}</h3>
            <p>{example.intro}</p>
            <ol className={styles.process}>
              {example.steps.map(([stage, text]) => (
                <li key={stage}><div><strong>{stage}</strong>{text}</div></li>
              ))}
            </ol>
          </article>
        </div>
        <NextLink href="/help">Set up your workspace</NextLink>
      </div>
    </section>
  );
}
