import assert from "node:assert/strict";
import test from "node:test";
import {
  acquireCrossHostV10CanaryExecutionLease,
  consumeCrossHostV10PreviewConsent,
  parseCrossHostConsentEndpoint,
  parseCrossHostConsentStoreConfig,
  releaseCrossHostV10CanaryExecutionLease,
} from "./v10-preview-consent-remote.mjs";

const VALID_CONFIG = Object.freeze({
  url: "https://consent-ledger.upstash.io",
  token: "test-consent-bearer-token",
  keyPrefix: "lore:test-consent:v1",
});

const BINDING = Object.freeze({
  runId: "12345678-1234-4123-8123-123456789abc",
  previewSha256: "a".repeat(64),
  walletSetSha256: "b".repeat(64),
  canaryPlanSha256: "c".repeat(64),
  consentPlanSha256: "d".repeat(64),
});

function createInMemoryUpstashFetch({ onCommand } = {}) {
  const store = new Map();
  const fetchImpl = async (url, init) => {
    assert.equal(url, VALID_CONFIG.url);
    assert.equal(init.method, "POST");
    assert.equal(init.headers.Authorization, `Bearer ${VALID_CONFIG.token}`);
    const body = JSON.parse(init.body);
    assert.equal(body[0], "EVAL");
    const script = body[1];
    const keyCount = Number(body[2]);
    const keys = body.slice(3, 3 + keyCount);
    const args = body.slice(3 + keyCount);
    if (onCommand) {
      const override = onCommand({ script, keys, args, store });
      if (override !== undefined) return override;
    }

    let result;
    if (script.includes('redis.call("SET", KEYS[1], ARGV[1], "NX")')) {
      if (store.has(keys[0])) {
        result = 0;
      } else {
        store.set(keys[0], args[0]);
        result = 1;
      }
    } else if (script.includes('redis.call("GET", KEYS[1]) == ARGV[1]')) {
      if (store.get(keys[0]) === args[0]) {
        store.delete(keys[0]);
        result = 1;
      } else {
        result = 0;
      }
    } else if (script === 'return redis.call("GET", KEYS[1])') {
      result = store.get(keys[0]) ?? null;
    } else {
      throw new Error(`Unexpected Lua script: ${script}`);
    }
    return new Response(JSON.stringify({ result }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetchImpl, store };
}

test("parseCrossHostConsentEndpoint rejects insecure, local, private, or credentialed URLs", () => {
  assert.equal(
    parseCrossHostConsentEndpoint("https://consent-ledger.upstash.io/"),
    "https://consent-ledger.upstash.io",
  );
  for (const bad of [
    "",
    "http://consent-ledger.upstash.io",
    "https://user:pass@consent-ledger.upstash.io",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.0.0.5",
    "https://172.16.0.1",
    "https://192.168.1.20",
    "https://169.254.169.254",
    "https://ledger.local",
    "https://ledger.example",
  ]) {
    assert.throws(
      () => parseCrossHostConsentEndpoint(bad),
      (err) => err?.code === "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      `expected rejection for ${bad}`,
    );
  }
});

test("parseCrossHostConsentStoreConfig parses valid V10_CONSENT_* env and rejects invalid prefix", () => {
  const parsed = parseCrossHostConsentStoreConfig({
    V10_CONSENT_REDIS_REST_URL: "https://consent-ledger.upstash.io/",
    V10_CONSENT_REDIS_REST_TOKEN: "secret-token",
    V10_CONSENT_REDIS_KEY_PREFIX: "lore:v10:prod",
  });
  assert.deepEqual(parsed, {
    url: "https://consent-ledger.upstash.io",
    token: "secret-token",
    keyPrefix: "lore:v10:prod",
  });
  assert.throws(
    () => parseCrossHostConsentStoreConfig({
      UPSTASH_REDIS_REST_URL: "https://consent-ledger.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "secret-token",
      V10_CONSENT_REDIS_KEY_PREFIX: "bad key with spaces",
    }),
    (err) => err?.code === "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
  );
});

test("cross-host execution lease enforces mutual exclusion and owner-only release", async () => {
  const { fetchImpl, store } = createInMemoryUpstashFetch();
  const lease = await acquireCrossHostV10CanaryExecutionLease({
    config: VALID_CONFIG,
    binding: BINDING,
    now: new Date("2026-08-24T00:00:00.000Z"),
    fetchImpl,
  });
  assert.equal(lease.status, "acquired");
  assert.equal(lease.scope, "cross-host");
  assert.equal(store.size, 1);

  await assert.rejects(
    () => acquireCrossHostV10CanaryExecutionLease({
      config: VALID_CONFIG,
      binding: { ...BINDING, previewSha256: "e".repeat(64) },
      fetchImpl,
    }),
    (err) => err?.code === "V10_CANARY_EXECUTION_LEASE_HELD",
  );

  await assert.rejects(
    () => releaseCrossHostV10CanaryExecutionLease({ ...lease }, { fetchImpl }),
    (err) => err?.code === "V10_CANARY_EXECUTION_LEASE_NOT_OWNER",
  );

  const released = await releaseCrossHostV10CanaryExecutionLease(lease, { fetchImpl });
  assert.equal(released.status, "released");
  assert.equal(store.size, 0);

  await assert.rejects(
    () => releaseCrossHostV10CanaryExecutionLease(lease, { fetchImpl }),
    (err) => err?.code === "V10_CANARY_EXECUTION_LEASE_NOT_OWNER",
  );
});

test("cross-host lease release fails closed when remote payload is tampered", async () => {
  const { fetchImpl, store } = createInMemoryUpstashFetch();
  const lease = await acquireCrossHostV10CanaryExecutionLease({
    config: VALID_CONFIG,
    binding: BINDING,
    fetchImpl,
  });
  store.set(lease.key, "tampered-by-other-host");
  await assert.rejects(
    () => releaseCrossHostV10CanaryExecutionLease(lease, { fetchImpl }),
    (err) => err?.code === "V10_CANARY_EXECUTION_LEASE_RELEASE_FAILED",
  );
  assert.equal(store.get(lease.key), "tampered-by-other-host");
});

test("cross-host consent consumption is permanent, one-shot, and fails closed on tampering", async () => {
  const { fetchImpl, store } = createInMemoryUpstashFetch();
  const res = await consumeCrossHostV10PreviewConsent({
    config: VALID_CONFIG,
    binding: BINDING,
    now: new Date("2026-08-24T00:00:00.000Z"),
    fetchImpl,
  });
  assert.equal(res.status, "consumed");
  assert.equal(res.scope, "cross-host");
  assert.equal(store.size, 1);

  await assert.rejects(
    () => consumeCrossHostV10PreviewConsent({ config: VALID_CONFIG, binding: BINDING, fetchImpl }),
    (err) => err?.code === "V10_PREVIEW_CONSENT_ALREADY_CONSUMED",
  );

  const tampered = createInMemoryUpstashFetch({
    onCommand: ({ script }) => {
      if (script === 'return redis.call("GET", KEYS[1])') {
        return new Response(JSON.stringify({ result: "tampered-readback" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return undefined;
    },
  });
  await assert.rejects(
    () => consumeCrossHostV10PreviewConsent({
      config: VALID_CONFIG,
      binding: BINDING,
      fetchImpl: tampered.fetchImpl,
    }),
    (err) => err?.code === "V10_PREVIEW_CONSENT_PERSISTENCE_FAILED",
  );
});
