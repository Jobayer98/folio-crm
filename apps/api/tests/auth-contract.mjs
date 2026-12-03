import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import requestValidation from "openapi-request-validator";
import responseValidation from "openapi-response-validator";
const bundle = JSON.parse(
  readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"),
);
function resolve(node) {
  if (Array.isArray(node)) return node.map(resolve);
  if (!node || typeof node !== "object") return node;
  if (node.$ref)
    return resolve(
      node.$ref
        .slice(2)
        .split("/")
        .reduce((value, key) => value[key], bundle),
    );
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value)]));
}
export function contractCalls(routes, api, headers, post) {
  const specs = new Map();
  for (const route of routes) {
    const op = resolve(bundle.paths[`/api/v1/auth/${route}`][route === "me" ? "get" : "post"]);
    specs.set(route, {
      op,
      request: new requestValidation.default(op),
      response: new responseValidation.default(op),
    });
  }
  if (specs.has("me")) assert.ok(specs.get("me").response.validateResponse(200, { data: {} }));
  async function call(route, status, body, jar = "", extra = {}, valid = true) {
    const config = specs.get(route);
    const requestHeaders = {
      ...headers,
      Cookie: [headers.Cookie, jar].filter(Boolean).join("; "),
      ...extra,
    };
    const requestError = config.request.validateRequest({
      body,
      headers: Object.fromEntries(Object.entries(requestHeaders).map(([k, v]) => [k.toLowerCase(), v])),
      query: {},
      params: {},
    });
    assert.equal(!requestError, valid, `request contract for ${route}`);
    const res =
      route === "me"
        ? await fetch(api + route, { headers: requestHeaders })
        : await post(route, body, requestHeaders);
    if (Array.isArray(status)) assert.ok(status.includes(res.status), route);
    else assert.equal(res.status, status, route);
    const spec = config.op.responses[res.status];
    assert.ok(spec);
    assert.equal(res.headers.get("cache-control"), "no-store");
    for (const name of Object.keys(spec.headers ?? {})) assert.ok(res.headers.has(name), name);
    if (spec.content) {
      assert.ok(spec.content[res.headers.get("content-type").split(";")[0]]);
      assert.equal(config.response.validateResponse(res.status, await res.clone().json()), undefined);
    } else assert.equal(await res.text(), "");
    return res;
  }
  return call;
}
