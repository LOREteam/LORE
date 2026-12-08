import { createHash, timingSafeEqual } from "node:crypto";
import { createPublicClient, fallback, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { GAME_ABI, RESOLVE_ABI } from "../../../config/abi";
import { getPreferredLineaRpcs } from "../../../config/publicConfig";
import { selectKeeperAgreementRpcUrls } from "../../../server/keeperSigningSafety";
import {
  acquireExpiringLock,
  releaseExpiringLock,
  reserveKeeperDailyBudget,
  type KeeperDailyBudgetReservationInput,
} from "../../../server/storage";
import {
  acquireExternalExpiringLock,
  hasPublicExternalRateLimitStore,
  releaseExternalExpiringLock,
  reserveExternalKeeperDailyBudget,
  requiresExternalSharedLock,
} from "../_lib/externalRateLimit";
import { APP_CHAIN, APP_NETWORK, CONTRACT_ADDRESS, SERVER_RPC_URLS } from "../_lib/dataBridge";
import { logRouteError } from "../_lib/routeError";

export const BOOTSTRAP_RESOLVE_ABI = RESOLVE_ABI;
export const BOOTSTRAP_GAME_ABI = GAME_ABI;

// Empty epochs advance on demand through the contract bet paths, so the keeper
// is reserved for funded epochs that remain stuck after their deadline.
export const RESOLVE_THROTTLE_MS = 5_000;
// The lock covers RPC failover, gas/fee estimation, signing, submission, and
// the bounded receipt wait. Keep it separate from the short polling throttle.
export const RESOLVE_OPERATION_LOCK_TTL_MS = 5 * 60 * 1000;
export const BOOTSTRAP_RPC_UNAVAILABLE_RETRY_MS = 12_000;
const RESOLVE_LOCK_PATH = "_internal/bootstrapResolveLock";
const MIN_BOOTSTRAP_RESOLVE_SECRET_LENGTH = 32;
const MAX_BOOTSTRAP_RESOLVE_SECRET_LENGTH = 256;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const BOOTSTRAP_SECRET_PEER_ENV_NAMES = [
  "HEALTH_DIAGNOSTICS_SECRET",
  "TRUST_PROXY_SECRET",
  "CHAT_AUTH_SECRET",
  "NEXTAUTH_SECRET",
  "ADMIN_AUTH_SECRET",
] as const;

let lastResolveAttemptAt = 0;

export function isLocalDevBootstrapRequest(_request: Request) {
  // Request URL/Host values are not an authentication boundary. A keeper key
  // therefore always requires BOOTSTRAP_RESOLVE_SECRET, including local dev.
  void _request;
  return false;
}

function isBootstrapKeeperKeyConfigured() {
  return Boolean(process.env.BOOTSTRAP_KEEPER_PRIVATE_KEY?.trim());
}

function normalizeBootstrapResolveSecret(value: string | null | undefined) {
  const secret = value?.trim();
  if (!secret) return null;
  if (
    secret.length < MIN_BOOTSTRAP_RESOLVE_SECRET_LENGTH ||
    secret.length > MAX_BOOTSTRAP_RESOLVE_SECRET_LENGTH ||
    CONTROL_CHAR_RE.test(secret)
  ) {
    return null;
  }
  return secret;
}

function isBootstrapResolveSecretPurposeSeparated(secret: string) {
  return BOOTSTRAP_SECRET_PEER_ENV_NAMES.every((name) => {
    const peerSecret = process.env[name]?.trim();
    return !peerSecret || peerSecret !== secret;
  });
}

export function getResolveNoopReason(message: string): string | null {
  const lower = message.toLowerCase();
  if (lower.includes("known transaction")) return "resolve_tx_known";
  if (lower.includes("nonce too low") || lower.includes("lower than the current nonce")) return "resolve_nonce_already_used";
  if (
    lower.includes("replacement transaction underpriced") ||
    lower.includes("transaction underpriced") ||
    lower.includes("replacement fee too low") ||
    lower.includes("fee too low to replace") ||
    lower.includes("could not replace existing tx")
  ) {
    return "resolve_fee_bump_needed";
  }
  if (lower.includes("alreadyresolved")) return "epoch_already_resolved";
  if (lower.includes("canonlyresolvecurrent") || lower.includes("unexpectedepoch")) return "epoch_no_longer_current";
  if (lower.includes("timernotended")) return "epoch_not_expired";
  if (lower.includes("revealblocknotreached")) return "reveal_block_not_reached";
  if (lower.includes("resolvealreadycommitted")) return "resolve_already_committed";
  if (lower.includes("revealwindowstillactive")) return "reveal_window_still_active";
  if (lower.includes("revealwindowexpired")) return "reveal_window_expired";
  if (lower.includes("resolvenotcommitted")) return "resolve_not_committed";
  if (lower.includes("solostandingepochcannotresolve")) return "solo_standing_paused";
  return null;
}

export function isRpcReadRetryableError(message: string) {
  const lower = message.toLowerCase();
  return (
    lower.includes("returned no data (\"0x\")") ||
    lower.includes("failed to fetch") ||
    lower.includes("fetch failed") ||
    lower.includes("network") ||
    lower.includes("timeout") ||
    lower.includes("etimedout") ||
    lower.includes("econnreset") ||
    lower.includes("econnrefused") ||
    lower.includes("keeper_rpc_disagreement") ||
    lower.includes("keeper_independent_rpc_required")
  );
}

export function createRpcClient(url: string) {
  return createPublicClient({
    chain: APP_CHAIN,
    transport: http(url, { timeout: 15_000, retryCount: 1 }),
  });
}

export function getBootstrapAgreementClients() {
  const rpcUrls = selectKeeperAgreementRpcUrls(SERVER_RPC_URLS);
  return {
    rpcUrls,
    clients: [createRpcClient(rpcUrls[0]), createRpcClient(rpcUrls[1])] as const,
  };
}

function isKnownReadOnlyLineaRpc(url: string) {
  if (APP_NETWORK !== "sepolia") return false;
  const normalized = url.toLowerCase();
  return (
    normalized.includes("linea-sepolia.drpc.org") ||
    normalized.includes("rpc.sepolia.linea.build")
  );
}

export function getBootstrapBroadcastRpcUrls() {
  const preferred = getPreferredLineaRpcs(process.env.KEEPER_RPC_URL, APP_NETWORK);
  const writable = preferred.filter((url) => !isKnownReadOnlyLineaRpc(url));
  return writable.length > 0 ? writable : preferred;
}

export function getBootstrapBroadcastClient() {
  const rpcUrls = getBootstrapBroadcastRpcUrls();
  return createPublicClient({
    chain: APP_CHAIN,
    transport: fallback(
      rpcUrls.map((url) => http(url, { timeout: 15_000, retryCount: 1 })),
    ),
  });
}

export async function acquireResolveLock(epoch: bigint) {
  // The keeper account is the serialized resource. A different epoch must not
  // bypass the lock while the previous submission/receipt path is still live.
  void epoch;
  if (requiresExternalSharedLock()) {
    try {
      return await acquireExternalExpiringLock(
        RESOLVE_LOCK_PATH,
        RESOLVE_OPERATION_LOCK_TTL_MS,
      );
    } catch (err) {
      logRouteError("api/bootstrap-resolve", err, {
        phase: "external-lock",
        fallback: "deny",
      });
      return false;
    }
  }

  try {
    return acquireExpiringLock(
      RESOLVE_LOCK_PATH,
      "keeper",
      RESOLVE_OPERATION_LOCK_TTL_MS,
    );
  } catch (err) {
    const production = process.env.NODE_ENV === "production";
    logRouteError("api/bootstrap-resolve", err, {
      phase: "sqlite-lock",
      fallback: production ? "deny" : "memory-throttle",
    });
    if (production) return false;
    const now = Date.now();
    if (now - lastResolveAttemptAt < RESOLVE_OPERATION_LOCK_TTL_MS) return false;
    lastResolveAttemptAt = now;
    return true;
  }
}

export async function releaseResolveLock() {
  lastResolveAttemptAt = 0;
  if (requiresExternalSharedLock()) {
    try {
      await releaseExternalExpiringLock(RESOLVE_LOCK_PATH);
    } catch (err) {
      logRouteError("api/bootstrap-resolve", err, {
        phase: "external-lock-release",
      });
    }
    return;
  }

  try {
    releaseExpiringLock(RESOLVE_LOCK_PATH, "keeper");
  } catch (err) {
    logRouteError("api/bootstrap-resolve", err, {
      phase: "sqlite-lock-release",
    });
  }
}

export function assertBootstrapKeeperBudgetReady() {
  if (requiresExternalSharedLock() && !hasPublicExternalRateLimitStore()) {
    throw new Error("bootstrap shared keeper budget store is unavailable");
  }
}

export async function reserveBootstrapKeeperDailyBudget(
  input: KeeperDailyBudgetReservationInput,
) {
  if (requiresExternalSharedLock()) {
    return reserveExternalKeeperDailyBudget(input);
  }
  return reserveKeeperDailyBudget(input);
}

export function getBootstrapKeeperAccount() {
  const privateKey = process.env.BOOTSTRAP_KEEPER_PRIVATE_KEY?.trim();
  if (!privateKey) return null;
  const normalized = privateKey.startsWith("0x") ? privateKey : `0x${privateKey}`;
  if (!/^0x[a-fA-F0-9]{64}$/.test(normalized)) {
    console.error("[bootstrap-resolve] Invalid private key format (expected 64 hex chars)");
    return null;
  }
  return privateKeyToAccount(normalized as `0x${string}`);
}

export function isAuthorizedBootstrapRequest(request: Request) {
  const secret = normalizeBootstrapResolveSecret(process.env.BOOTSTRAP_RESOLVE_SECRET);
  const provided = normalizeBootstrapResolveSecret(request.headers.get("x-bootstrap-resolve-secret"));
  if (!secret) {
    if (!isBootstrapKeeperKeyConfigured()) return true;
    return false;
  }
  if (!isBootstrapResolveSecretPurposeSeparated(secret)) return false;
  if (!provided) return false;
  const secretDigest = createHash("sha256").update(secret, "utf8").digest();
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  return timingSafeEqual(providedDigest, secretDigest);
}

export { APP_CHAIN, CONTRACT_ADDRESS };
