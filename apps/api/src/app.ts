import "reflect-metadata";
import { type BeforeApplicationShutdown, type INestApplication, Inject, Module } from "@nestjs/common";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { readTrustedProxies } from "@folio/config/env";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { HealthModule } from "./health/module.js";
import { AuthModule } from "./auth/module.js";
import { BillingModule } from "./billing/module.js";
import { CalendarModule } from "./calendar/module.js";
import { CommunicationModule } from "./communication/module.js";
import { PlatformModule } from "./platform/module.js";
import { TenancyModule } from "./tenancy/module.js";
import { CustomersModule } from "./customers/module.js";
import { LeadsModule } from "./leads/module.js";
import { SalesModule } from "./sales/module.js";
import { SalesOperationsModule } from "./sales-operations/module.js";
import { SupportModule } from "./support/module.js";
import { MarketingModule } from "./marketing/module.js";
import { EngagementModule } from "./engagement/module.js";
import { FilesModule } from "./files/module.js";
import { AnalyticsModule } from "./analytics/module.js";
import { AutomationModule } from "./automation/module.js";
import { IntegrationsModule } from "./integrations/module.js";
import { AcquisitionModule } from "./acquisition/module.js";
import { CustomizationModule } from "./customization/module.js";
import { DataTransferModule } from "./data-transfer/module.js";
import { NotificationsModule } from "./notifications/module.js";
import { OperatorConsoleModule } from "./operator-console/module.js";
import { PublicApiModule } from "./public-api/module.js";
import { json, type ErrorRequestHandler, type RequestHandler } from "express";
import { ErrorResponses, assignRequestId, describeRequest, dropIdleConnections, errorReference, frameworkLog, guardBodies, keepIdleConnections, observeRequests, separatePorts } from "./platform/public.js";

@Module({
  imports: [PlatformModule, HealthModule, AuthModule, TenancyModule, CustomersModule, LeadsModule, SalesModule, EngagementModule, AnalyticsModule, IntegrationsModule, AcquisitionModule, CustomizationModule, DataTransferModule, NotificationsModule, PublicApiModule, CommunicationModule, AutomationModule, BillingModule, FilesModule, SalesOperationsModule, CalendarModule, SupportModule, MarketingModule, OperatorConsoleModule],
})
export class ApiModule implements BeforeApplicationShutdown {
  constructor(@Inject(HttpAdapterHost) private readonly host: HttpAdapterHost) {}

  beforeApplicationShutdown() {
    dropIdleConnections(this.host.httpAdapter.getHttpServer());
  }
}

/** `root` is the API module; a test may pass a module that imports it and adds test routes. */
export async function createApp(root: object = ApiModule) {
  const app = await NestFactory.create<NestExpressApplication>(root as typeof ApiModule, { logger: frameworkLog, bodyParser: false });
  keepIdleConnections(app.getHttpServer());
  app.useGlobalFilters(new ErrorResponses());
  // Believe X-Forwarded-For only from the listed proxies; `req.ip` is then the client, else the socket peer.
  // An empty list sets `trust proxy` to false, so forwarding headers are ignored entirely.
  const proxies = readTrustedProxies(process.env);
  app.set("trust proxy", proxies.length > 0 ? proxies : false);
  app.disable("x-powered-by");
  const privateResponse: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  };
  const invalidJson: ErrorRequestHandler = (error, _req, res, _next) => {
    // The body never ended in time, and that was answered.
    if (res.headersSent) return;
    const large = error.type === "entity.too.large";
    const code = large ? "PAYLOAD_TOO_LARGE" : "INVALID_INPUT";
    describeRequest({ errorCode: code });
    res.status(large ? 413 : 400).json({
      error: {
        code,
        message: "Invalid request body.",
        requestId: errorReference(),
      },
    });
  };
  app.use(assignRequestId);
  app.use(observeRequests);
  app.use(separatePorts);
  app.use(guardBodies());
  app.use("/api/v1/auth", privateResponse, json({ limit: "256kb" }), invalidJson);
  app.use("/api/v1/workspaces", privateResponse, json({ limit: "256kb" }), invalidJson);
  app.use("/api/v1/operator", privateResponse, json({ limit: "256kb" }), invalidJson);
  app.use("/api/v1/invitations", privateResponse, json({ limit: "256kb" }), invalidJson);
  return app;
}

