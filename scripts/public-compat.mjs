import { isDeepStrictEqual } from "node:util";

// BR-INT-016: the public API only gains things. This compares a published contract with the current one and names every
// removal or change. It is stricter than a breaking-change check: what customers read as documented must stay.

const methods = ["get", "post", "put", "patch", "delete", "options", "head", "trace"];
const prose = new Set(["description", "summary", "example", "examples", "title", "externalDocs"]);

/** The document without references and prose, so that moving or rewording something is not a change. */
export function resolved(doc, node = doc, isMap = false) {
  if (Array.isArray(node)) return node.map((entry) => resolved(doc, entry));
  if (!node || typeof node !== "object") return node;
  if (typeof node.$ref === "string") return resolved(doc, node.$ref.slice(2).split("/").reduce((value, key) => value[key], doc));
  // Under `properties` the keys are field names, and a field may be called "description".
  return Object.fromEntries(
    Object.entries(node).filter(([key]) => isMap || !prose.has(key)).map(([key, value]) => [key, resolved(doc, value, !isMap && key === "properties")]),
  );
}

function compareSchema(at, before, after, direction, problems) {
  if (before === undefined && after === undefined) return;
  if (!before || !after || typeof before !== "object" || typeof after !== "object") {
    if (!isDeepStrictEqual(before, after)) problems.push(`${at}: changed`);
    return;
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [old, now] = [before[key], after[key]];
    if (key === "properties") {
      for (const [name, schema] of Object.entries(old ?? {})) {
        if (!now?.[name]) problems.push(`${at}.${name}: removed`);
        else compareSchema(`${at}.${name}`, schema, now[name], direction, problems);
      }
    } else if (key === "items") {
      compareSchema(`${at}[]`, old, now, direction, problems);
    } else if (key === "required") {
      const [was, is] = [old ?? [], now ?? []];
      for (const name of was.filter((entry) => !is.includes(entry))) problems.push(`${at}.${name}: no longer required`);
      for (const name of is.filter((entry) => !was.includes(entry))) {
        // A new response field may always be there; anything newly demanded of a caller breaks them.
        if (direction === "request" || before.properties?.[name]) problems.push(`${at}.${name}: newly required`);
      }
    } else if (key === "enum" && direction === "request" && Array.isArray(old) && Array.isArray(now)) {
      for (const value of old.filter((entry) => !now.includes(entry))) problems.push(`${at}: ${JSON.stringify(value)} is no longer accepted`);
    } else if (!isDeepStrictEqual(old, now)) {
      problems.push(`${at}: ${key} changed`);
    }
  }
}

function compareContent(at, before, after, direction, problems) {
  for (const [type, { schema }] of Object.entries(before ?? {})) {
    if (!after?.[type]) problems.push(`${at}: ${type} removed`);
    else compareSchema(at, schema, after[type].schema, direction, problems);
  }
}

/** Every removal or change from `published` to `current`; empty when the current contract only adds. */
export function publicApiChanges(published, current) {
  const [before, after] = [resolved(published), resolved(current)];
  const problems = [];
  if (!isDeepStrictEqual(before.components?.securitySchemes, after.components?.securitySchemes)) problems.push("Authentication changed");
  for (const [path, item] of Object.entries(before.paths)) {
    for (const method of methods.filter((name) => item[name])) {
      const at = `${method.toUpperCase()} ${path}`;
      const [old, now] = [item[method], after.paths[path]?.[method]];
      if (!now) {
        problems.push(`${at}: removed`);
        continue;
      }
      if (old.operationId !== now.operationId) problems.push(`${at}: operationId changed`);
      if (!isDeepStrictEqual(old.security ?? before.security, now.security ?? after.security)) problems.push(`${at}: security changed`);
      const same = (a) => (b) => a.name === b.name && a.in === b.in;
      for (const parameter of old.parameters ?? []) {
        const match = (now.parameters ?? []).find(same(parameter));
        const name = `${at} ${parameter.in} ${parameter.name}`;
        if (!match) problems.push(`${name}: removed`);
        else {
          if (Boolean(parameter.required) !== Boolean(match.required)) problems.push(`${name}: required changed`);
          compareSchema(name, parameter.schema, match.schema, "request", problems);
        }
      }
      for (const parameter of now.parameters ?? []) {
        if (parameter.required && !(old.parameters ?? []).some(same(parameter))) problems.push(`${at} ${parameter.in} ${parameter.name}: newly required`);
      }
      if (Boolean(old.requestBody?.required) !== Boolean(now.requestBody?.required)) problems.push(`${at} body: required changed`);
      compareContent(`${at} body`, old.requestBody?.content, now.requestBody?.content, "request", problems);
      for (const [status, response] of Object.entries(old.responses)) {
        const match = now.responses[status];
        if (!match) problems.push(`${at} ${status}: removed`);
        else {
          for (const header of Object.keys(response.headers ?? {})) if (!match.headers?.[header]) problems.push(`${at} ${status} header ${header}: removed`);
          compareContent(`${at} ${status}`, response.content, match.content, "response", problems);
        }
      }
    }
  }
  return problems;
}
