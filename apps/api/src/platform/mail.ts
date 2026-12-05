import { Injectable } from "@nestjs/common";

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text only until the provider adapter (M07); no markup, so no escaping is needed. */
  text: string;
}

/** Thrown when a message could not be handed to the mail catcher. Carries no message content. */
export class MailFailed extends Error {}

/**
 * Local email adapter (Platform §8, REQ-PLT-011): sends through Mailpit's HTTP API on the loopback interface, with a
 * timeout and no redirects. Refuses to run in production; the provider adapter arrives in M07 (D11). Callers send
 * only after their transaction commits (BR-PLT-002), never inside one.
 */
@Injectable()
export class MailSender {
  async send(message: MailMessage): Promise<void> {
    if (process.env.NODE_ENV === "production") throw new MailFailed("The local mail adapter is disabled in production.");
    const port = Number(process.env.MAILPIT_PORT ?? 58025);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new MailFailed("Invalid MAILPIT_PORT.");
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/api/v1/send`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          From: { Email: "accounts@folio.test", Name: "Folio CRM" },
          To: [{ Email: message.to }],
          Subject: message.subject,
          Text: message.text,
        }),
      });
      await response.body?.cancel();
    } catch {
      throw new MailFailed("The mail catcher is unreachable.");
    }
    if (!response.ok) throw new MailFailed("The mail catcher refused the message.");
  }
}
