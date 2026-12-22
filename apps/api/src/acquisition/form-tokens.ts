import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { SecretVault } from "../platform/public.js";

/** BR-ACQ-017: a person needs at least this long, and a page left open longer is asked for again. */
export const TOKEN_MIN_AGE_MS = 3_000;
export const TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const shape = /^(\d{13})\.([1-9]\d{0,9})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

/** What a genuine token says: the version its page showed, and an ID that makes one submission of it. */
export interface FormToken {
  version: number;
  id: string;
  /** Milliseconds since the page was rendered. */
  age: number;
}

/** The signed time token of a rendered form (BR-ACQ-017), bound to the form. It holds no personal data. */
@Injectable()
export class FormTokens {
  constructor(@Inject(SecretVault) private readonly vault: SecretVault) {}

  issue(sourceId: string, version: number, now = Date.now()): string {
    const [key] = this.keys();
    const body = `${now}.${version}.${randomBytes(16).toString("base64url")}`;
    return `${body}.${mac(key as Buffer, sourceId, body).toString("base64url")}`;
  }

  /** The token's facts when it was signed here for this form; undefined when forged. The caller judges its age. */
  read(sourceId: string, token: string, now = Date.now()): FormToken | undefined {
    const match = shape.exec(token);
    if (!match?.[1] || !match[2] || !match[3] || !match[4]) return undefined;
    const given = Buffer.from(match[4], "base64url");
    const body = `${match[1]}.${match[2]}.${match[3]}`;
    const genuine = this.keys().some((key) => {
      const expected = mac(key, sourceId, body);
      return expected.length === given.length && timingSafeEqual(expected, given);
    });
    return genuine ? { version: Number(match[2]), id: match[3], age: now - Number(match[1]) } : undefined;
  }

  private keys() {
    return this.vault.signingKeys("acquisition.form-token");
  }
}

const mac = (key: Buffer, sourceId: string, body: string) => createHmac("sha256", key).update(`${sourceId}|${body}`).digest();
