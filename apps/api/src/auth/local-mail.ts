import { Inject, Injectable } from "@nestjs/common";
import { MailSender } from "../platform/public.js";
import { unavailable, webOrigin } from "./http.js";

@Injectable()
export class LocalMail {
  constructor(@Inject(MailSender) private readonly sender: MailSender) {}

  async sendVerification(email: string, token: string) {
    const link = `${webOrigin()}/verify#token=${token}`;
    await this.send(email, "Verify your Folio CRM email",
      `Confirm your Folio CRM registration within 24 hours:\n\n${link}\n\nIf you did not register, ignore this email.`);
  }

  async sendReset(email: string, token: string) {
    const link = `${webOrigin()}/reset-password#token=${token}`;
    await this.send(email, "Reset your Folio CRM password",
      `Choose a new password within 30 minutes:\n\n${link}\n\nIf you did not request this change, ignore this email.`);
  }

  private async send(email: string, subject: string, message: string) {
    try {
      await this.sender.send({ to: email, subject, text: message });
    } catch {
      throw unavailable();
    }
  }
}
