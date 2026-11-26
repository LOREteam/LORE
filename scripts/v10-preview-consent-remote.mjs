import { randomUUID } from "node:crypto";
import { validateV10PreviewConsentBinding } from "./v10-preview-consent-store.mjs";

const KEY_PREFIX_RE = /^[a-z0-9:_-]{3,48}$/i;
const DEFAULT_KEY_PREFIX = "lore:v10-preview-consent:v1";
const DEFAULT_TIMEOUT_MS = 8_000;

const ACQUIRE_LEASE_LUA =
  'if redis.call("SET", KEYS[1], ARGV[1], "NX") then return 1 else return 0 end';
const RELEASE_LEASE_LUA =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';
const CONSUME_CONSENT_LUA =
  'if redis.call("SET", KEYS[1], ARGV[1], "NX") then return 1 else return 0 end';
const VERIFY_VALUE_LUA = 'return redis.call("GET", KEYS[1])';

const ACTIVE_REMOTE_LEASES = new WeakMap();

function remoteStoreError(code, message, cause) {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.code = code;
  return error;
}

function isDisallowedIpv4Host(host) {
  return (
    /^0\./.test(host) ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^192\.0\.2\./.test(host) ||
    /^198\.(1[89])\./.test(host) ||
    /^198\.51\.100\./.test(host) ||
    /^203\.0\.113\./.test(host)
  );
}

