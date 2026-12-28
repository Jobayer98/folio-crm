"use client";

import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import styles from "./pages.module.css";

const teams = [
  { name: "Sales and pricing", email: "sales@folio.com" },
  { name: "Support and general enquiries", email: "info@folio.com" },
] as const;

export function Enquiry() {
  const [recipient, select] = useState<(typeof teams)[number]>(teams[0]);
  const field = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");
  const [copying, setCopying] = useState(false);
  const draft = message.trim();

  async function copy() {
    setCopying(true);
    try {
      await navigator.clipboard.writeText(draft);
      setResult("Copied. Paste your message into an email to share it.");
    } catch {
      field.current?.select();
      setResult("Copy the selected text using your device’s Copy command.");
    } finally {
      setCopying(false);
    }
  }

  return (
    <div>
      <h2 id="recipient">Email Folio</h2>
      <fieldset className={styles.choices} aria-labelledby="recipient">
        {teams.map((team) => (
          <Button key={team.email} variant="ghost" aria-pressed={recipient === team} onClick={() => select(team)}>
            <span>{team.name}<small>{team.email}</small></span>
          </Button>
        ))}
      </fieldset>
      <label className={styles.message} htmlFor="enquiry">Your message</label>
      <Textarea ref={field} id="enquiry" aria-describedby="draft-note" rows={5}
        value={message} placeholder="What would you like to know?" readOnly={copying}
        onChange={(event) => { setMessage(event.target.value); setResult(""); }}
      />
      <div className={styles.contactActions}>
        <Button asChild variant="primary">
          <a href={`mailto:${recipient.email}?subject=${encodeURIComponent(recipient.name)}&body=${encodeURIComponent(draft)}`}>Open email app</a>
        </Button>
        <Button onClick={copy} disabled={!draft} pending={copying}>Copy message</Button>
      </div>
      <p className={styles.hint} id="draft-note">Review and send your draft to {recipient.email} in your email app. Leave out passwords, sign-in links and customer information.</p>
      <p role="status" className={styles.hint}>{result}</p>
    </div>
  );
}
