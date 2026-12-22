# Maintaining the Folio v1 API contract

Edit the module YAML first. The root lists the HTTP operations available in this checkout. The route plan in `docs/api-contracts.md` also describes future MVP work. Add a module when its first operation is implemented.

```text
docs/openapi/
  README.md
  openapi.yaml
  redocly.yaml       canonical YAML lint rules extending the root configuration
  modules/
    auth/      paths.yaml, schemas.yaml
    health/    paths.yaml, schemas.yaml
  shared/
    parameters.yaml
    responses.yaml
    schemas.yaml
    security.yaml
  generated/
    openapi.json
```

Each full path in the root references a module Path Item. For example, `/api/v1/auth/register` references `./modules/auth/paths.yaml#/register`. Place all supported methods for a resource in its Path Item. Resolve each relative reference from the file containing it. Use the root components map to preserve stable schema names for generated clients. Split a module by feature when it makes review easier. Keep reusable headers, errors and security schemes in `shared/`.

## Local commands and CI

Use Node and pnpm from the root manifest and install with `pnpm install --frozen-lockfile`. Docker is required for the breaking-change check. The first comparison downloads the pinned oasdiff image. Both generated outputs belong in version control.

| Command | Result |
|---|---|
| `pnpm api:lint` | Validates OpenAPI structure, references, operation IDs, summaries, descriptions and declared tags using Redocly. |
| `pnpm api:bundle` | Resolves the YAML modules into the committed `generated/openapi.json`. |
| `pnpm api:generate` | Reads that bundle and writes `packages/api-client/src/generated/schema.ts`. Run after bundling. |
| `pnpm api:check` | Lints, rebuilds the bundle in a temporary directory and checks generated types for drift. During migration it also compares operations, wire schemas and security with the Nest-generated contract. |
| `pnpm api:diff <base-sha>` | Compares the candidate bundle to the contract at the supplied reviewed Git revision. Uses the modular bundle when present and the legacy JSON for older revisions. Exits nonzero for missing baselines, tool failures or breaking findings at error severity. |
| `pnpm api:public:bundle` | Rebuilds the public API's bundle, `public/v1/generated/openapi.json`. |
| `pnpm api:public:publish` | After the check, makes that bundle the published contract, `public/v1/published.json`. Run it when an addition ships. |

**Public API (`public/v1/`).** A contract of its own for customers' systems: author `openapi.yaml`, `paths/` and `schemas.yaml` there. It shares no file with the internal contract, so an internal change never changes it. v1 only gains things: `api:check` and `api:diff` fail on any removal or change against `published.json`. Its controllers are left out of the Nest document (`@ApiExcludeController`); `public-api.test.mjs` validates every response against its bundle.

CI regenerates and checks the legacy artifacts while the existing application consumes them. It also requires both new artifacts to be tracked and runs the modular contract checks. Pull requests compare against the target SHA. Pushes to an existing branch compare against its previous SHA. A new branch receives its baseline comparison on its pull request. Record the actual base SHA in review evidence. For an intentional break, obtain explicit approval and design the version transition before merge.

## API chore checklist

1. Read the requirements, architecture, security and validation rules. Inspect the current module and its consumers.
2. Update the module YAML and root references. Define operation IDs, examples, scope, authorization, wire constraints, success and error responses. State applicable retry, pagination and concurrency behavior.
3. Run `pnpm api:lint`. Resolve every reference and duplicate operation ID before implementation.
4. Implement applicable database constraints, domain rules, controllers, runtime input validation and resource policies.
5. Run `pnpm api:bundle` and `pnpm api:generate`. Review and include both outputs.
6. Implement the client feature with the generated types and centralized client. Cover loading, empty, error and confirmed-success states.
7. Run unit, integration, runtime contract and applicable browser tests. Include invalid input, denied access and concurrency cases relevant to the operation. Run `pnpm api:check` and `pnpm api:diff <base-sha>`.
8. Exercise Swagger locally, record manual steps and expected results, update the chore to REVIEW, and stop for human approval.

## Manual Swagger check

Start the API using the root README's development setup. Open `http://127.0.0.1:3001/api/docs`, select **getLiveness**, and execute it. Expect HTTP 200 and `{"data":{"status":"ok"}}`. Open `/api/docs-json` and confirm the two health operations and three auth operations. The bundled candidate can be inspected locally at `generated/openapi.json`. Until application cutover, the running docs use the legacy 3.0.0 generator. After cutover, compare the served JSON with the 3.0.3 bundle. In production both documentation routes must continue returning 404 under the current access policy.

For auth mutations use the configured web origin and a disposable registration, as described in the M02-C02 review record. Swagger running on a different port cannot set the browser's Origin header to that web origin. A rejected mutation there should return 403. Use fictional example values for documentation and obtain fresh CSRF proofs through the real bootstrap operation during tests.

## Application migration pending approval

1. Load the bundled document in Nest at startup for development Swagger. Package it independently of the process working directory. Keep Swagger credential persistence disabled. Retain both documentation URLs and production access tests. Replace decorator-based discovery in the coverage check with an independent inventory of mounted business routes. Remove the legacy generator, JSON, and Swagger-only DTO decorations after checking all imports and CI consumers.
2. Complete the browser-safe `@folio/api-client` workspace package. `src/client.ts` wraps a pinned openapi-fetch instance parameterized by `src/generated/schema.ts`. `src/errors.ts` parses the shared error envelope including request IDs and field errors. `src/index.ts` exports the public transport and types. Migrate the auth hook and form type imports together. Preserve AbortSignal, same-origin cookie and CSRF handling, workspace-scoped query keys and identity-change cleanup. Retain the shared runtime validators in `packages/contracts`. Remove the legacy generated declaration only when all consumers have migrated.
3. Add a pinned OpenAPI 3.0 request/response validator to real HTTP integration tests. Validate success and error bodies, status codes, media types and required headers against the bundle. Exercise invalid requests through the application so its rejection and persisted state are tested. Include a deliberately mismatched response fixture to prove the validator fails. Verify route inventory coverage independently of the document served by Swagger.
4. Switch CI from transitional parity to runtime validation and route inventory in the same change. Run the existing auth, health, browser and production docs tests and reproduce both generated artifacts from a fresh checkout. Retire the legacy `pnpm openapi` command after callers migrate. Keep the prior Git revision available as the oasdiff baseline.
