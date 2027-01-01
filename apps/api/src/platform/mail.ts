import { Inject, Injectable, Optional } from "@nestjs/common";
import { readMailEnv, type MailSettings } from "@folio/config/env";
import type { SettingsValues } from "@folio/contracts/platform-settings";
import { createTransport } from "nodemailer";
import { branded } from "./mail-content.js";
import { mailFailures } from "./metrics.js";
import { PlatformSettings } from "./platform-settings.js";

export interface MailMessage {
  to: string;
  subject: string;
  /** Both parts come from `mailBody`, which escapes every variable in the HTML. */
  text: string;
  html: string;
  /** Which kind of email this is, as a metric label; the handler that sends it. */
  purpose?: string;
  /** Small text files the server made itself, such as a calendar file. */
  attachments?: ReadonlyArray<{ filename: string; contentType: string; content: string }>;
  /** The same for every attempt at one message, so a provider that recognises repeats can drop them. */
  idempotencyKey?: string;
}

/** Who an email is from and where answers go; what is null follows the server's own setting. */
export type MailSettingsChosen = SettingsValues["email"];

/** A message could not be handed over. Carries a short code, never the address or content. */
export class MailFailed extends Error {
  constructor(
    message: string,
    readonly code = "MAIL_FAILED",
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 10_000;

/**
 * Hands messages to the configured transport: a provider over SMTP, or, outside production only, the local mail catcher.
 * Callers send outside any transaction (BR-PLT-002) and retry on `MailFailed`.
 */
@Injectable()
export class MailSender {
  /** Without the platform's settings the server's own count. */
  constructor(@Optional() @Inject(PlatformSettings) private readonly platform?: PlatformSettings) {}

  /** `trial` stands in for the sender in use, to find out whether the transport takes it. */
  async send(message: MailMessage, trial?: MailSettingsChosen): Promise<{ providerMessageId: string | null }> {
    const chosen = trial ?? (await this.platform?.read("email"));
    const branding = await this.platform?.read("branding");
    const settings = sentAs(readMailEnv(process.env), chosen);
    const replyTo = chosen?.replyTo ?? null;
    const dressed = branding ? branded(message, branding) : message;
    try {
      return await (settings.transport === "smtp" ? sendSmtp(settings, dressed, replyTo) : sendMailpit(settings, dressed, replyTo));
    } catch (error) {
      mailFailures.inc({ purpose: message.purpose ?? "other" });
      throw error;
    }
  }

  /** Reaches the transport and signs in to it without sending anything. Throws when it does not answer or refuses. */
  async verify(): Promise<void> {
    const settings = readMailEnv(process.env);
    if (settings.transport === "smtp") {
      const transport = smtp(settings);
      try {
        await transport.verify();
      } finally {
        transport.close();
      }
      return;
    }
    const response = await fetch(`http://127.0.0.1:${settings.port}/readyz`, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    await response.body?.cancel();
    if (!response.ok) throw new MailFailed("The mail catcher is not ready.");
  }
}

/** The server's transport and login with the chosen sender. */
export const sentAs = (settings: MailSettings, chosen: Pick<MailSettingsChosen, "senderName" | "senderAddress"> | undefined): MailSettings => ({
  ...settings,
  fromName: chosen?.senderName ?? settings.fromName,
  fromAddress: chosen?.senderAddress ?? settings.fromAddress,
});

function smtp(settings: Extract<MailSettings, { transport: "smtp" }>) {
  return createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.tls === "implicit",
    requireTLS: settings.tls === "starttls",
    ignoreTLS: settings.tls === "none",
    ...(settings.user ? { auth: { user: settings.user, pass: settings.password } } : {}),
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

async function sendSmtp(settings: Extract<MailSettings, { transport: "smtp" }>, message: MailMessage, replyTo: string | null) {
  const transport = smtp(settings);
  let timer: NodeJS.Timeout | undefined;
  try {
    const sending = transport.sendMail({
      from: { name: settings.fromName, address: settings.fromAddress },
      // An object, so the address is used as it is and never parsed as a list.
      to: { name: "", address: message.to },
      ...(replyTo ? { replyTo: { name: "", address: replyTo } } : {}),
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(message.attachments ? { attachments: message.attachments.map((file) => ({ ...file })) } : {}),
      ...(message.idempotencyKey ? { messageId: `<${message.idempotencyKey}@${settings.fromAddress.split("@")[1]}>` } : {}),
    });
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new MailFailed("The mail provider did not answer in time.", "MAIL_TIMEOUT")), TIMEOUT_MS);
    });
    const result = await Promise.race([sending, tooLong]);
    return { providerMessageId: result.messageId ?? null };
  } catch (error) {
    if (error instanceof MailFailed) throw error;
    // The library's codes (EAUTH, ECONNECTION, EENVELOPE) say what failed; its messages can repeat the address.
    const code = (error as { code?: unknown } | null)?.code;
    throw new MailFailed("The mail provider refused the message.", typeof code === "string" && /^[A-Z_]{1,40}$/.test(code) ? `MAIL_${code}` : undefined);
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}

async function sendMailpit(settings: Extract<MailSettings, { transport: "mailpit" }>, message: MailMessage, replyTo: string | null) {
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${settings.port}/api/v1/send`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        From: { Email: settings.fromAddress, Name: settings.fromName },
        To: [{ Email: message.to }],
        ...(replyTo ? { ReplyTo: [{ Email: replyTo }] } : {}),
        Subject: message.subject,
        Text: message.text,
        HTML: message.html,
        ...(message.attachments
          ? { Attachments: message.attachments.map(({ filename, contentType, content }) => ({ Filename: filename, ContentType: contentType, Content: Buffer.from(content).toString("base64") })) }
          : {}),
      }),
    });
    await response.body?.cancel();
  } catch {
    throw new MailFailed("The mail catcher is unreachable.");
  }
  if (!response.ok) throw new MailFailed("The mail catcher refused the message.");
  return { providerMessageId: null };
}
