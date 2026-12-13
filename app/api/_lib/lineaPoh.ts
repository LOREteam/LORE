import { getAddress } from "viem";

export const DEFAULT_LINEA_POH_API_URL = "https://poh-api.linea.build/poh/v2";
export const DEFAULT_LINEA_POH_XP_MULTIPLIER = 1.25;
export const MIN_LINEA_POH_XP_MULTIPLIER = 1.0;
export const MAX_LINEA_POH_XP_MULTIPLIER = 2.0;

const DEFAULT_CACHE_TTL_MS = 15 * 60_000;
const FAILURE_CACHE_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 2_500;
const DEFAULT_MAX_CONCURRENCY = 6;
const DEFAULT_MAX_LOOKUPS = 10_000;
const MAX_CACHE_ENTRIES = 50_000;

export interface LineaPohConfig {
  enabled: boolean;
  apiBaseUrl: string | null;
  xpMultiplier: number;
  cacheTtlMs: number;
  timeoutMs: number;
  maxConcurrency: number;
}

export type LineaPohFetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Pick<Response, "ok" | "status" | "text">>;

interface PohCacheEntry {
  verified: boolean;
  expiresAt: number;
}

const pohCache = new Map<string, PohCacheEntry>();
const pohInflight = new Map<string, Promise<boolean>>();

function normalizeHttpsBaseUrl(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const hasUserInfo = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*@/i.test(trimmed);
    if (
      parsed.protocol !== "https:" ||
      hasUserInfo ||
      parsed.username ||
      parsed.password ||
      !parsed.hostname
    ) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function parseBoundedNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/**
 * Reads opt-in Linea Proof of Humanity (Verax / Sumsub PoH v2) configuration.
 * Disabled by default (`LINEA_POH_ENABLED` must be explicitly `"true"` or `"1"`)
 * so local/CI/Sepolia runs perform zero external HTTP requests.
 */
export function getLineaPohConfig(
  env: Record<string, string | undefined> = process.env,
): LineaPohConfig {
  const enabledRaw = env.LINEA_POH_ENABLED?.trim().toLowerCase() ?? "";
  const rawBaseUrl = env.LINEA_POH_API_URL?.trim() || DEFAULT_LINEA_POH_API_URL;
  const apiBaseUrl = normalizeHttpsBaseUrl(rawBaseUrl);
  const enabled = (enabledRaw === "true" || enabledRaw === "1") && apiBaseUrl !== null;

  return {
    enabled,
    apiBaseUrl,
    xpMultiplier: Number(
      parseBoundedNumber(
        env.LINEA_POH_XP_MULTIPLIER,
        DEFAULT_LINEA_POH_XP_MULTIPLIER,
        MIN_LINEA_POH_XP_MULTIPLIER,
        MAX_LINEA_POH_XP_MULTIPLIER,
      ).toFixed(2),
    ),
    cacheTtlMs: parseBoundedInt(env.LINEA_POH_CACHE_TTL_MS, DEFAULT_CACHE_TTL_MS, 60_000, 86_400_000),
    timeoutMs: parseBoundedInt(env.LINEA_POH_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 500, 10_000),
    maxConcurrency: parseBoundedInt(env.LINEA_POH_MAX_CONCURRENCY, DEFAULT_MAX_CONCURRENCY, 1, 16),
  };
}

/**
 * Parses Linea PoH v2 API payloads (`"true"`, `"false"`, JSON booleans, or `{ poh | verified | isHuman }`).
 * Returns `null` if the payload format is unrecognized so callers fail open cleanly.
 */
export function parseLineaPohResponse(rawBody: string): boolean | null {
  const trimmed = rawBody.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "boolean") return parsed;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      for (const key of ["poh", "verified", "isHuman", "status"] as const) {
        if (typeof record[key] === "boolean") return record[key] as boolean;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function writePohCache(cacheKey: string, verified: boolean, ttlMs: number, now: number) {
  if (pohCache.has(cacheKey)) {
    pohCache.delete(cacheKey);
  }
  pohCache.set(cacheKey, { verified, expiresAt: now + ttlMs });
  while (pohCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = pohCache.keys().next().value;
    if (oldestKey === undefined) break;
    pohCache.delete(oldestKey);
  }
}

export function clearLineaPohCache(): void {
  pohCache.clear();
  pohInflight.clear();
}

export async function checkLineaPohAddress(
  address: string,
  options: {
    config?: LineaPohConfig;
    fetchImpl?: LineaPohFetchFn;
    now?: number;
  } = {},
): Promise<boolean> {
  const config = options.config ?? getLineaPohConfig();
  if (!config.enabled || !config.apiBaseUrl) {
    return false;
  }

  let checksumAddress: `0x${string}`;
  try {
    checksumAddress = getAddress(address);
  } catch {
    return false;
  }

  const now = options.now ?? Date.now();
  const normalizedAddress = checksumAddress.toLowerCase();
  const cacheKey = `${config.apiBaseUrl}:${normalizedAddress}`;
  const cached = pohCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.verified;
  }

  const inflight = pohInflight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const fetchFn: LineaPohFetchFn = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchFn(`${config.apiBaseUrl}/${checksumAddress}`, {
        method: "GET",
        headers: { accept: "application/json, text/plain" },
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) {
        writePohCache(cacheKey, false, FAILURE_CACHE_TTL_MS, now);
        return false;
      }
      const text = await response.text();
      const parsed = parseLineaPohResponse(text);
      if (parsed === null) {
        writePohCache(cacheKey, false, FAILURE_CACHE_TTL_MS, now);
        return false;
      }
      writePohCache(cacheKey, parsed, config.cacheTtlMs, now);
      return parsed;
    } catch {
      // Fail-open when external Linea PoH API is unreachable or times out.
      writePohCache(cacheKey, false, FAILURE_CACHE_TTL_MS, now);
      return false;
    } finally {
      clearTimeout(timer);
    }
  })();

  pohInflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    if (pohInflight.get(cacheKey) === task) {
      pohInflight.delete(cacheKey);
    }
  }
}

export async function resolveLineaPohStatuses(
  addresses: readonly string[],
  options: {
    config?: LineaPohConfig;
    fetchImpl?: LineaPohFetchFn;
    now?: number;
    maxLookups?: number;
  } = {},
): Promise<Set<string>> {
  const verified = new Set<string>();
  const config = options.config ?? getLineaPohConfig();
  if (!config.enabled || !config.apiBaseUrl || addresses.length === 0) {
    return verified;
  }

  const maxLookups =
    options.maxLookups === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : Math.max(1, options.maxLookups ?? DEFAULT_MAX_LOOKUPS);
  const uniqueAddresses: string[] = [];
  const seen = new Set<string>();
  for (const raw of addresses) {
    try {
      const checksum = getAddress(raw);
      const lower = checksum.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      uniqueAddresses.push(checksum);
      if (uniqueAddresses.length >= maxLookups) break;
    } catch {
      // Ignore malformed addresses.
    }
  }

  if (uniqueAddresses.length === 0) return verified;

  let cursor = 0;
  const workerCount = Math.min(config.maxConcurrency, uniqueAddresses.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < uniqueAddresses.length) {
        const index = cursor;
        cursor += 1;
        const addr = uniqueAddresses[index]!;
        const isVerified = await checkLineaPohAddress(addr, options);
        if (isVerified) {
          verified.add(addr.toLowerCase());
        }
      }
    }),
  );

  return verified;
}
