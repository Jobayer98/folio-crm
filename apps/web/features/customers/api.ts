import { queryRecords } from "../analytics/public";
import { isCustomSort, type CustomSort } from "../customization/public";
import { request, type Schema } from "../tenancy/public";

export type Company = Schema["Company"];
export type CompanyPage = Schema["CompanyListResponse"];
export type CreateCompanyBody = Schema["CreateCompanyInput"];
export type UpdateCompanyBody = Schema["UpdateCompanyInput"];

/** List filters as they appear in the URL (filters live in the URL). */
export interface CompanyFilters {
  q: string;
  owner: string;
  /** A lifecycle stage key, "none" for records without one, or empty for any. */
  lifecycleStage: string;
  /** Nested conditions from the filter builder, as the address holds them; they replace the quick filters. */
  filter: string;
  status: "active" | "archived" | "all";
  /** A built-in sort, or `custom.<key>` for one of the workspace's own fields. */
  sort: "name" | "createdAt" | "updatedAt" | CustomSort;
  direction: "asc" | "desc";
  /** Rows per page: only 20, 30 or 50 are offered (the API accepts 1–100). */
  limit: PageSize;
  /** 1-based page number. */
  page: number;
  /** Keys of the workspace's own fields shown as columns, in order. */
  columns: string[];
  /** The open saved view's ID, `all` for the built-in list chosen on purpose, or empty. */
  savedView: string;
}
export const pageSizes = [20, 30, 50] as const;
export type PageSize = (typeof pageSizes)[number];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/companies`;

/** A filtered page in the query operations' terms; `names` are the fields that sorting by name means. */
const recordPage = ({ filter, q, limit, page, status, sort, direction }: CompanyFilters, names: string[], viewId?: string) => ({
  filter,
  q,
  limit,
  page,
  archived: ({ active: "false", archived: "true", all: "all" } as const)[status],
  sort: (sort === "name" ? names : [sort]).map((field) => ({ field, direction })),
  viewId,
});

/** Companies through the shared workspace transport: CSRF, session restore, standard errors. */
export const companiesApi = {
  /** With `viewId`, an unchanged saved view: the server applies its filter and sort. */
  list: (workspaceId: string, filters: CompanyFilters, signal?: AbortSignal, viewId?: string) => {
    // Only the query operation sorts by custom fields; the quick filters arrive as `filter` (see `fetchFilters`).
    if (viewId || filters.filter || isCustomSort(filters.sort)) {
      return queryRecords<CompanyPage>(workspaceId, "companies", recordPage(filters, ["name"], viewId), signal);
    }
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort as string,
      direction: filters.direction,
      status: filters.status,
    });
    if (filters.q) params.set("q", filters.q);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.lifecycleStage) params.set("lifecycleStage", filters.lifecycleStage);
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

/** Contact list filters as they appear in the URL: the company list's plus the company. */
export interface ContactFilters extends CompanyFilters {
  /** A company ID, or empty for any company. */
  companyId: string;
}

const contactsBase = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/contacts`;

/** Contacts through the shared workspace transport: CSRF, session restore, standard errors. */
export const contactsApi = {
  list: (workspaceId: string, filters: ContactFilters, signal?: AbortSignal, viewId?: string) => {
    if (viewId || filters.filter || isCustomSort(filters.sort)) {
      return queryRecords<ContactPage>(workspaceId, "contacts", recordPage(filters, ["firstName", "lastName"], viewId), signal);
    }
    const params = new URLSearchParams({
      limit: String(filters.limit),
      sort: filters.sort as string,
      direction: filters.direction,
      status: filters.status,
    });
    if (filters.q) params.set("q", filters.q);
    if (filters.owner) params.set("owner", filters.owner);
    if (filters.lifecycleStage) params.set("lifecycleStage", filters.lifecycleStage);
    if (filters.companyId) params.set("companyId", filters.companyId);
    if (filters.page > 1) params.set("page", String(filters.page));
    return request<ContactPage>(`${contactsBase(workspaceId)}?${params}`, { signal });
  },
  /** Cursor pages of a company's active contacts, for its Contacts section. */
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

/** Active companies the caller can see whose name or domain matches, for the company picker. */
export const searchCompanies = (workspaceId: string, q: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ limit: "20", sort: "name", status: "active" });
  if (q) params.set("q", q);
  return request<CompanyPage>(`${base(workspaceId)}?${params}`, { signal }).then((r) => r.data);
};

