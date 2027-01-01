import type { EventTriggerKind, RuleEntity, RuleTrigger } from "@folio/contracts/automation";
import { leadCapturedEvent } from "../acquisition/public.js";
import { meetingBookedEvent } from "../calendar/public.js";
import { linkedRecord, messageReceivedEvent } from "../communication/public.js";
import { companyCreatedEvent, contactCreatedEvent } from "../customers/public.js";
import { taskCompletedEvent } from "../engagement/public.js";
import { leadAssignedEvent, leadConvertedEvent, leadCreatedEvent, leadStatusChangedEvent } from "../leads/public.js";
import type { Transaction } from "../platform/public.js";
import { dealAssignedEvent, dealCreatedEvent, dealLostEvent, dealStageChangedEvent, dealWonEvent } from "../sales/public.js";

type Payload = Record<string, unknown>;
export interface EventTrigger {
  event: { type: string; version: number };
  /** The event's value for each of the trigger's own settings. A rule that sets one starts only on that value. */
  settings?: (payload: Payload) => Record<string, unknown>;
  /** The record of the wanted kind the event is about, or null when it has none. */
  record: (tx: Transaction, workspaceId: string, payload: Payload, entity: RuleEntity) => Promise<string | null> | unknown;
}

const lead = (p: Payload) => p.leadId;
const deal = (p: Payload) => p.dealId;

/** The one event behind each trigger of the catalogue that waits for one (BR-AUT-002). */
export const eventTriggers: Record<EventTriggerKind, EventTrigger> = {
  "lead.created": { event: leadCreatedEvent, record: (_tx, _w, p) => lead(p) },
  "lead.captured": { event: leadCapturedEvent, settings: (p) => ({ sourceId: p.sourceId }), record: (_tx, _w, p) => lead(p) },
  "lead.assigned": { event: leadAssignedEvent, record: (_tx, _w, p) => lead(p) },
  "lead.status-changed": { event: leadStatusChangedEvent, settings: (p) => ({ from: p.from, to: p.to }), record: (_tx, _w, p) => lead(p) },
  "lead.converted": { event: leadConvertedEvent, record: (_tx, _w, p) => lead(p) },
  "contact.created": { event: contactCreatedEvent, record: (_tx, _w, p) => p.contactId },
  "company.created": { event: companyCreatedEvent, record: (_tx, _w, p) => p.companyId },
  "deal.created": { event: dealCreatedEvent, record: (_tx, _w, p) => deal(p) },
  "deal.assigned": { event: dealAssignedEvent, record: (_tx, _w, p) => deal(p) },
  "deal.stage-changed": {
    event: dealStageChangedEvent,
    settings: (p) => ({ pipelineId: p.pipelineId, fromStageId: p.fromStageId, toStageId: p.toStageId }),
    record: (_tx, _w, p) => deal(p),
  },
  "deal.won": { event: dealWonEvent, record: (_tx, _w, p) => deal(p) },
  "deal.lost": { event: dealLostEvent, record: (_tx, _w, p) => deal(p) },
  "task.completed": { event: taskCompletedEvent, record: (_tx, _w, p, entity) => (p.targetType === entity.toLowerCase() ? p.targetId : null) },
  "conversation.message-received": {
    event: messageReceivedEvent,
    settings: (p) => ({ inboxId: p.inboxId }),
    record: (tx, workspaceId, p, entity) =>
      p.matched === true && typeof p.conversationId === "string" && (entity === "LEAD" || entity === "CONTACT") ? linkedRecord(tx, workspaceId, p.conversationId, entity) : null,
  },
  "meeting.booked": { event: meetingBookedEvent, record: (_tx, _w, p, entity) => (p.targetType === entity.toLowerCase() ? p.targetId : null) },
};

/** Whether the event has every value the rule's trigger asks for. */
export function triggerMatches(trigger: RuleTrigger, settings: Record<string, unknown>): boolean {
  return Object.entries(trigger).every(([key, wanted]) => key === "kind" || key === "record" || settings[key] === wanted);
}
