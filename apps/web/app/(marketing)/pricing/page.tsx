import type { Metadata } from "next";
import { PageIntro, NextLink, NextStep } from "../../../features/marketing/page-parts";
import { PlanComparison } from "../../../features/marketing/plan-comparison";
import styles from "../../../features/marketing/pages.module.css";
import home from "../../../features/marketing/home.module.css";

export const metadata: Metadata = {
  title: { absolute: "Pricing | Folio CRM" },
  description: "Understand per-seat billing, monthly and annual options, plan limits and where to review your subscription.",
};

export default function PricingPage() {
  return (
    <>
      <PageIntro scene="pricing" label="Pricing" title="Plan around your team.">
        Each active member uses one seat. Compare example monthly costs and see how many automation rules and API keys each plan includes.
      </PageIntro>
      <PlanComparison>
        <NextLink href="/contact">Ask about pricing</NextLink>
      </PlanComparison>
      <section className={styles.content} id="billing">
        <div>
          <h2>Monthly or yearly?</h2>
          <p>Monthly billing covers one month at a time. Yearly billing covers a year in one payment. Available options depend on the plan.</p>
        </div>
        <div className={home.steps}>
          {[
            ["How many seats do I need?", "Count the active members in your workspace. Each one uses a seat. Removing a member frees their seat for someone else."],
            ["What else should I compare?", "Check the included storage, campaign email volume and automation limits against your team’s usage. Some plans offer add-ons for extra capacity."],
            ["Where can I see my plan?", "If you’re a workspace owner or admin, sign in and open Settings, then Billing. Check your current plan, seat usage and invoices there."],
            ["Who can change billing?", "Only the workspace owner can manage the subscription. If you need another seat, ask the owner to check your plan."],
          ].map(([question, answer], index) => (
            <details key={question} open={index === 0}><summary>{question}</summary><p>{answer}</p></details>
          ))}
        </div>
      </section>
      <NextStep title="Already have a workspace?" action="Sign in to Folio" href="/login" />
    </>
  );
}
