import { request, type Schema } from "../tenancy/public";

export type Product = Schema["Product"];
export type ProductPage = Schema["ProductListResponse"];
export type CreateProductBody = Schema["CreateProductInput"];
export type UpdateProductBody = Schema["UpdateProductInput"];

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
