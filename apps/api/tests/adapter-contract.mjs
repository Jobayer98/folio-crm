import assert from "node:assert/strict";

/**
 * The port contract every provider adapter passes (Integrations §11, AC-INT-019). Run it against the fake adapter
 * and each real one, with fixtures the adapter's own tests provide:
 * `{ delivery: { raw, headers, secret }, verifyToken }`, each optional when the adapter has no such part.
 */
export async function checkAdapter(t, { descriptor, adapter, fixtures = {} }) {
  await t.test(`${descriptor.code}: descriptor`, () => {
    assert.match(descriptor.code, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(descriptor.code.length <= 50);
    assert.ok(descriptor.verification.notePath, "a verification note");
    assert.match(descriptor.verification.verifiedOn, /^\d{4}-\d{2}-\d{2}$/);
    for (const host of descriptor.allowedHosts) assert.match(host, /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/, host);
    for (const name of descriptor.appConfig) assert.match(name, /^[A-Z][A-Z0-9_]*$/, name);
    if (descriptor.authKind === "OAUTH2") assert.ok(adapter.authorizer, "an OAuth provider has an authorizer");
    if (descriptor.intake === "PER_APP") assert.ok(adapter.verifier && adapter.parser && descriptor.webhookSecretVar, "per-provider intake parts");
  });

  if (adapter.authorizer) {
    await t.test(`${descriptor.code}: authorizer`, async () => {
      const url = await adapter.authorizer.authorizationUrl({
        state: "state-123",
        codeChallenge: "challenge-456",
        redirectUri: "https://folio.example/api/v1/oauth/x/callback",
        scopes: descriptor.scopes,
      });
      assert.ok(url instanceof URL);
      assert.equal(url.protocol, "https:");
      const allowed = descriptor.allowedHosts.some((host) =>
        host.startsWith("*.") ? url.hostname.endsWith(host.slice(1)) && url.hostname.split(".").length === host.split(".").length : url.hostname === host,
      );
      assert.ok(allowed, `the consent page is on a declared host: ${url.hostname}`);
      const text = url.toString();
      assert.ok(text.includes("state-123"), "carries the state");
      assert.ok(text.includes(encodeURIComponent("https://folio.example/api/v1/oauth/x/callback")), "carries the fixed return address");
      if (adapter.authorizer.pkce) assert.ok(text.includes("challenge-456"), "carries the PKCE challenge");
    });
  }

  if (adapter.verifier && fixtures.delivery) {
    await t.test(`${descriptor.code}: verifier`, () => {
      const { raw, headers, secret } = fixtures.delivery;
      assert.equal(adapter.verifier.verify(raw, headers, [Buffer.from(secret)]), true, "a correctly signed delivery");
      const flipped = Buffer.from(raw);
      flipped[0] ^= 1;
      assert.equal(adapter.verifier.verify(flipped, headers, [Buffer.from(secret)]), false, "one changed byte");
      assert.equal(adapter.verifier.verify(raw, headers, [Buffer.from(`${secret}x`)]), false, "another secret");
      assert.equal(adapter.verifier.verify(raw, {}, [Buffer.from(secret)]), false, "no signature header");
      assert.equal(adapter.verifier.verify(raw, headers, []), false, "no secret");
      if (adapter.verifier.handshake) {
        assert.equal(adapter.verifier.handshake({}, fixtures.verifyToken ?? "token"), null, "an empty query is not a handshake");
      }
    });
  }

  if (adapter.parser && fixtures.delivery) {
    await t.test(`${descriptor.code}: parser`, () => {
      const notices = adapter.parser.notices(fixtures.delivery.raw);
      assert.ok(Array.isArray(notices) && notices.length > 0);
      for (const notice of notices) {
        assert.equal(notice.kind, "submission");
        for (const key of ["externalAccountId", "externalObjectId"]) {
          assert.equal(typeof notice[key], "string", key);
          assert.ok(notice[key].length >= 1 && notice[key].length <= 200, key);
        }
        assert.ok(!Number.isNaN(Date.parse(notice.occurredAt)), "occurredAt is a time");
        assert.ok(Buffer.byteLength(JSON.stringify(notice)) <= 262_144, "fits a ledger row");
      }
    });
  }
}
