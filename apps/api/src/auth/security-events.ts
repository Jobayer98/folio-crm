import { type securityEventKinds, userSecurityEvents } from "@folio/database/schema/auth";
import type { Request } from "express";
import { clientAddress, type Transaction } from "../platform/public.js";

export type SecurityEventKind = (typeof securityEventKinds)[number];

/** Where a request came from, as sessions and security events keep it. */
export interface RequestSource {
  ip: string | null;
  device: string | null;
}
export const sourceOf = (req: Request): RequestSource => ({ ip: clientAddress(req), device: req.get("user-agent")?.slice(0, 300) || null });

/** Adds an event in the transaction of what it is about. Without a source, an operator did it. */
export async function recordEvent(tx: Transaction, userId: string, kind: SecurityEventKind, source?: RequestSource): Promise<void> {
  await tx.insert(userSecurityEvents).values({ userId, kind, ip: source?.ip ?? null, device: source?.device ?? null });
}
