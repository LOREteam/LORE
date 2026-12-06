import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export type ClientIdentity = {
  key: string;
  weak: boolean;
};

const PROXY_SECRET_HEADER = "x-lore-proxy-secret";
const MIN_PROXY_SECRET_LENGTH = 32;
const MAX_PROXY_SECRET_LENGTH = 256;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function validIp(value: string | null | undefined) {
  const candidate = value?.trim();
  return candidate && candidate.length <= 64 && isIP(candidate) !== 0 ? candidate : null;
}

function secretsMatch(provided: string, expected: string) {
  const providedHash = createHash("sha256").update(provided).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

function normalizeProxySecret(value: string | null | undefined) {
  const secret = value?.trim();
  if (!secret || secret.length < MIN_PROXY_SECRET_LENGTH || secret.length > MAX_PROXY_SECRET_LENGTH) return null;
  return CONTROL_CHAR_RE.test(secret) ? null : secret;
}

function canTrustProxyHeaders(request: Request) {
  if (process.env.TRUST_PROXY_HEADERS !== "1") return false;
  const expected = normalizeProxySecret(process.env.TRUST_PROXY_SECRET);
  const provided = normalizeProxySecret(request.headers.get(PROXY_SECRET_HEADER));
  return Boolean(expected && provided && secretsMatch(provided, expected));
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::" || normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
    return true;
  }
  const v4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  if (isIP(v4) !== 4) return false;
  const parts = v4.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return false;
  const [a, b] = parts as [number, number, number, number];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function extractRightmostClientIpFromXff(value: string | null): string | null {
  if (!value) return null;
  const hops = value.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  if (hops.length === 0) return null;
  let lastValidPrivateIp: string | null = null;
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const candidate = validIp(hops[i]);
    if (!candidate) {
      return null;
    }
    if (!isPrivateOrReservedIp(candidate)) {
      return candidate;
    }
    if (!lastValidPrivateIp) {
      lastValidPrivateIp = candidate;
    }
  }
  return lastValidPrivateIp;
}

export function getClientIdentity(request: Request): ClientIdentity {
  if (canTrustProxyHeaders(request)) {
    const configuredHeader = process.env.TRUST_PROXY_IP_HEADER?.trim().toLowerCase() ?? "";
    if (configuredHeader === "cf-connecting-ip") {
      const cfIp = validIp(request.headers.get("cf-connecting-ip"));
      if (cfIp) return { key: `cf:${cfIp}`, weak: false };
    } else if (configuredHeader === "x-real-ip") {
      const realIp = validIp(request.headers.get("x-real-ip"));
      if (realIp) return { key: `real:${realIp}`, weak: false };
    } else if (configuredHeader === "x-forwarded-for") {
      const forwardedIp = extractRightmostClientIpFromXff(request.headers.get("x-forwarded-for"));
      if (forwardedIp) return { key: `xff:${forwardedIp}`, weak: false };
    } else {
      const cfConnectingIp = validIp(request.headers.get("cf-connecting-ip"));
      if (cfConnectingIp) return { key: `cf:${cfConnectingIp}`, weak: false };

      const realIp = validIp(request.headers.get("x-real-ip"));
      if (realIp) return { key: `real:${realIp}`, weak: false };

      const forwardedIp = extractRightmostClientIpFromXff(request.headers.get("x-forwarded-for"));
      if (forwardedIp) return { key: `xff:${forwardedIp}`, weak: false };
    }
  }

  const userAgent = request.headers.get("user-agent")?.slice(0, 120) ?? "unknown";
  const lang = request.headers.get("accept-language")?.slice(0, 64) ?? "";
  return { key: `anon:${userAgent}:${lang}`, weak: true };
}
