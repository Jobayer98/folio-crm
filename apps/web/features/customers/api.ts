import { request, type Schema } from "../tenancy/public";

export type Company = Schema["Company"];
export type CompanyPage = Schema["CompanyListResponse"];
export type CreateCompanyBody = Schema["CreateCompanyInput"];
export type UpdateCompanyBody = Schema["UpdateCompanyInput"];

/** List filters as they appear in the URL (REQ-CUS-007: filters live in the URL). */
export interface CompanyFilters {
  q: string;
  owner: string;
  status: "active" | "archived" | "all";
  sort: "name" | "createdAt" | "updatedAt";
  direction: "asc" | "desc";
  /** Rows per page: only 20, 30 or 50 are offered (the API accepts 1–100). */
  limit: PageSize;
  /** 1-based page number (D57). */
  page: number;
}
export const pageSizes = [20, 30, 50] as const;
export type PageSize = (typeof pageSizes)[number];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/companies`;

/** Companies (Customers §G) through the shared workspace transport: CSRF, session restore, standard errors. */
export const companiesApi = {
  list: (workspaceId: string, filters: CompanyFilters, signal?: AbortSignal) => {
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort,
      direction: filters.direction,
      status: filters.status,
    });
    if (filters.q) params.set("q", filters.q);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<CompanyPage>(`${base(workspaceId)}?${params}`, { signal });
  },
  get: (workspaceId: string, companyId: string, signal?: AbortSignal) =>
    request<Schema["CompanyResponse"]>(`${base(workspaceId)}/${companyId}`, { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateCompanyBody) =>
    request<Schema["CompanyResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, companyId: string, body: UpdateCompanyBody) =>
    request<Schema["CompanyResponse"]>(`${base(workspaceId)}/${companyId}`, { method: "PATCH", body }).then((r) => r.data),
  archive: (workspaceId: string, companyId: string, expectedVersion: number) =>
    request<void>(`${base(workspaceId)}/${companyId}?expectedVersion=${expectedVersion}`, { method: "DELETE" }),
  restore: (workspaceId: string, companyId: string, expectedVersion: number) =>
    request<Schema["CompanyResponse"]>(`${base(workspaceId)}/${companyId}/restore`, {
      method: "POST",
      body: { expectedVersion },
    }).then((r) => r.data),
};

export type Contact = Schema["Contact"];
export type ContactPage = Schema["ContactListResponse"];
export type CreateContactBody = Schema["CreateContactInput"];
export type UpdateContactBody = Schema["UpdateContactInput"];

/** Contact list filters as they appear in the URL: the company list's plus the company (REQ-CUS-007). */
export interface ContactFilters extends CompanyFilters {
  /** A company ID, or empty for any company. */
  companyId: string;
}

const contactsBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/contacts`;

/** Contacts (Customers §G) through the shared workspace transport: CSRF, session restore, standard errors. */
export const contactsApi = {
  list: (workspaceId: string, filters: ContactFilters, signal?: AbortSignal) => {
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort,
      direction: filters.direction,
      status: filters.status,
    });
    if (filters.q) params.set("q", filters.q);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.companyId) params.set("companyId", filters.companyId);
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<ContactPage>(`${contactsBase(workspaceId)}?${params}`, { signal });
  },
  /** Cursor pages of a company's active contacts, for its Contacts section (AC-CUS-014). */
  forCompany: (workspaceId: string, companyId: string, cursor: string | null, signal?: AbortSignal) => {
    const params = new URLSearchParams({ companyId, limit: "20", sort: "name", status: "active" });
    if (cursor) params.set("cursor", cursor);
    return request<ContactPage>(`${contactsBase(workspaceId)}?${params}`, { signal });
  },
  get: (workspaceId: string, contactId: string, signal?: AbortSignal) =>
    request<Schema["ContactResponse"]>(`${contactsBase(workspaceId)}/${contactId}`, { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateContactBody) =>
    request<Schema["ContactResponse"]>(contactsBase(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, contactId: string, body: UpdateContactBody) =>
    request<Schema["ContactResponse"]>(`${contactsBase(workspaceId)}/${contactId}`, { method: "PATCH", body }).then(
      (r) => r.data,
    ),
  archive: (workspaceId: string, contactId: string, expectedVersion: number) =>
    request<void>(`${contactsBase(workspaceId)}/${contactId}?expectedVersion=${expectedVersion}`, { method: "DELETE" }),
  restore: (workspaceId: string, contactId: string, expectedVersion: number) =>
    request<Schema["ContactResponse"]>(`${contactsBase(workspaceId)}/${contactId}/restore`, {
      method: "POST",
      body: { expectedVersion },
    }).then((r) => r.data),
};

/** Active companies the caller can see whose name or domain matches, for the company picker (Customers §J). */
export const searchCompanies = (workspaceId: string, q: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ limit: "20", sort: "name", status: "active" });
  if (q) params.set("q", q);
  return request<CompanyPage>(`${base(workspaceId)}?${params}`, { signal }).then((r) => r.data);
};
