import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { publicApiChanges } from "../scripts/public-compat.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(`../docs/openapi/public/v1/${name}`, import.meta.url), "utf8"));
const published = read("published.json");
const LEADS = "/public/api/v1/leads";

/** The changes found after `change` edited a copy of the published contract. */
const after = (change) => {
  const copy = structuredClone(published);
  change(copy, copy.components.schemas);
  return publicApiChanges(published, copy);
};

// TC-INT-011 AC-INT-026 BR-INT-016: v1 of the public API only gains things.
test("TC-INT-011 the current public contract only adds to the published one", () => {
  assert.deepEqual(publicApiChanges(published, read("generated/openapi.json")), []);
  assert.ok(Object.keys(published.paths).length >= 6);
});

test("TC-INT-011 AC-INT-026 every removal or change fails the check", () => {
  const cases = {
    "a path": (doc) => delete doc.paths[LEADS],
    "an operation": (doc) => delete doc.paths[LEADS].post,
    "an operation ID": (doc) => { doc.paths[LEADS].get.operationId = "publicFindLeads"; },
    "authentication": (doc) => { doc.components.securitySchemes.apiKey.scheme = "basic"; },
    "an operation's security": (doc) => { doc.paths[LEADS].get.security = []; },
    "a parameter": (doc) => doc.paths[LEADS].get.parameters.shift(),
    "a parameter made required": (doc) => { doc.paths[LEADS].get.parameters[0].required = true; },
    "a new required parameter": (doc) => doc.paths[LEADS].get.parameters.push({ name: "x", in: "query", required: true, schema: { type: "string" } }),
    "a smaller page": (doc) => { doc.paths[LEADS].get.parameters.find((p) => p.name === "limit").schema.maximum = 50; },
    "a response field": (_, schemas) => delete schemas.Lead.properties.email,
    "a response field that may be missing": (_, schemas) => { schemas.Lead.required = schemas.Lead.required.filter((name) => name !== "email"); },
    "a response field's type": (_, schemas) => { schemas.Lead.properties.version.type = "string"; },
    "a response field that becomes nullable": (_, schemas) => { schemas.Lead.properties.id.nullable = true; },
    "a new value where callers know them all": (_, schemas) => schemas.Lead.properties.status.enum.push("NURTURED"),
    "an input field": (_, schemas) => delete schemas.CreateLeadInput.properties.companyName,
    "an input field made required": (_, schemas) => schemas.CreateLeadInput.required.push("email"),
    "a new required input field": (_, schemas) => { schemas.CreateLeadInput.properties.region = { type: "string" }; schemas.CreateLeadInput.required.push("region"); },
    "a shorter input": (_, schemas) => { schemas.CreateLeadInput.properties.lastName.maxLength = 50; },
    "a nested error field": (_, schemas) => delete schemas.Error.properties.error.properties.requestId,
    "a status": (doc) => delete doc.paths[LEADS].post.responses["409"],
    "a response header": (doc) => delete doc.paths[LEADS].get.responses["200"].headers["X-Request-Id"],
  };
  for (const [name, change] of Object.entries(cases)) assert.notDeepEqual(after(change), [], name);
});

test("TC-INT-011 additions and wording pass the check", () => {
  const cases = {
    "a path": (doc) => { doc.paths["/public/api/v1/deals"] = doc.paths[LEADS]; },
    "an optional parameter": (doc) => doc.paths[LEADS].get.parameters.push({ name: "x", in: "query", required: false, schema: { type: "string" } }),
    "a response field": (_, schemas) => { schemas.Lead.properties.score = { type: "integer" }; schemas.Lead.required.push("score"); },
    "an optional input field": (_, schemas) => { schemas.CreateLeadInput.properties.note = { type: "string" }; },
    "an accepted value": (doc) => doc.paths[LEADS].get.parameters.find((p) => p.name === "sort").schema.enum.push("status"),
    "a description": (doc) => { doc.paths[LEADS].get.description = "Other words."; },
  };
  for (const [name, change] of Object.entries(cases)) assert.deepEqual(after(change), [], name);
});