export function openapi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Folio CRM API")
    .setVersion("1.0.0")
    .addServer("/")
    .addTag("health", "Public API liveness and readiness probes.")
    .addTag("auth", "Public account registration and email verification.")
    .addTag("tenancy", "Workspaces, settings, memberships, invitations and teams.")
    .addTag("customers", "Companies and contacts inside a workspace.")
    .addTag("leads", "Leads: capture, assignment, status changes and conversion inside a workspace.")
    .addTag("sales", "Sales: pipelines, stages and deals inside a workspace.")
    .addTag("engagement", "Engagement: logged activities, record timelines, tasks and reminders inside a workspace.")
    .addTag("analytics", "Analytics: filters, search and reports over visible records inside a workspace.")
    .addTag("audit", "Audit: who changed what in a workspace, for its Owners and Admins.")
    .addTag("integrations", "Integrations: providers and the workspace's connections to them, for its Owners and Admins.")
    .addTag("customization", "Customization: the workspace's pick lists, such as lead sources and lifecycle stages.")
    .addTag("acquisition", "Acquisition: lead capture sources and their field mappings, for a workspace's Owners and Admins.")
    .addTag("data-transfer", "Data transfer: CSV imports of companies, contacts and leads.")
    .addTag("communication", "Conversations: mailboxes connected to the workspace and the inboxes they feed.")
    .addTag("notifications", "Notifications: the caller's in-app notifications and which kinds they receive.")
    .addTag("automation", "Automation: rules that act on records when something happens, and what their runs did.")
    .addTag("billing", "Billing: the workspace's plan, usage and invoices, and the way to the payment provider.")
    .addTag("files", "Files: what members attach to leads, contacts, companies and deals, checked for malware.")
    .addTag("sales-operations", "Sales operations: the products and services a workspace sells, its quotes for deals and its sales targets.")
    .addTag("calendar", "Calendar: meetings with customers, who attends them and how they ended, and each member's working hours.")
    .addTag("support", "Support: tickets for the problems of a workspace's customers, with their status and history.")
    .addTag("marketing", "Marketing: segments of a workspace's contacts and leads, counted as they are now.")
    .addTag("operator-console", "Operator console: Folio's own staff, on their own address and port.")
    .addCookieAuth(
      "folio_csrf",
      { type: "apiKey", in: "cookie", description: "Local CSRF cookie. HTTPS uses __Host-folio_csrf." },
      "csrfCookie",
    )
    .addCookieAuth("folio_access", { type: "apiKey", in: "cookie" }, "accessCookie")
    .addCookieAuth("folio_refresh", { type: "apiKey", in: "cookie" }, "refreshCookie")
    .addCookieAuth("folio_operator_csrf", { type: "apiKey", in: "cookie" }, "operatorCsrfCookie")
    .addCookieAuth("folio_operator", { type: "apiKey", in: "cookie" }, "operatorCookie")
    .build();
  const document = SwaggerModule.createDocument(app, config);
  for (const name of [
    "RegisterInput", "VerifyInput", "LoginInput", "ForgotPasswordInput", "ResetPasswordInput", "SessionCommand", "MfaCodeInput", "VerifyMfaChallengeInput",
    "CreateWorkspaceInput", "UpdateWorkspaceInput", "WorkspaceMfaPolicyInput", "RequestErasureInput", "UpdateMembershipInput", "CreateInvitationInput",
    "InvitationTokenInput", "JoinInvitationInput", "TeamNameInput", "TeamMemberInput", "CreateDepartmentInput", "UpdateDepartmentInput", "CreateRoleInput", "UpdateRoleInput", "RoleGrant", "ShareRecordInput", "CreateCompanyInput", "UpdateCompanyInput",
    "RestoreCompanyInput", "CreateContactInput", "UpdateContactInput", "RestoreContactInput", "CreateLeadInput",
    "UpdateLeadInput", "AssignLeadInput", "TransitionLeadInput", "RestoreLeadInput", "StageInput",
    "CreatePipelineInput", "UpdatePipelineInput", "RestorePipelineInput", "CreateStageInput", "UpdateStageInput",
    "RestoreStageInput", "DealContactInput", "CreateDealInput", "UpdateDealInput", "PutDealContactInput", "RestoreDealInput",
    "MoveDealInput", "ReopenDealInput", "ReorderDealInput",
    "ConvertContactFields", "ConvertCompanyFields", "ConvertContactChoice", "ConvertCompanyChoice", "ConvertDealInput",
    "ConvertLeadInput", "ActivityTarget", "LogActivityInput", "UpdateActivityInput", "CreateTaskInput", "UpdateTaskInput",
    "TaskTransitionInput", "ReminderInput", "FilterLeaf", "FilterInnerGroup", "FilterMiddleGroup", "FilterGroup", "SortKey",
    "RecordQueryInput", "SearchInput", "CreateApiKeyInput", "CreateWebhookSubscriptionInput", "UpdateWebhookSubscriptionInput", "WebhookVersionInput", "CreateWebhookInput", "UpdateConnectionInput", "RotateSecretInput", "StartOAuthInput", "CreateCaptureSourceInput", "UpdateCaptureSourceInput",
    "CaptureSourceVersionInput", "SaveCaptureMappingInput", "TestCaptureMappingInput", "CreateCaptureFormInput", "SaveCaptureFormInput", "CaptureFormFieldInput", "SubmitPublicFormInput", "FormCampaign",
    "AddOptionInput", "UpdateOptionInput", "ReorderOptionsInput", "OptionVersionInput",
    "CreateCustomFieldInput", "UpdateCustomFieldInput", "ReorderCustomFieldsInput", "CreateTagInput", "UpdateTagInput",
    "CreateSavedViewInput", "UpdateSavedViewInput", "SetDefaultViewInput", "ImportColumnMapping", "SaveImportMappingInput",
    "ImportVersionInput", "CreateImportForm", "CreateExportInput", "ExportReport", "ExportSort", "PreviewReassignmentInput", "CreateReassignmentInput", "ReassignmentVersionInput", "PreviewMergeInput", "MergeRecordsInput", "MergeVersions",
    "ConnectionVersionInput", "SaveScoringModelInput", "TestScoringModelInput", "ScoringRuleInput", "ScoringBand",
    "CreateAutomationRuleInput", "DryRunAutomationRuleInput", "SaveAutomationRuleInput", "AutomationRuleVersionInput",
    "SaveRoutingRulesInput", "RoutingRuleInput", "TestRoutingInput", "CreateCheckoutInput", "CreateProductInput", "UpdateProductInput", "RestoreProductInput",
    "QuoteLineInput", "CreateQuoteInput", "UpdateQuoteInput", "SetQuoteLinesInput", "QuoteVersionInput", "AcceptQuoteInput", "DeclineQuoteInput", "UpdateQuoteSettingsInput", "CreateQuoteLinkInput", "SetTargetInput", "UpdateTargetInput",
    "MeetingTarget", "CreateMeetingInput", "UpdateMeetingInput", "MeetingOutcomeInput", "WorkingHours", "SetAvailabilityInput", "StartCalendarConnectionInput", "CalendarVersionInput", "CreateTicketInput", "UpdateTicketInput", "CreateConversationTicketInput", "SaveInboxTicketSettingsInput",
    "BookingQuestion", "BookingTypeInput", "SaveBookingPageInput", "BookingAnswers", "BookSlotInput", "RescheduleBookingInput", "SaveSlaPolicyInput", "SlaTarget", "SaveBusinessHoursInput", "BusinessDay", "CreateSegmentInput", "UpdateSegmentInput", "CountSegmentInput",
    "UploadFileForm", "RenameFileInput", "OperatorLoginInput", "OperatorCodeInput", "OperatorForgotPasswordInput", "OperatorNewPasswordInput",
    "OperatorProfileInput", "OperatorPasswordInput", "OperatorPreferencesInput",
    "OperatorInviteInput", "OperatorRoleChangeInput", "OperatorStateChangeInput", "OperatorRoleInput", "OperatorRoleUpdateInput", "OperatorJobCancelInput", "OperatorBusinessSuspendInput", "OperatorBusinessReactivateInput", "OperatorUserChangeInput", "OperatorNoticesReadInput",
    "OperatorPlanContentsInput", "OperatorPlanInput", "OperatorPlanDraftInput", "OperatorPlanDiscardInput", "OperatorPlanPublishInput", "OperatorPlanArchiveInput",
  ]) {
    const schema = document.components?.schemas?.[name];
    if (schema && !("$ref" in schema)) schema.additionalProperties = false;
  }
  const update = document.components?.schemas?.UpdateWorkspaceInput;
  if (update && !("$ref" in update)) update.minProperties = 2;
  for (const name of ["UpdateCompanyInput", "UpdateContactInput", "UpdateLeadInput", "UpdateStageInput", "UpdateDealInput", "UpdateActivityInput", "UpdateTaskInput", "UpdateSavedViewInput", "UpdateProductInput", "UpdateQuoteInput", "UpdateMeetingInput", "UpdateTicketInput", "UpdateSegmentInput"]) {
    const recordUpdate = document.components?.schemas?.[name];
    if (recordUpdate && !("$ref" in recordUpdate)) recordUpdate.minProperties = 2;
  }
  const membership = document.components?.schemas?.UpdateMembershipInput;
  if (membership && !("$ref" in membership)) Object.assign(membership, { minProperties: 2, maxProperties: 3 });
  return { ...document, security: [] };
}
