import type { Metadata } from "next";
import { PageIntro, NextLink, NextStep } from "../../../features/marketing/page-parts";
import styles from "../../../features/marketing/pages.module.css";
import { CalendarCheck, ChartNoAxesCombined, Columns3, ContactRound, MessagesSquare, Users } from "lucide-react";

export const metadata: Metadata = {
  title: { absolute: "Features | Folio CRM" },
  description: "Explore contact records, deal pipelines, follow-ups, team access and sales reporting in Folio.",
};

export default function FeaturesPage() {
  return (
    <>
      <PageIntro scene="features" label="Features" title="See where every deal stands.">
        Find the last conversation, the next task and the person responsible before you pick up the phone.
      </PageIntro>
      <section className={styles.content}>
        <div>
          <h2>Inside your workspace</h2>
          <p>Start with a name and a question. Add the details as the relationship grows.</p>
          <NextLink href="/solutions">Explore team workflows</NextLink>
        </div>
        <div>
          {[
            { icon: ContactRound, name: "Leads and contacts", text: "Record a new enquiry, assign an owner and log the first call. Convert a qualified lead into a contact and deal with its activity history." },
            { icon: Columns3, name: "Deal pipelines", text: "Define stages for your sales process. Move deals across the board and see how much is waiting on a quote or a decision." },
            { icon: CalendarCheck, name: "Tasks and reminders", text: "Give each follow-up a due time and an assignee. My Tasks separates overdue work from today’s calls and future commitments." },
            { icon: MessagesSquare, name: "Customer history", text: "Keep meeting notes, calls and emails with the customer. A teammate can check what you promised before replying." },
            { icon: ChartNoAxesCombined, name: "Reports and forecasts", text: "Compare won value with your open pipeline. Filter by period and check the funnel to see where deals stop moving." },
            { icon: Users, name: "Team access", text: "Organize members into teams and choose roles that control which records they can view and update." },
          ].map(({ icon: Icon, name, text }) => (
            <article className={styles.row} key={name} data-reveal="">
              <Icon size={26} strokeWidth={1.6} aria-hidden="true" />
              <div><h3>{name}</h3><p>{text}</p></div>
            </article>
          ))}
        </div>
      </section>
      <NextStep title="Start with your first lead." action="Create account" href="/register" />
    </>
  );
}
