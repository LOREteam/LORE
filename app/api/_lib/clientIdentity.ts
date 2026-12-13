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

function expandIpv6Groups(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  const zoneIdx = lower.indexOf("%");
  const clean = zoneIdx >= 0 ? lower.slice(0, zoneIdx) : lower;
  const doubleColonParts = clean.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.includes(".")) {
        if (i !== tokens.length - 1 || isIP(token) !== 4) return null;
        const octets = token.split(".").map((n) => Number.parseInt(n, 10));
        if (octets.length !== 4 || octets.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
        groups.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSide(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }
  const left = parseSide(doubleColonParts[0]!);
  const right = parseSide(doubleColonParts[1]!);
  if (!left || !right || left.length + right.length >= 8) return null;
  const fillCount = 8 - left.length - right.length;
  return [...left, ...Array.from({ length: fillCount }, () => 0), ...right];
}

function extractMappedIpv4FromIpv6(ip: string): string | null {
  const groups = expandIpv6Groups(ip);
  if (!groups) return null;
  // ::ffff:0:0/96 (both dotted ::ffff:a.b.c.d and hex ::ffff:XXXX:YYYY)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const hi = groups[6]!;
    const lo = groups[7]!;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

function normalizeClientIpKey(ip: string): string {
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version === 6) {
    const mappedV4 = extractMappedIpv4FromIpv6(ip);
    if (mappedV4) return mappedV4;
    const groups = expandIpv6Groups(ip);
    if (groups) {
      // Bucket IPv6 clients by /64 prefix to prevent trivial address-rotation bypass.
      return `${groups[0]!.toString(16)}:${groups[1]!.toString(16)}:${groups[2]!.toString(16)}:${groups[3]!.toString(16)}::/64`;
    }
  }
  return ip.toLowerCase();
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  const mappedV4 = isIP(normalized) === 6 ? extractMappedIpv4FromIpv6(normalized) : null;
  if (!mappedV4 && isIP(normalized) === 6) {
    const groups = expandIpv6Groups(normalized);
    if (!groups) return true;
    const isUnspecified = groups.every((g) => g === 0);
    const isLoopback = groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
    const isUniqueLocal = (groups[0]! & 0xfe00) === 0xfc00;
    const isLinkLocal = (groups[0]! & 0xffc0) === 0xfe80;
    if (isUnspecified || isLoopback || isUniqueLocal || isLinkLocal) return true;
    return false;
  }
  const v4 = mappedV4 ?? (normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized);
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
      if (cfIp) return { key: `cf:${normalizeClientIpKey(cfIp)}`, weak: false };
    } else if (configuredHeader === "x-real-ip") {
      const realIp = validIp(request.headers.get("x-real-ip"));
      if (realIp) return { key: `real:${normalizeClientIpKey(realIp)}`, weak: false };
    } else if (configuredHeader === "x-forwarded-for") {
      const forwardedIp = extractRightmostClientIpFromXff(request.headers.get("x-forwarded-for"));
      if (forwardedIp) return { key: `xff:${normalizeClientIpKey(forwardedIp)}`, weak: false };
    } else {
      // Do NOT auto-trust cf-connecting-ip when TRUST_PROXY_IP_HEADER is unset (T-22):
      // behind non-Cloudflare proxies, cf-connecting-ip is attacker-spoofable.
      // Prefer rightmost X-Forwarded-For (proxy-appended client IP) before X-Real-IP.
      const forwardedIp = extractRightmostClientIpFromXff(request.headers.get("x-forwarded-for"));
      if (forwardedIp) return { key: `xff:${normalizeClientIpKey(forwardedIp)}`, weak: false };

      const realIp = validIp(request.headers.get("x-real-ip"));
      if (realIp) return { key: `real:${normalizeClientIpKey(realIp)}`, weak: false };
    }
  }

  const userAgent = request.headers.get("user-agent")?.slice(0, 120) ?? "unknown";
  const lang = request.headers.get("accept-language")?.slice(0, 64) ?? "";
  return { key: `anon:${userAgent}:${lang}`, weak: true };
}
