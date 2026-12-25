import type { Request, Response } from "express";
import { readOperatorConsole } from "@folio/config/env";
import { BrowserProof, apiError, clientAddress, secretCookie, unavailable } from "../platform/public.js";

/** The console's web address. Emails link to it and commands must come from it. */
export function adminOrigin(): string {
  const console = readOperatorConsole(process.env);
  if (!console) throw unavailable();
  return console.origin;
}

export const proof = new BrowserProof(adminOrigin, "folio_operator_csrf");

const secure = () => adminOrigin().startsWith("https:");
const cookieName = () => `${secure() ? "__Host-" : ""}folio_operator`;
/** Strict: no other site, the CRM included, can make a browser send it. */
const cookieOptions = () => ({ path: "/", sameSite: "strict" as const, httpOnly: true, secure: secure() });

export const sessionToken = (req: Request) => secretCookie(req, cookieName());
export const setSessionCookie = (res: Response, token: string, expires: Date) => res.cookie(cookieName(), token, { ...cookieOptions(), expires });
export const clearSessionCookie = (res: Response) => res.clearCookie(cookieName(), cookieOptions());

/** Where a request came from, as the log and the session list keep it. */
export interface Source {
  ip: string | null;
  device: string | null;
}
export const sourceOf = (req: Request): Source => ({ ip: clientAddress(req), device: req.get("user-agent")?.slice(0, 300) || null });

/** The console's pages refresh themselves, and say so when nobody has touched them for a while. */
export const isUnattended = (req: Request) => req.method === "GET" && req.get("x-folio-unattended") === "1";

export const denied = () => apiError(401, "UNAUTHORIZED", "The email or password is not correct.");
export const signInAgain = () => apiError(401, "UNAUTHORIZED", "Sign in to continue.");
