import { Injectable } from "@nestjs/common";
import { unavailable, webOrigin } from "./http.js";

@Injectable()
export class LocalMail {
  async sendVerification(email: string, token: string) {
    if (process.env.NODE_ENV === "production") throw unavailable();
    const port = Number(process.env.MAILPIT_PORT ?? 58025);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw unavailable();
    const link = `${webOrigin()}/verify#token=${token}`;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/send`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          From: { Email: "accounts@folio.test", Name: "Folio CRM" },
          To: [{ Email: email }],
          Subject: "Verify your Folio CRM email",
          Text: `Confirm your Folio CRM registration within 24 hours:\n\n${link}\n\nIf you did not register, ignore this email.`,
        }),
      });
      await response.body?.cancel();
      if (!response.ok) throw unavailable();
    } catch {
      throw unavailable();
    }
  }
}
