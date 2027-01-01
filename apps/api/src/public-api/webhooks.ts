import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { Meetings, meetingBookedEvent } from "../calendar/public.js";
import { Contacts, contactCreatedEvent } from "../customers/public.js";
import { WebhookSources, type WebhookSource } from "../integrations/public.js";
import { Leads, leadConvertedEvent, leadCreatedEvent } from "../leads/public.js";
import { Database, FeatureAccess } from "../platform/public.js";
import { Deals, dealCreatedEvent, dealLostEvent, dealStageChangedEvent, dealWonEvent } from "../sales/public.js";
import { Tickets, ticketCreatedEvent } from "../support/public.js";
import type { DelegatedPrincipal, Permission } from "../tenancy/public.js";
import { publicContact, publicDeal, publicLead, publicMeeting, publicTicket } from "./views.js";

type RecordType = "lead" | "contact" | "deal";
/** The company and contacts of a record show only their IDs; the owner's read needs the permissions for them all the same. */
const reads: readonly Permission[] = ["leads.read", "contacts.read", "companies.read", "deals.read"];

/** The events of leads, contacts, deals, tickets and meetings for outbound webhooks, with each record in its public shape (BR-INT-019). */
@Injectable()
export class RecordWebhooks implements OnModuleInit {
  constructor(
    @Inject(WebhookSources) private readonly sources: WebhookSources,
    @Inject(Database) private readonly database: Database,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(Leads) private readonly leads: Leads,
    @Inject(Contacts) private readonly contacts: Contacts,
    @Inject(Deals) private readonly deals: Deals,
    @Inject(Tickets) private readonly tickets: Tickets,
    @Inject(Meetings) private readonly meetings: Meetings,
  ) {}

  onModuleInit() {
    const lead = this.source("lead", async (reader, id) => publicLead(found((await this.leads.get(reader, id)).data)));
    const contact = this.source("contact", async (reader, id) => publicContact(found((await this.contacts.get(reader, id)).data)));
    const deal = this.source("deal", async (reader, id) => publicDeal(found((await this.deals.get(reader, id)).data)));
    this.sources.register({ event: "lead.created", on: leadCreatedEvent, ...lead });
    this.sources.register({ event: "lead.converted", on: leadConvertedEvent, ...lead });
    this.sources.register({ event: "contact.created", on: contactCreatedEvent, ...contact });
    this.sources.register({ event: "deal.created", on: dealCreatedEvent, ...deal });
    this.sources.register({ event: "deal.stage-changed", on: dealStageChangedEvent, ...deal });
    this.sources.register({ event: "deal.won", on: dealWonEvent, ...deal });
    this.sources.register({ event: "deal.lost", on: dealLostEvent, ...deal });
    this.sources.register({
      event: "ticket.created",
      on: ticketCreatedEvent,
      recordType: "ticket",
      recordKey: "ticketId",
      read: async (workspaceId, _subscriptionId, recordId) => {
        // A ticket out of the plan since is told of, not shown, like any other record.
        if (!(await this.access.isOpen(workspaceId, "support"))) return null;
        const ticket = await this.tickets.record(workspaceId, recordId);
        return ticket && publicTicket(ticket);
      },
    });
    this.sources.register({
      event: "meeting.booked",
      on: meetingBookedEvent,
      recordType: "meeting",
      recordKey: "meetingId",
      read: async (workspaceId, _subscriptionId, recordId) => {
        if (!(await this.access.isOpen(workspaceId, "calendar"))) return null;
        const meeting = await this.meetings.record(workspaceId, recordId);
        return meeting && publicMeeting(meeting);
      },
    });
  }

  private source(recordType: RecordType, show: (reader: DelegatedPrincipal, id: string) => Promise<object>): Pick<WebhookSource, "recordType" | "recordKey" | "read"> {
    return {
      recordType,
      recordKey: `${recordType}Id`,
      read: async (workspaceId, subscriptionId, recordId) => {
        const closed = await this.database.run({ workspaceId }, (tx) => this.access.closed(tx, workspaceId));
        // Reads only, of every record, as an Owner chose; what the workspace can't use stays closed.
        const reader: DelegatedPrincipal = { kind: "INTEGRATION", workspaceId, id: subscriptionId, ceiling: new Set(reads), closed, visibility: "WORKSPACE", label: "Webhook" };
        try {
          return await show(reader, recordId);
        } catch (error) {
          // Erased or out of the plan since: the event still tells that it happened.
          if (error instanceof HttpException && error.getStatus() === 404) return null;
          throw error;
        }
      },
    };
  }
}

function found<T>(record: T | undefined): T {
  if (!record) throw new Error("A record was read without its view.");
  return record;
}
