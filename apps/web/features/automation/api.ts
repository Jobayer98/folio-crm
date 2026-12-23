import type { RuleEntity } from "@folio/contracts/automation";
import { request, type Schema } from "../tenancy/public";

export type Rule = Schema["AutomationRule"];
export type Run = Schema["AutomationRun"];
export type RunDetail = Schema["AutomationRunDetail"];
export type DryRun = Schema["AutomationDryRun"];
export type Routing = Schema["RoutingRules"];
export type RoutingRule = Schema["RoutingRule"];
export type RoutingRuleBody = Schema["RoutingRuleInput"];
export type RoutingTest = Schema["RoutingTest"];
/** A rule as it is sent: its name and what a version holds. */
export interface RuleBody {
  name: string;
  trigger: Record<string, unknown>;
  condition: Record<string, unknown> | null;
  steps: Array<Record<string, unknown>>;
  ceiling: string[];
}
export interface RunFilters {
  ruleId: string;
  status: string;
}

const at = (workspaceId: string, path: string) => `/api/v1/workspaces/${workspaceId}/${path}`;
const one = (path: string, body?: unknown) => request<Schema["AutomationRuleResponse"]>(path, { method: "POST", body }).then((r) => r.data);

export const automationApi = {
  rules: (workspaceId: string, disabled: boolean, signal?: AbortSignal) =>
    request<Schema["AutomationRuleListResponse"]>(at(workspaceId, `automation-rules${disabled ? "?status=DISABLED" : ""}`), { signal }).then((r) => r.data),
  rule: (workspaceId: string, ruleId: string, signal?: AbortSignal) =>
    request<Schema["AutomationRuleResponse"]>(at(workspaceId, `automation-rules/${ruleId}`), { signal }).then((r) => r.data),
  create: (workspaceId: string, body: RuleBody) => one(at(workspaceId, "automation-rules"), body),
  save: (workspaceId: string, rule: Pick<Rule, "id" | "version">, body: RuleBody) =>
    one(at(workspaceId, `automation-rules/${rule.id}/versions`), { expectedVersion: rule.version, ...body }),
  move: (workspaceId: string, rule: Pick<Rule, "id" | "version">, action: "activate" | "pause" | "disable") =>
    one(at(workspaceId, `automation-rules/${rule.id}/${action}`), { expectedVersion: rule.version }),
  dryRun: (workspaceId: string, recordId: string, body: RuleBody) =>
    request<Schema["AutomationDryRunResponse"]>(at(workspaceId, "automation-rules/dry-run"), { method: "POST", body: { recordId, ...body } }).then((r) => r.data),
  runs: (workspaceId: string, { ruleId, status }: RunFilters, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["AutomationRunListResponse"]>(
      at(workspaceId, `automation-runs?${new URLSearchParams({ limit: "25", ...(ruleId ? { ruleId } : {}), ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) })}`),
      { signal },
    ),
  run: (workspaceId: string, runId: string, signal?: AbortSignal) =>
    request<Schema["AutomationRunResponse"]>(at(workspaceId, `automation-runs/${runId}`), { signal }).then((r) => r.data),
  retry: (workspaceId: string, runId: string) =>
    request<Schema["AutomationRunResponse"]>(at(workspaceId, `automation-runs/${runId}/retry`), { method: "POST" }).then((r) => r.data),
  routing: (workspaceId: string, signal?: AbortSignal) => request<Schema["RoutingRulesResponse"]>(at(workspaceId, "routing-rules"), { signal }).then((r) => r.data),
  saveRouting: (workspaceId: string, body: Schema["SaveRoutingRulesInput"]) =>
    request<Schema["RoutingRulesResponse"]>(at(workspaceId, "routing-rules"), { method: "PUT", body }).then((r) => r.data),
  testRouting: (workspaceId: string, leadId: string) =>
    request<Schema["RoutingTestResponse"]>(at(workspaceId, "routing-rules/test"), { method: "POST", body: { leadId } }).then((r) => r.data),
};

/** How each kind of record is named here, in the address and to the server's searches. */
export const recordKinds: Record<RuleEntity, { noun: string; path: "leads" | "contacts" | "companies" | "deals"; type: "lead" | "contact" | "company" | "deal" }> = {
  LEAD: { noun: "lead", path: "leads", type: "lead" },
  CONTACT: { noun: "contact", path: "contacts", type: "contact" },
  COMPANY: { noun: "company", path: "companies", type: "company" },
  DEAL: { noun: "deal", path: "deals", type: "deal" },
};
