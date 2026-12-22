import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { captureSources as sources } from "@folio/database/schema/acquisition";
import { and, count, eq, ne } from "drizzle-orm";
import { OptionDefaultReferences } from "../customization/public.js";
import { Participants } from "../platform/public.js";

/** BR-CFG-002: a lead source that live capture sources give their leads cannot be archived from under them. */
@Injectable()
export class CaptureSourceDefaults implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(OptionDefaultReferences, {
      name: "acquisition.capture-sources",
      impl: {
        purpose: "LEAD_SOURCE",
        count: async (tx, workspaceId, key) => {
          const [row] = await tx
            .select({ total: count() })
            .from(sources)
            .where(and(eq(sources.workspaceId, workspaceId), eq(sources.leadSource, key), ne(sources.status, "ARCHIVED")));
          return row?.total ?? 0;
        },
      },
    });
  }
}
