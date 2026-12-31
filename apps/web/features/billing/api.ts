import { request, type Schema } from "../tenancy/public";

export type Billing = Schema["Billing"];
export type BillingPlan = Schema["BillingPlan"];
export type BillingModule = Schema["BillingModule"];
export type BillingAddon = Schema["BillingAddon"];
export type BillingInvoice = Schema["BillingInvoice"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/billing`;

export const billingApi = {
  billing: (workspaceId: string, signal?: AbortSignal) => request<Schema["BillingResponse"]>(base(workspaceId), { signal }).then((r) => r.data),
  invoices: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["BillingInvoiceListResponse"]>(`${base(workspaceId)}/invoices`, { signal }).then((r) => r.data),
  plans: (signal?: AbortSignal) => request<Schema["BillingPlanListResponse"]>("/api/v1/billing/plans", { signal }).then((r) => r.data),
  checkout: (workspaceId: string, body: Schema["CreateCheckoutInput"]) =>
    request<Schema["BillingRedirectResponse"]>(`${base(workspaceId)}/checkout`, { method: "POST", body }).then((r) => r.data),
  portal: (workspaceId: string) => request<Schema["BillingRedirectResponse"]>(`${base(workspaceId)}/portal`, { method: "POST" }).then((r) => r.data),
};
