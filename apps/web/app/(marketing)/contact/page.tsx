import type { Metadata } from "next";
import { PageIntro, NextLink } from "../../../features/marketing/page-parts";
import styles from "../../../features/marketing/pages.module.css";
import { Enquiry } from "../../../features/marketing/enquiry";

export const metadata: Metadata = {
  title: { absolute: "Contact | Folio CRM" },
  description: "Prepare a sales, pricing or support enquiry for Folio CRM and find account help.",
};

export default function ContactPage() {
  return (
    <>
      <PageIntro scene="contact" label="Contact" title="What’s on your mind?">
        Ask about pricing, prepare a sales enquiry or get help with an account.
      </PageIntro>
      <section className={`${styles.content} ${styles.primaryFirst}`}>
        <Enquiry />
        <div>
          <h2>Need help now?</h2>
          <p>For a workspace invitation, permissions or a change to your plan, your workspace owner is the best person to ask.</p>
          <NextLink href="/help">Browse help guides</NextLink>
          <br />
          <NextLink href="/forgot-password">Reset your password</NextLink>
        </div>
      </section>
    </>
  );
}
