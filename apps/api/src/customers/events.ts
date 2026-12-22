import { outbox, type EventActor, type Transaction } from "../platform/public.js";

/** EVT-customers.contact-created.v1: one new contact, also by conversion. An import's contacts emit none. */
export const contactCreatedEvent = { type: "customers.contact-created", version: 1 } as const;
export interface ContactCreatedPayloadV1 {
  contactId: string;
  ownerMembershipId: string | null;
}
/** EVT-customers.company-created.v1: as `contact-created`, for a company. */
export const companyCreatedEvent = { type: "customers.company-created", version: 1 } as const;
export interface CompanyCreatedPayloadV1 {
  companyId: string;
  ownerMembershipId: string | null;
}

export async function contactCreated(tx: Transaction, payload: ContactCreatedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...contactCreatedEvent, payload: { ...payload }, ...actor });
}
export async function companyCreated(tx: Transaction, payload: CompanyCreatedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...companyCreatedEvent, payload: { ...payload }, ...actor });
}