function isDisallowedIpv4MappedIpv6Host(host) {
  const match = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (!match) return false;
  const high = Number.parseInt(match[1], 16);
  const low = Number.parseInt(match[2], 16);
  const mappedIpv4 = `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
  return isDisallowedIpv4Host(mappedIpv4);
}

function isDisallowedRemoteHost(host) {
  return (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host === "127.0.0.1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".example") ||
    host.endsWith(".test") ||
    host.endsWith(".invalid") ||
    isDisallowedIpv4Host(host) ||
    isDisallowedIpv4MappedIpv6Host(host) ||
    /^f[cd][0-9a-f]*:/i.test(host) ||
    /^fe[89ab][0-9a-f]*:/i.test(host) ||
    /^2001:db8:/i.test(host)
  );
}

export function parseCrossHostConsentEndpoint(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent endpoint URL is missing",
    );
  }
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch (error) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent endpoint URL is invalid",
      error,
    );
  }
  if (parsed.protocol !== "https:") {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent endpoint must use https://",
    );
  }
  if (parsed.username || parsed.password) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent endpoint must not embed credentials",
    );
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  if ((!host.includes(".") && !host.includes(":")) || isDisallowedRemoteHost(host)) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent endpoint host must be a public non-reserved hostname",
    );
  }
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}

export function parseCrossHostConsentStoreConfig(env = process.env) {
  const rawUrl = env?.V10_CONSENT_REDIS_REST_URL ?? env?.UPSTASH_REDIS_REST_URL ?? "";
  const rawToken = env?.V10_CONSENT_REDIS_REST_TOKEN ?? env?.UPSTASH_REDIS_REST_TOKEN ?? "";
  const rawPrefix = env?.V10_CONSENT_REDIS_KEY_PREFIX ?? DEFAULT_KEY_PREFIX;

  const url = parseCrossHostConsentEndpoint(rawUrl);
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent bearer token is missing",
    );
  }
  const keyPrefix = typeof rawPrefix === "string" ? rawPrefix.trim() : DEFAULT_KEY_PREFIX;
  if (!KEY_PREFIX_RE.test(keyPrefix)) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
      "Cross-host consent keyPrefix is invalid",
    );
  }
  return Object.freeze({ url, token, keyPrefix });
}

async function executeUpstashLua({
  config,
  script,
  keys,
  args,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (typeof fetchImpl !== "function") {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_UNAVAILABLE",
      "Fetch transport is unavailable for cross-host consent ledger",
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["EVAL", script, String(keys.length), ...keys, ...args]),
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_UNAVAILABLE",
      "Cross-host consent ledger request failed",
      error,
    );
  } finally {
    clearTimeout(timer);
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_INVALID_RESPONSE",
      `Cross-host consent ledger returned non-JSON response (HTTP ${response.status})`,
      error,
    );
  }
  if (!response.ok || !body || typeof body !== "object" || typeof body.error === "string") {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_REMOTE_UNAVAILABLE",
      `Cross-host consent ledger rejected request (HTTP ${response.status})`,
    );
  }
  return body.result;
}

function normalizeConfig(config) {
  return Object.freeze({
    url: parseCrossHostConsentEndpoint(config?.url),
    token: typeof config?.token === "string" && config.token.trim()
      ? config.token.trim()
      : (() => {
          throw remoteStoreError(
            "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
            "Cross-host consent bearer token is missing",
          );
        })(),
    keyPrefix: KEY_PREFIX_RE.test(config?.keyPrefix ?? DEFAULT_KEY_PREFIX)
      ? (config?.keyPrefix ?? DEFAULT_KEY_PREFIX).trim()
      : (() => {
          throw remoteStoreError(
            "V10_PREVIEW_CONSENT_REMOTE_CONFIG_INVALID",
            "Cross-host consent keyPrefix is invalid",
          );
        })(),
  });
}

/**
 * Acquires an exclusive cross-host V10 canary execution lease via Upstash Redis REST Lua.
 * Deliberately sets no TTL: a crash leaves the remote lease held until operator inspection.
 */
export async function acquireCrossHostV10CanaryExecutionLease({
  config,
  binding,
  now = new Date(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedConfig = normalizeConfig(config);
  const normalizedBinding = validateV10PreviewConsentBinding(binding);
  const acquiredAt = new Date(now).toISOString();
  const leaseKey = `${normalizedConfig.keyPrefix}:lease:active-v10-canary`;
  const payload = JSON.stringify({
    schema: 1,
    scope: "cross-host",
    kind: "active-v10-canary",
    leaseToken: randomUUID(),
    ...normalizedBinding,
    acquiredAt,
  });

  const acquired = await executeUpstashLua({
    config: normalizedConfig,
    script: ACQUIRE_LEASE_LUA,
    keys: [leaseKey],
    args: [payload],
    fetchImpl,
  });
  if (acquired !== 1 && acquired !== "1") {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_HELD",
      "Another cross-host V10 canary execution lease is already active",
    );
  }

  let verified;
  try {
    verified = await executeUpstashLua({
      config: normalizedConfig,
      script: VERIFY_VALUE_LUA,
      keys: [leaseKey],
      args: [],
      fetchImpl,
    });
  } catch (error) {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_PERSISTENCE_FAILED",
      "Cross-host execution lease verification failed; remote lease remains reserved",
      error,
    );
  }
  if (verified !== payload) {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_PERSISTENCE_FAILED",
      "Cross-host execution lease payload mismatched on verification; remote lease remains reserved",
    );
  }

  const lease = Object.freeze({
    status: "acquired",
    scope: "cross-host",
    runId: normalizedBinding.runId,
    key: leaseKey,
  });
  ACTIVE_REMOTE_LEASES.set(lease, {
    config: normalizedConfig,
    leaseKey,
    payload,
  });
  return lease;
}

export async function releaseCrossHostV10CanaryExecutionLease(
  lease,
  { fetchImpl = globalThis.fetch } = {},
) {
  const state = lease && typeof lease === "object" ? ACTIVE_REMOTE_LEASES.get(lease) : undefined;
  if (!state) {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_NOT_OWNER",
      "Cross-host V10 canary execution lease can only be released by its acquiring owner",
    );
  }
  let released;
  try {
    released = await executeUpstashLua({
      config: state.config,
      script: RELEASE_LEASE_LUA,
      keys: [state.leaseKey],
      args: [state.payload],
      fetchImpl,
    });
  } catch (error) {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_RELEASE_FAILED",
      "Cross-host V10 canary execution lease release request failed",
      error,
    );
  }
  if (released !== 1 && released !== "1") {
    throw remoteStoreError(
      "V10_CANARY_EXECUTION_LEASE_RELEASE_FAILED",
      "Cross-host V10 canary execution lease was altered or missing on release",
    );
  }
  ACTIVE_REMOTE_LEASES.delete(lease);
  return Object.freeze({
    status: "released",
    scope: "cross-host",
    runId: lease.runId,
    key: state.leaseKey,
  });
}

/**
 * Permanently consumes a V10 Preview consent identity across hosts using atomic SET NX (no TTL).
 */
export async function consumeCrossHostV10PreviewConsent({
  config,
  binding,
  now = new Date(),
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedConfig = normalizeConfig(config);
  const normalizedBinding = validateV10PreviewConsentBinding(binding);
  const consumedAt = new Date(now).toISOString();
  const tombstoneKey = `${normalizedConfig.keyPrefix}:tombstone:${normalizedBinding.runId}`;
  const payload = JSON.stringify({
    schema: 1,
    scope: "cross-host",
    ...normalizedBinding,
    consumedAt,
  });

  const consumed = await executeUpstashLua({
    config: normalizedConfig,
    script: CONSUME_CONSENT_LUA,
    keys: [tombstoneKey],
    args: [payload],
    fetchImpl,
  });
  if (consumed !== 1 && consumed !== "1") {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_ALREADY_CONSUMED",
      "Cross-host V10 Preview consent is already consumed or reserved",
    );
  }

  let verified;
  try {
    verified = await executeUpstashLua({
      config: normalizedConfig,
      script: VERIFY_VALUE_LUA,
      keys: [tombstoneKey],
      args: [],
      fetchImpl,
    });
  } catch (error) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_PERSISTENCE_FAILED",
      "Cross-host V10 Preview consent verification failed; runId remains consumed",
      error,
    );
  }
  if (verified !== payload) {
    throw remoteStoreError(
      "V10_PREVIEW_CONSENT_PERSISTENCE_FAILED",
      "Cross-host V10 Preview consent tombstone mismatched on verification; runId remains consumed",
    );
  }

  return Object.freeze({
    status: "consumed",
    scope: "cross-host",
    runId: normalizedBinding.runId,
    key: tombstoneKey,
  });
}
