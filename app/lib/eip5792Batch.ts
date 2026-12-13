"use client";

import { toHex, type Address, type Hex } from "viem";
import { isUserRejection } from "./utils";

export interface Eip1193LikeProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const EIP5792_PROBE_TIMEOUT_MS = 10_000;
const EIP5792_SEND_CALLS_TIMEOUT_MS = 45_000;
const EIP5792_CAPABILITY_CACHE_TTL_MS = 120_000;
const EIP5792_CAPABILITY_CACHE_MAX_ENTRIES = 64;

let providerCapabilityCaches = new WeakMap<
  Eip1193LikeProvider,
  Map<string, { capabilities: unknown; expiresAt: number }>
>();

export function resetEip5792CapabilitiesCache(): void {
  providerCapabilityCaches = new WeakMap();
}

async function requestWithTimeout(
  provider: Eip1193LikeProvider,
  args: { method: string; params?: unknown[] },
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      provider.request(args),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`EIP-5792 RPC ${args.method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface AtomicBatchCall {
  to: Address;
  data: Hex;
  value?: bigint;
}

export interface Eip5792PaymasterServiceConfig {
  url: string;
  context?: Record<string, unknown>;
}

export type AtomicBatchResult =
  | { supported: false }
  | {
      supported: true;
      hash: Hex | null;
      batchId: string;
      status: "confirmed" | "pending";
      paymasterUsed?: boolean;
    };

function isSuccessfulReceiptStatus(status: unknown): boolean {
  if (status === 1 || status === 1n || status === true) return true;
  if (typeof status === "string") {
    const normalized = status.trim().toLowerCase();
    return normalized === "0x1" || normalized === "0x01" || normalized === "1" || normalized === "success";
  }
  return false;
}

function getChainCapabilitiesRecord(
  capabilities: unknown,
  chainIdHex: string,
): Record<string, unknown> | null {
  if (!capabilities || typeof capabilities !== "object") return null;
  const record = capabilities as Record<string, unknown>;
  const chainCaps = (record[chainIdHex] ?? record[chainIdHex.toLowerCase()] ?? record[chainIdHex.toUpperCase()]) as
    | Record<string, unknown>
    | undefined;
  return chainCaps && typeof chainCaps === "object" ? chainCaps : null;
}

function getAtomicCapabilityVersion(capabilities: unknown, chainIdHex: string): "2.0.0" | "1.0" | null {
  const chainCaps = getChainCapabilitiesRecord(capabilities, chainIdHex);
  if (!chainCaps) return null;
  const atomic = chainCaps.atomic as { status?: unknown } | undefined;
  if (atomic && (atomic.status === "supported" || atomic.status === "ready")) {
    return "2.0.0";
  }
  const legacyAtomicBatch = chainCaps.atomicBatch as { supported?: unknown } | undefined;
  return legacyAtomicBatch?.supported === true ? "1.0" : null;
}

export function supportsAtomicCapability(capabilities: unknown, chainIdHex: string): boolean {
  return getAtomicCapabilityVersion(capabilities, chainIdHex) !== null;
}

export function supportsPaymasterServiceCapability(capabilities: unknown, chainIdHex: string): boolean {
  const chainCaps = getChainCapabilitiesRecord(capabilities, chainIdHex);
  if (!chainCaps) return false;
  const paymaster = chainCaps.paymasterService as { supported?: unknown } | undefined;
  return paymaster?.supported === true;
}

function normalizePaymasterUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const hasUserInfo = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*@/i.test(trimmed);
    if (parsed.protocol !== "https:" || hasUserInfo || parsed.username || parsed.password || !parsed.hostname) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resolveConfiguredEip5792PaymasterService(envOverride?: {
  enabled?: string | null;
  url?: string | null;
}): Eip5792PaymasterServiceConfig | null {
  const enabledRaw =
    envOverride !== undefined
      ? envOverride.enabled
      : process.env.NEXT_PUBLIC_EIP5792_PAYMASTER_ENABLED;
  const normalizedEnabled = typeof enabledRaw === "string" ? enabledRaw.trim().toLowerCase() : "";
  if (normalizedEnabled !== "true" && normalizedEnabled !== "1") {
    return null;
  }
  const urlRaw =
    envOverride !== undefined
      ? envOverride.url
      : process.env.NEXT_PUBLIC_EIP5792_PAYMASTER_URL;
  const url = normalizePaymasterUrl(urlRaw);
  return url ? { url } : null;
}

export function buildApproveAndCallEip5792Calls({
  tokenAddress,
  approveData,
  targetAddress,
  actionData,
  actionValue,
}: {
  tokenAddress: Address;
  approveData: Hex;
  targetAddress: Address;
  actionData: Hex;
  actionValue?: bigint;
}): readonly [AtomicBatchCall, AtomicBatchCall] {
  return [
    { to: tokenAddress, data: approveData },
    {
      to: targetAddress,
      data: actionData,
      ...(actionValue !== undefined && actionValue > 0n ? { value: actionValue } : {}),
    },
  ];
}

export function getInjectedProvider(): Eip1193LikeProvider | null {
  if (typeof window === "undefined") return null;
  const eth = (window as unknown as { ethereum?: Eip1193LikeProvider }).ethereum;
  return eth && typeof eth.request === "function" ? eth : null;
}

async function isInjectedProviderAligned(
  provider: Eip1193LikeProvider,
  expectedFrom: Address,
  expectedChainId: number,
): Promise<boolean> {
  try {
    const [accountsRaw, chainIdRaw] = await Promise.all([
      requestWithTimeout(provider, { method: "eth_accounts" }, EIP5792_PROBE_TIMEOUT_MS),
      requestWithTimeout(provider, { method: "eth_chainId" }, EIP5792_PROBE_TIMEOUT_MS),
    ]);
    if (!Array.isArray(accountsRaw)) return false;
    const fromLower = expectedFrom.toLowerCase();
    const hasFrom = accountsRaw.some(
      (account) => typeof account === "string" && account.toLowerCase() === fromLower,
    );
    if (!hasFrom) return false;
    const activeChainId =
      typeof chainIdRaw === "number"
        ? chainIdRaw
        : typeof chainIdRaw === "string"
          ? Number(chainIdRaw)
          : Number.NaN;
    return activeChainId === expectedChainId;
  } catch {
    return false;
  }
}

/**
 * Opportunistic EIP-5792 (`wallet_sendCalls`) 1-click atomic batching for external wallets
 * that natively advertise atomic batch capability on the target chain (e.g. MetaMask / Rabby /
 * Coinbase Smart/Prague wallets). Fails safely back to `{ supported: false }` when unsupported.
 */
export async function trySendEip5792AtomicBatch({
  chainId,
  from,
  calls,
  provider,
  paymasterService,
  pollTimeoutMs = 45_000,
}: {
  chainId: number;
  from: Address;
  calls: readonly AtomicBatchCall[];
  provider?: Eip1193LikeProvider | null;
  paymasterService?: Eip5792PaymasterServiceConfig | null;
  pollTimeoutMs?: number;
}): Promise<AtomicBatchResult> {
  const usingInjectedProvider = provider === undefined;
  const activeProvider = usingInjectedProvider ? getInjectedProvider() : provider;
  if (!activeProvider || calls.length < 2) return { supported: false };

  // T-40: Always verify account & chain alignment for ANY EIP-1193 provider (explicit or injected).
  const aligned = await isInjectedProviderAligned(activeProvider, from, chainId);
  if (!aligned) return { supported: false };

  const chainIdHex = toHex(chainId);

  const cacheKey = `${chainId}:${from.toLowerCase()}`;
  const now = Date.now();
  let cacheForProvider = providerCapabilityCaches.get(activeProvider);
  let capabilities: unknown;
  const cached = cacheForProvider?.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    capabilities = cached.capabilities;
  } else {
    if (cached) cacheForProvider?.delete(cacheKey);
    try {
      capabilities = await requestWithTimeout(
        activeProvider,
        {
          method: "wallet_getCapabilities",
          params: [from, [chainIdHex]],
        },
        EIP5792_PROBE_TIMEOUT_MS,
      );
    } catch {
      return { supported: false };
    }
    if (!cacheForProvider) {
      cacheForProvider = new Map();
      providerCapabilityCaches.set(activeProvider, cacheForProvider);
    }
    if (cacheForProvider.size >= EIP5792_CAPABILITY_CACHE_MAX_ENTRIES) {
      const oldestKey = cacheForProvider.keys().next().value;
      if (oldestKey !== undefined) cacheForProvider.delete(oldestKey);
    }
    cacheForProvider.set(cacheKey, {
      capabilities,
      expiresAt: now + EIP5792_CAPABILITY_CACHE_TTL_MS,
    });
  }
  const atomicVersion = getAtomicCapabilityVersion(capabilities, chainIdHex);
  if (!atomicVersion) {
    return { supported: false };
  }

  const configuredPaymaster =
    paymasterService === undefined ? resolveConfiguredEip5792PaymasterService() : paymasterService;
  const validPaymasterUrl = configuredPaymaster ? normalizePaymasterUrl(configuredPaymaster.url) : null;
  const paymasterUsed = Boolean(
    validPaymasterUrl && supportsPaymasterServiceCapability(capabilities, chainIdHex),
  );

  const sendCallsPayload: Record<string, unknown> = {
    version: atomicVersion,
    chainId: chainIdHex,
    from,
    ...(atomicVersion === "2.0.0" ? { atomicRequired: true } : {}),
    calls: calls.map((call) => ({
      to: call.to,
      data: call.data,
      ...(call.value !== undefined && call.value > 0n ? { value: toHex(call.value) } : {}),
    })),
  };
  if (paymasterUsed && validPaymasterUrl) {
    sendCallsPayload.capabilities = {
      paymasterService: {
        url: validPaymasterUrl,
        ...(configuredPaymaster?.context ? { context: configuredPaymaster.context } : {}),
      },
    };
  }

  let sendResult: unknown;
  try {
    sendResult = await requestWithTimeout(
      activeProvider,
      {
        method: "wallet_sendCalls",
        params: [sendCallsPayload],
      },
      EIP5792_SEND_CALLS_TIMEOUT_MS,
    );
  } catch (error) {
    if (isUserRejection(error)) throw error;
    return { supported: false };
  }

  const batchId =
    typeof sendResult === "string"
      ? sendResult
      : sendResult && typeof sendResult === "object" && typeof (sendResult as { id?: unknown }).id === "string"
        ? (sendResult as { id: string }).id
        : null;
  if (!batchId) return { supported: false };

  const deadline = Date.now() + pollTimeoutMs;
  while (Date.now() < deadline) {
    try {
      const statusRaw = (await requestWithTimeout(
        activeProvider,
        {
          method: "wallet_getCallsStatus",
          params: [batchId],
        },
        EIP5792_PROBE_TIMEOUT_MS,
      )) as {
        status?: number | string;
        receipts?: Array<{ transactionHash?: string; status?: string | number }>;
      } | null;
      const status = statusRaw?.status;
      const isConfirmed = status === 200 || status === "CONFIRMED";
      const isFailed =
        status === 400 ||
        status === 500 ||
        status === 600 ||
        status === "FAILED" ||
        status === "REJECTED";
      if (isFailed) {
        throw new Error("Batched wallet transaction failed or was reverted.");
      }
      if (isConfirmed) {
        const receipts = Array.isArray(statusRaw?.receipts) ? statusRaw.receipts : [];
        if (receipts.length === 0) {
          throw new Error("Batched wallet transaction confirmed without receipts.");
        }
        const anyReceiptFailed = receipts.some((receipt) => !isSuccessfulReceiptStatus(receipt?.status));
        if (anyReceiptFailed) {
          throw new Error("Batched wallet transaction failed or was reverted.");
        }
        const lastReceipt = receipts[receipts.length - 1];
        const txHash =
          typeof lastReceipt?.transactionHash === "string" && TX_HASH_RE.test(lastReceipt.transactionHash)
            ? (lastReceipt.transactionHash as Hex)
            : null;
        if (!txHash) {
          throw new Error("Batched wallet transaction confirmed without a valid transaction hash.");
        }
        return { supported: true, hash: txHash, batchId, status: "confirmed", paymasterUsed };
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Batched wallet transaction")) {
        throw error;
      }
      // Transient polling error; retry until deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  return { supported: true, hash: null, batchId, status: "pending", paymasterUsed };
}
