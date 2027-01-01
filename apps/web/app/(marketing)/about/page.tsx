import type { Metadata } from "next";
import { PageIntro, Reading, NextLink, NextStep } from "../../../features/marketing/page-parts";

export const metadata: Metadata = {
  title: { absolute: "About | Folio CRM" },
  description: "The idea behind Folio, a shared sales workspace for small teams.",
};

export default function AboutPage() {
  return (
    <>
      <PageIntro scene="about" label="About Folio" title="Every customer has a history.">
        We built Folio for small sales teams who want to keep their promises to customers, even when someone else takes the next call.
      </PageIntro>
      <Reading>
        <h2>Why Folio exists</h2>
        <p>A customer calls back about a quote. The person who sent it is out for the day. The price is in a spreadsheet, the last question is in an inbox and nobody knows when the customer needs an answer.</p>
        <p>Folio brings the conversation and the next task together on the same record. Anyone with access can pick up the call and know what to do.</p>
        <h2>How we think about sales work</h2>
        <p>A useful CRM should answer a few questions quickly. Who are we talking to? What did we agree on? Who will follow up, and when?</p>
        <p>That’s why a lead’s history stays with the deal, tasks have an owner and a due date, and teams can name their own pipeline stages.</p>
        <NextLink href="/contact">Get in touch</NextLink>
      </Reading>
      <NextStep title="See how teams use Folio." action="Explore solutions" href="/solutions" />
    </>
  );
}
