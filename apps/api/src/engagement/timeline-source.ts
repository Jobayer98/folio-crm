import { defineKind, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import type { RecordTarget } from "./targets.js";

/** The record whose timeline is read, and the related records it is composed from, all visible to the reader. */
export interface TimelineTargets {
  root: RecordTarget;
  leadIds: readonly string[];
  contactIds: readonly string[];
}

/** An email on a timeline. `position` is its time in UTC with microseconds, the timeline's sort value. */
export interface TimelineEmail {
  id: string;
  position: string;
  conversationId: string;
  direction: "INBOUND" | "OUTBOUND";
  subject: string;
  preview: string;
  correspondent: { address: string; name: string | null } | null;
  occurredAt: string;
}

/**
 * B2 kind `timeline-source`: what another module adds to record timelines. It runs in the timeline's unit of work and
 * returns only what the reader may see, newest first, then by ID, after `after` when given, at most `limit`.
 */
export interface TimelineSource {
  emails(tx: Transaction, actor: ActorContext, targets: TimelineTargets, after: { value: string; id: string } | undefined, limit: number): Promise<TimelineEmail[]>;
}
export const TimelineSources = defineKind<TimelineSource>("timeline-source", { owner: "engagement" });
