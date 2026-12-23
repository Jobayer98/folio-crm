import { request, type Schema } from "../tenancy/public";

export type Product = Schema["Product"];
export type ProductPage = Schema["ProductListResponse"];
export type CreateProductBody = Schema["CreateProductInput"];
export type UpdateProductBody = Schema["UpdateProductInput"];
export type Quote = Schema["Quote"];
export type QuoteLink = Schema["QuoteLink"];
export type QuoteSummary = Schema["QuoteSummary"];
export type QuoteLine = Schema["QuoteLine"];
export type QuoteLineBody = Schema["QuoteLineInput"];
export type QuoteSettings = Schema["QuoteSettings"];

export const pageSizes = [20, 30, 50] as const;
export type PageSize = (typeof pageSizes)[number];

/** List filters as they appear in the URL. */
export interface ProductFilters {
  q: string;
  status: "active" | "archived" | "all";
  sort: "name" | "sku" | "unitPrice";
  direction: "asc" | "desc";
  limit: PageSize;
  /** 1-based page number. */
  page: number;
}

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/products`;

/** Products through the shared workspace transport: CSRF, session restore, standard errors. */
export const productsApi = {
  list: (workspaceId: string, filters: ProductFilters, signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: String(filters.limit), sort: filters.sort, direction: filters.direction, status: filters.status });
    if (filters.q) params.set("q", filters.q);
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<ProductPage>(`${base(workspaceId)}?${params}`, { signal });
  },
  create: (workspaceId: string, body: CreateProductBody) =>
    request<Schema["ProductResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, productId: string, body: UpdateProductBody) =>
    request<Schema["ProductResponse"]>(`${base(workspaceId)}/${productId}`, { method: "PATCH", body }).then((r) => r.data),
  archive: (workspaceId: string, productId: string, expectedVersion: number) =>
    request<void>(`${base(workspaceId)}/${productId}?expectedVersion=${expectedVersion}`, { method: "DELETE" }),
  restore: (workspaceId: string, productId: string, expectedVersion: number) =>
    request<Schema["ProductResponse"]>(`${base(workspaceId)}/${productId}/restore`, { method: "POST", body: { expectedVersion } }).then((r) => r.data),
};

/** The first products offered in new quotes that match, for the picker of a quote line. */
export const offeredProducts = (workspaceId: string, query: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ limit: "20", active: "true" });
  if (query.trim()) params.set("q", query.trim());
  return request<ProductPage>(`${base(workspaceId)}?${params}`, { signal }).then((page) => page.data);
};

const quote = (workspaceId: string, quoteId: string) => `/api/v1/workspaces/${workspaceId}/quotes/${quoteId}`;
const one = (path: string, method: "POST" | "PATCH" | "PUT", body: unknown, idempotencyKey?: string) =>
  request<Schema["QuoteResponse"]>(path, { method, body, ...(idempotencyKey ? { idempotencyKey } : {}) }).then((r) => r.data);

/** Quotes. Every command answers the whole quote; its `rowVersion` goes back as `expectedVersion`. */
export const quotesApi = {
  ofDeal: (workspaceId: string, dealId: string, cursor: string | null, signal?: AbortSignal) =>
    request<Schema["QuoteListResponse"]>(`/api/v1/workspaces/${workspaceId}/deals/${dealId}/quotes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal }),
  get: (workspaceId: string, quoteId: string, signal?: AbortSignal) => request<Schema["QuoteResponse"]>(quote(workspaceId, quoteId), { signal }).then((r) => r.data),
  create: (workspaceId: string, dealId: string, body: Schema["CreateQuoteInput"], key: string) =>
    one(`/api/v1/workspaces/${workspaceId}/deals/${dealId}/quotes`, "POST", body, key),
  update: (workspaceId: string, { id, rowVersion }: Quote, changes: Omit<Schema["UpdateQuoteInput"], "expectedVersion">) =>
    one(quote(workspaceId, id), "PATCH", { expectedVersion: rowVersion, ...changes }),
  setLines: (workspaceId: string, { id, rowVersion }: Quote, lines: QuoteLineBody[]) => one(`${quote(workspaceId, id)}/lines`, "PUT", { expectedVersion: rowVersion, lines }),
  send: (workspaceId: string, { id, rowVersion }: Quote) => one(`${quote(workspaceId, id)}/send`, "POST", { expectedVersion: rowVersion }),
  createLink: (workspaceId: string, quoteId: string, expiresOn: string) =>
    request<Schema["CreatedQuoteLinkResponse"]>(`${quote(workspaceId, quoteId)}/links`, { method: "POST", body: { expiresOn } }).then((r) => r.data),
  stopLink: (workspaceId: string, quoteId: string, linkId: string) => request<void>(`${quote(workspaceId, quoteId)}/links/${linkId}`, { method: "DELETE" }),
  /** Where the browser fetches the PDF from; the server always sends it as a download. */
  pdfHref: (workspaceId: string, fileId: string) => `/api/v1/workspaces/${workspaceId}/files/${fileId}/content`,
  revise: (workspaceId: string, { id, rowVersion }: Quote) => one(`${quote(workspaceId, id)}/revise`, "POST", { expectedVersion: rowVersion }),
  accept: (workspaceId: string, { id, rowVersion }: Quote, answer: Omit<Schema["AcceptQuoteInput"], "expectedVersion">) =>
    one(`${quote(workspaceId, id)}/accept`, "POST", { expectedVersion: rowVersion, ...answer }),
  decline: (workspaceId: string, { id, rowVersion }: Quote, answer: Omit<Schema["DeclineQuoteInput"], "expectedVersion">) =>
    one(`${quote(workspaceId, id)}/decline`, "POST", { expectedVersion: rowVersion, ...answer }),
};

const settingsPath = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/settings/quotes`;
export const quoteSettingsApi = {
  get: (workspaceId: string, signal?: AbortSignal) => request<Schema["QuoteSettingsResponse"]>(settingsPath(workspaceId), { signal }).then((r) => r.data),
  update: (workspaceId: string, prefix: string) =>
    request<Schema["QuoteSettingsResponse"]>(settingsPath(workspaceId), { method: "PATCH", body: { prefix } }).then((r) => r.data),
};

export type SalesTarget = Schema["SalesTarget"];
export type SetTargetBody = Schema["SetTargetInput"];
const targetsPath = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/targets`;
/** Sales targets of one month or quarter, with what was won. */
export const targetsApi = {
  list: (workspaceId: string, period: string, signal?: AbortSignal) =>
    request<Schema["SalesTargetPeriodResponse"]>(`${targetsPath(workspaceId)}?period=${period}`, { signal }).then((r) => r.data),
  set: (workspaceId: string, body: SetTargetBody) =>
    request<Schema["SalesTargetResponse"]>(targetsPath(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, { id, version }: SalesTarget, amount: string) =>
    request<Schema["SalesTargetResponse"]>(`${targetsPath(workspaceId)}/${id}`, { method: "PATCH", body: { expectedVersion: version, amount } }).then((r) => r.data),
  remove: (workspaceId: string, { id, version }: SalesTarget) =>
    request<void>(`${targetsPath(workspaceId)}/${id}?expectedVersion=${version}`, { method: "DELETE" }),
};
