"use client";

import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import home from "./home.module.css";
import { NextLink } from "./page-parts";
import styles from "./pages.module.css";

const guides = [
  ["Create an account and verify your email", "Choose Get started and register with your work email. Open the verification email and follow its link. If it hasn’t arrived, check your spam folder and use the resend option on the verification screen."],
  ["Reset a forgotten password", "Open Reset your password and enter your account email. Follow the link in the email to choose a new password, then sign in again."],
  ["Join an existing workspace", "Open the invitation from your team. Sign in or register using the invited address, then accept the invitation. Ask the sender for a new invitation if yours has expired."],
  ["Invite a teammate", "As an owner or admin, open Settings and choose Members. Invite your teammate by email and select the role they need. If you’ve reached the seat limit, ask the owner to review Billing."],
  ["Add and convert a lead", "Open Leads and add the prospect’s details. Log your first conversation. When the opportunity qualifies, open the lead and choose Convert. Check the contact and deal details before confirming."],
  ["Set up a pipeline", "With permission to manage pipelines, go to Settings and open Pipelines. Choose a pipeline and arrange the stages in the order your team sells. Open Deals to move a deal to its next stage."],
  ["Schedule a follow-up task", "Open the customer record or deal. Add a task, describe the next step and choose an assignee and due time. The assignee can check My Tasks for overdue, current and upcoming work."],
  ["Check your plan and invoices", "Workspace owners and admins can open Settings and choose Billing to review the current plan, seat usage and invoices. Only the owner can make subscription changes."],
];

export function GuideSearch() {
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = guides.filter((guide) => terms.every((term) => guide.join(" ").toLowerCase().includes(term)));

  return (
    <section className={`${styles.content} ${styles.primaryFirst}`}>
      <div>
        <label htmlFor="guide-search">Search guides</label>
        <Input id="guide-search" type="search" placeholder="Try “pipeline” or “password”" value={query} onChange={(event) => setQuery(event.target.value)} />
        <p className={styles.hint} role="status">
          {matches.length === 0 ? "No matching guides. Try a different word." : `${matches.length} ${matches.length === 1 ? "guide" : "guides"}`}
        </p>
        {matches.length === 0 && <Button onClick={() => setQuery("")}>Clear search</Button>}
        <div className={`${styles.guides} ${home.steps}`}>
          {matches.map(([title, text]) => (
            <details key={title}><summary>{title}</summary><p>{text}</p></details>
          ))}
        </div>
      </div>
      <div>
        <h2>Quick links</h2>
        <NextLink href="/register">Create an account</NextLink>
        <br />
        <NextLink href="/forgot-password">Reset your password</NextLink>
        <br />
        <NextLink href="/pricing">Understand billing</NextLink>
      </div>
    </section>
  );
}