/** Active contacts the caller can see whose name, email or phone matches, for the contact picker. */
export const searchContacts = (workspaceId: string, q: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ limit: "20", sort: "name", status: "active" });
  if (q) params.set("q", q);
  return request<ContactPage>(`${contactsBase(workspaceId)}?${params}`, { signal }).then((r) => r.data);
};

export type CompanyDuplicate = Schema["CompanyDuplicate"];
export type ContactDuplicate = Schema["ContactDuplicate"];
/** What a company form checks for look-alikes; empty values are not sent. */
export interface CompanyHintInput {
  name: string;
  domain: string;
  excludeId?: string | undefined;
}
/** What a contact or lead form checks for look-alikes; empty values are not sent. */
export interface PersonHintInput {
  email: string;
  phone: string;
  phoneRegion: string;
  excludeId?: string | undefined;
}

/** The query string of a person hint: a phone without + carries its region (BR-CUS-013). */
export function personHintParams(input: PersonHintInput) {
  const params = new URLSearchParams();
  if (input.email) params.set("email", input.email);
  if (input.phone) {
    params.set("phone", input.phone);
    if (!input.phone.startsWith("+") && input.phoneRegion) params.set("phoneRegion", input.phoneRegion);
  }
  if (input.excludeId) params.set("excludeId", input.excludeId);
  return params;
}

/** Duplicate hints: at most five visible, active look-alikes; never blocks saving. */
export const hintsApi = {
  companies: (workspaceId: string, input: CompanyHintInput, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (input.name) params.set("name", input.name);
    if (input.domain) params.set("domain", input.domain);
    if (input.excludeId) params.set("excludeId", input.excludeId);
    return request<Schema["CompanyDuplicatesResponse"]>(`${base(workspaceId)}/duplicates?${params}`, { signal }).then(
      (r) => r.data,
    );
  },
  contacts: (workspaceId: string, input: PersonHintInput, signal?: AbortSignal) =>
    request<Schema["ContactDuplicatesResponse"]>(`${contactsBase(workspaceId)}/duplicates?${personHintParams(input)}`, {
      signal,
    }).then((r) => r.data),
};

export type MergeJob = Schema["MergeJob"];
export type ContactMergePreview = Schema["ContactMergePreview"];
export type CompanyMergePreview = Schema["CompanyMergePreview"];
export type MergeEntity = MergeJob["entity"];
export type MergeSide = "SURVIVOR" | "LOSER";
export interface MergeBody {
  survivorId: string;
  loserId: string;
  resolution: Record<string, MergeSide>;
  expectedVersions: { survivor: number; loser: number };
}

const mergePath = (workspaceId: string, entity: MergeEntity) =>
  `/api/v1/workspaces/${workspaceId}/${entity === "CONTACT" ? "contacts" : "companies"}/merge`;

/** Merge of two contacts or two companies (Customers BR-CUS-022 to BR-CUS-026). */
export const mergeApi = {
  preview: (workspaceId: string, entity: MergeEntity, input: { survivorId: string; loserId: string }, signal?: AbortSignal) =>
    request<Schema["ContactMergePreviewResponse"] | Schema["CompanyMergePreviewResponse"]>(`${mergePath(workspaceId, entity)}/preview`, {
      method: "POST",
      body: input,
      signal,
    }).then((r) => r.data),
  merge: (workspaceId: string, entity: MergeEntity, body: MergeBody, idempotencyKey: string) =>
    request<Schema["MergeJobResponse"]>(mergePath(workspaceId, entity), { method: "POST", body, idempotencyKey }).then((r) => r.data),
  get: (workspaceId: string, jobId: string, signal?: AbortSignal) =>
    request<Schema["MergeJobResponse"]>(`/api/v1/workspaces/${workspaceId}/merges/${jobId}`, { signal }).then((r) => r.data),
  undo: (workspaceId: string, jobId: string) =>
    request<Schema["MergeJobResponse"]>(`/api/v1/workspaces/${workspaceId}/merges/${jobId}/undo`, { method: "POST" }).then((r) => r.data),
};
