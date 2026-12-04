# Configurable data (metadata-driven design)

Status: Proposed. MVP part approved in scope; extension sketch is not approved.

## In plain terms

Core records (contacts, deals and so on) have fixed, strongly typed fields. Workspaces can configure only two things in the MVP:

- **Pipelines and stages** (M05). Each workspace names and orders its own stages and sets their win probabilities. Every stage still belongs to one of three fixed categories: OPEN, WON or LOST.
- **Filterable standard fields** (M04 descriptors, M08 filters). The filter screen is built from a server-provided list of fields and operators, so new standard fields need no new UI code.

**Custom fields are not in the MVP.** A possible future design is sketched below only so the MVP does not block it.

## MVP rules for engineers

- Core entities, tenant policies, money and lifecycle stay strongly typed relational data. Pipelines and stages are tenant-owned configuration rows with fixed OPEN/WON/LOST categories and configurable names, order and probability. Validate same-pipeline stage FKs, archive rules and transitions. The UI renders stages from the API and never hardcodes labels.
- A field descriptor has a stable key, label, type, source (`COLUMN` in the MVP), allowed operators and filterable/sortable flags. A server registry maps keys to trusted typed SQL expressions and permissions. Public metadata never exposes SQL.
- Filters reuse the AST `{op: and|or, children: [...]}` with leaf `{field, operator, value}` and the limits in [api-contracts.md](api-contracts.md#filters-and-search-m08). Compile to parameterized expressions, with mandatory tenant and resource scope ANDed outside the user's tree. Validate sort, cursor and field visibility. The UI renders operators and value controls from descriptors.
- M08 exposes `GET /workspaces/:workspaceId/metadata/:entity/fields` for allowlisted entities only. No generic table access.

### Contract for configurable data
When the metadata and query endpoints ship, document the field-descriptor envelope, the allowlisted entity route and the typed filter leaf and group schemas in the owning YAML modules. Document limits, permission-dependent visibility, cursor semantics and rejection of unsupported operators or values. Runtime checks use the shared standard-field registry and the active workspace configuration. Tenant stage names and IDs are data, never global OpenAPI enums. Any later custom fields reuse the same metadata envelope and workspace-aware validation under one versioned contract.

## Deferred extension sketch (not approved for implementation)
Custom field definitions keyed by workspace, entity and immutable field ID, with typed metadata and validated JSONB values on entities. Option IDs are stable and labels mutable. Archiving preserves historical data. Type changes and required-field backfill need an explicit migration policy. Metadata versioning and scoped cache invalidation; writes validated against current definitions. A dynamic form registry maps approved types to components, with no executable configuration. The same query compiler is extended with trusted custom expressions; JSONB containment/range queries, selective indexes or typed projections are benchmarked only if measured. No index per tenant field and no unsafe casts across heterogeneous tenant values. Saved views store the AST, columns and sort, never SQL, and revalidate current permissions. No custom field schema, UI, saved views or workflow engine in the MVP. Storage and lifecycle are revisited in post-MVP design.
