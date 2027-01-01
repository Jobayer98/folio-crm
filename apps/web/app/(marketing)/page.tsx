import { ArrowDown } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "../../components/ui/button";
import { Folders, Network, PaperFlight } from "../../features/marketing/artwork";
import { hasDemo } from "../../lib/demo";
import styles from "../../features/marketing/home.module.css";

const description = "Folio CRM helps small sales teams track leads, deals and follow-ups in one shared workspace.";

export const metadata: Metadata = {
  title: { absolute: "Folio CRM | Sales, beautifully organized." },
  description,
  openGraph: { title: "Folio CRM", description, type: "website" },
};

const steps = [
  [
    "Capture a lead",
    "A customer asks for a quote. Save their details, record the conversation and assign someone to follow up.",
  ],
  [
    "Open a deal",
    "When the customer is ready, turn the lead into a contact and a deal. Set the value and choose a stage in your pipeline.",
  ],
  [
    "Plan the follow‑up",
    "Set a reminder to call after sending the proposal. The task appears in the assignee’s day alongside their other follow‑ups.",
  ],
  [
    "Record the win",
    "Once the customer signs, mark the deal as won. Check your dashboard to see how the sale affects your team’s results.",
  ],
];

const questions = [
  ["Who is Folio for?", "Folio is for small teams that share sales work, including agencies, retailers and B2B businesses."],
  [
    "Can I use my own sales stages?",
    "Yes. Name and order your pipeline stages to match how you sell. An agency might use Discovery, Proposal and Negotiation.",
  ],
  [
    "What happens to my notes when I convert a lead?",
    "You can still see the lead’s activity history on the resulting contact and deal, subject to your access to those records.",
  ],
  [
    "Can I see which follow‑ups are overdue?",
    "Yes. My Tasks groups your work into Overdue, Today and Upcoming using your workspace’s time zone.",
  ],
  ["Can I invite my team?", "Yes. Workspace owners and admins can invite people by email and assign roles to manage access."],
];

export default function Home() {
  return (
    <>
      <section className={styles.hero} aria-label="Folio CRM">
        <div className={styles.copy}>
          <h1>Sales, beautifully organized.</h1>
          <p>Keep leads, deals and follow‑ups in one&nbsp;place so your team knows what to do next.</p>
          <div className={styles.heroActions}>
            <Button asChild variant="primary" className={styles.cta}>
              <Link href="/register" prefetch={false}>
                Get started
              </Link>
            </Button>
            {hasDemo() && (
              <Button asChild className={styles.cta}>
                <Link href="/login#demo" prefetch={false}>
                  Try the demo
                </Link>
              </Button>
            )}
            <a href="#workflow">How it works <ArrowDown aria-hidden="true" size={18} /></a>
          </div>
        </div>
        <PaperFlight />
      </section>

      <section id="workflow" className={styles.walkthrough} aria-labelledby="steps">
        <h2 id="steps">From first enquiry to signed deal.</h2>
        <div className={styles.steps}>
          {steps.map(([label, copy], index) => (
            <details key={label} name="sales-stage" open={index === 0}>
              <summary>{label}</summary>
              <p>{copy}</p>
            </details>
          ))}
        </div>
        <Folders />
      </section>

      <section id="team" className={styles.team} aria-labelledby="handovers">
        <div className={styles.split}>
          <div>
            <h2 id="handovers">Pick up where a teammate left off.</h2>
            <p>
              Before you call a customer, review the last conversation and see what’s due next. Keep notes, calls and tasks
              with the deal.
            </p>
            <p>Choose who can see and update records with workspace roles.</p>
          </div>
          <Network />
        </div>
      </section>

      <section id="faq" className={styles.questions} aria-labelledby="questions">
        <h2 id="questions">Common questions</h2>
        <div>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
      <section className={styles.close} aria-labelledby="start">
        <svg viewBox="615 42 270 205" width="90" height="68" aria-hidden="true">
          <use href="#plane" />
        </svg>
        <h2 id="start">Give your next lead a home.</h2>
        <Button asChild variant="primary" className={styles.cta}>
          <Link href="/register" prefetch={false}>
            Create account
          </Link>
        </Button>
      </section>
    </>
  );
}
