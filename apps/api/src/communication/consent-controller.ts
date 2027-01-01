import { consentPersonPaths, setConsentInput } from "@folio/contracts/communication";
import { Controller, Get, Inject, Patch, Req } from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { commandOperation, errors, invalid, noQuery, notFound, pathId, readOperation, uuidParam } from "../platform/public.js";
import { PartOf, RequirePermission, actorOf } from "../tenancy/public.js";
import { type ConsentPerson, Consents } from "./consent.js";
import { PersonConsentResponse, SetConsentInput } from "./types.js";

const personTypeParam = () => ApiParam({ name: "personType", required: true, schema: { type: "string", enum: Object.keys(consentPersonPaths) } });
/** Whose consent, from the path; any other kind of record is the same 404 as one that does not exist. */
function pathPerson(req: Request): ConsentPerson {
  const kind = String(req.params.personType);
  if (!Object.hasOwn(consentPersonPaths, kind)) throw notFound();
  return { type: consentPersonPaths[kind as keyof typeof consentPersonPaths], id: pathId(req, "recordId", "record") };
}

/** Consent to messages of one contact or lead (BR-COM-022). The service checks that the member sees the record. */
@ApiTags("communication")
@PartOf("conversations")
@Controller("api/v1/workspaces/:workspaceId/:personType/:recordId/consent")
export class ConsentController {
  constructor(@Inject(Consents) private readonly consents: Consents) {}

  @Get()
  @RequirePermission("contacts.read", "leads.read")
  @readOperation()
  @uuidParam("recordId")
  @personTypeParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "getConsent", summary: "Read whether a contact or lead agreed to messages, per channel, with its history" })
  @ApiOkResponse({ type: PersonConsentResponse })
  @errors(400, 401, 402, 403, 404, 429, 503)
  get(@Req() req: Request): Promise<PersonConsentResponse> {
    const person = pathPerson(req);
    noQuery(req);
    return this.consents.get(actorOf(req), person);
  }

  @Patch()
  @RequirePermission("consent.write")
  @commandOperation()
  @uuidParam("recordId")
  @personTypeParam()
  @uuidParam("workspaceId")
  @ApiOperation({ operationId: "setConsent", summary: "Record a change of a contact's or lead's consent" })
  @ApiBody({ type: SetConsentInput })
  @ApiOkResponse({ type: PersonConsentResponse })
  @errors(400, 401, 402, 403, 404, 409, 413, 429, 503)
  set(@Req() req: Request): Promise<PersonConsentResponse> {
    const person = pathPerson(req);
    noQuery(req);
    const input = setConsentInput.safeParse(req.body);
    if (!input.success) throw invalid(input.error);
    return this.consents.set(actorOf(req), person, input.data);
  }
}
