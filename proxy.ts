import { NextResponse, type NextRequest } from "next/server";

// API routes enforce their own per-route limits. Keep Proxy passive so chat
// polling and analytics refreshes do not hit an extra global throttle.
const isDev = process.env.NODE_ENV !== "production";

function parseConfiguredHttpsOrigins(rawValues: Array<string | undefined>): string[] {
  const origins = new Set<string>();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const candidate of raw.split(",")) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
          origins.add(`${parsed.protocol}//${parsed.host}`);
        }
      } catch {
        // Ignore malformed optional env values; runtime config validates required endpoints separately.
      }
    }
  }
  return [...origins];
}

const EXTRA_CONFIGURED_CONNECT_ORIGINS = parseConfiguredHttpsOrigins([
  process.env.NEXT_PUBLIC_LINEA_RPCS,
  process.env.NEXT_PUBLIC_LINEA_SEPOLIA_RPCS,
  process.env.NEXT_PUBLIC_SENTRY_DSN,
]);

const ALLOWED_CONNECT_SOURCES = [
  "'self'",
  "https://auth.privy.io",
  "https://*.privy.io",
  "https://*.rpc.privy.systems",
  "https://challenges.cloudflare.com",
  "https://rpc.linea.build",
  "wss://rpc.linea.build",
  "https://rpc.sepolia.linea.build",
  "wss://rpc.sepolia.linea.build",
  "https://*.linea.build",
  "wss://*.linea.build",
  "https://linea-rpc.publicnode.com",
  "https://linea-sepolia-rpc.publicnode.com",
  "https://*.publicnode.com",
  "wss://*.publicnode.com",
  "https://linea-sepolia.drpc.org",
  "https://*.drpc.org",
  "https://*.infura.io",
  "wss://*.infura.io",
  "https://*.alchemy.com",
  "wss://*.alchemy.com",
  "https://lineascan.build",
  "https://*.lineascan.build",
  "https://*.walletconnect.com",
  "wss://*.walletconnect.com",
  "https://*.walletconnect.org",
  "wss://*.walletconnect.org",
  "https://*.web3modal.org",
  "https://*.web3modal.com",
  "https://*.coinbase.com",
  "wss://*.walletlink.org",
  "https://*.metamask.io",
  "https://*.base.org",
  "https://*.sentry.io",
  "https://*.ingest.sentry.io",
  "https://*.ingest.us.sentry.io",
  "https://*.ingest.de.sentry.io",
  ...EXTRA_CONFIGURED_CONNECT_ORIGINS,
  ...(isDev
    ? ["http://localhost:*", "http://127.0.0.1:*", "ws://localhost:*", "ws://127.0.0.1:*"]
    : []),
].join(" ");

const ALLOWED_IMG_SOURCES = [
  "'self'",
  "data:",
  "blob:",
  "https://playlore.xyz",
  "https://auth.privy.io",
  "https://*.privy.io",
  "https://challenges.cloudflare.com",
  "https://lineascan.build",
  "https://*.lineascan.build",
  "https://*.walletconnect.com",
  "https://*.walletconnect.org",
  "https://*.web3modal.org",
  "https://*.web3modal.com",
  "https://*.coinbase.com",
  "https://*.metamask.io",
  "https://*.base.org",
].join(" ");

function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function buildContentSecurityPolicy(nonce: string) {
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${ALLOWED_IMG_SOURCES}`,
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    `connect-src ${ALLOWED_CONNECT_SOURCES}`,
    "frame-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    !isDev ? "upgrade-insecure-requests" : "",
  ].filter(Boolean).join("; ");
}

const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

function isCrossOriginEmbeddableAssetPath(pathname: string) {
  return pathname === "/opengraph-image" || pathname.startsWith("/opengraph-image/") || pathname === "/api/jackpots/og";
}

function applyCommonSecurityHeaders(
  response: NextResponse,
  contentSecurityPolicy: string,
  options?: { crossOriginEmbeddable?: boolean },
) {
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-DNS-Prefetch-Control", "off");
  response.headers.set("X-Permitted-Cross-Domain-Policies", "none");
  response.headers.set(
    "Cross-Origin-Resource-Policy",
    options?.crossOriginEmbeddable ? "cross-origin" : "same-site",
  );
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  response.headers.set("Origin-Agent-Cluster", "?1");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=()");
  if (!isDev) {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  }
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const crossOriginEmbeddable = isCrossOriginEmbeddableAssetPath(pathname);
  if (pathname.startsWith("/api/")) {
    return applyCommonSecurityHeaders(NextResponse.next(), API_CONTENT_SECURITY_POLICY, {
      crossOriginEmbeddable,
    });
  }

  const nonce = createNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  return applyCommonSecurityHeaders(response, contentSecurityPolicy, {
    crossOriginEmbeddable,
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|early-runtime\\.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff2)$).*)"],
};
