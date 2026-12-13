"use client";

import { toHex, type Address, type Hex } from "viem";
import { isUserRejection } from "./utils";

interface Eip1193LikeProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

export interface AtomicBatchCall {
  to: Address;
  data: Hex;
  value?: bigint;
}

export type AtomicBatchResult =
  | { supported: false }
  | { supported: true; hash: Hex | null; batchId: string; status: "confirmed" | "pending" };

function isSuccessfulReceiptStatus(status: unknown): boolean {
  if (status === 1 || status === 1n || status === true) return true;
  if (typeof status === "string") {
    const normalized = status.trim().toLowerCase();
    return normalized === "0x1" || normalized === "0x01" || normalized === "1" || normalized === "success";
  }
  return false;
}

function supportsAtomicCapability(capabilities: unknown, chainIdHex: string): boolean {
  if (!capabilities || typeof capabilities !== "object") return false;
  const record = capabilities as Record<string, unknown>;
  const chainCaps = (record[chainIdHex] ?? record[chainIdHex.toLowerCase()] ?? record[chainIdHex.toUpperCase()]) as
    | Record<string, unknown>
    | undefined;
  if (!chainCaps || typeof chainCaps !== "object") return false;
  const atomic = chainCaps.atomic as { status?: unknown } | undefined;
  if (atomic && (atomic.status === "supported" || atomic.status === "ready")) {
    return true;
  }
  const legacyAtomicBatch = chainCaps.atomicBatch as { supported?: unknown } | undefined;
  return legacyAtomicBatch?.supported === true;
}

function getInjectedProvider(): Eip1193LikeProvider | null {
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
      provider.request({ method: "eth_accounts" }),
      provider.request({ method: "eth_chainId" }),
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
  pollTimeoutMs = 45_000,
}: {
  chainId: number;
  from: Address;
  calls: readonly AtomicBatchCall[];
  provider?: Eip1193LikeProvider | null;
  pollTimeoutMs?: number;
}): Promise<AtomicBatchResult> {
  const usingInjectedProvider = provider === undefined;
  const activeProvider = usingInjectedProvider ? getInjectedProvider() : provider;
  if (!activeProvider || calls.length < 2) return { supported: false };

  // T-40: Always verify account & chain alignment for ANY EIP-1193 provider (explicit or injected).
  const aligned = await isInjectedProviderAligned(activeProvider, from, chainId);
  if (!aligned) return { supported: false };

  const chainIdHex = toHex(chainId);

  let capabilities: unknown;
  try {
    capabilities = await activeProvider.request({
      method: "wallet_getCapabilities",
      params: [from, [chainIdHex]],
    });
  } catch {
    return { supported: false };
  }
  if (!supportsAtomicCapability(capabilities, chainIdHex)) {
    return { supported: false };
  }

  let sendResult: unknown;
  try {
    sendResult = await activeProvider.request({
      method: "wallet_sendCalls",
      params: [
        {
          version: "2.0.0",
          chainId: chainIdHex,
          from,
          atomicRequired: true,
          calls: calls.map((call) => ({
            to: call.to,
            data: call.data,
            ...(call.value !== undefined && call.value > 0n ? { value: toHex(call.value) } : {}),
          })),
        },
      ],
    });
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
      const statusRaw = (await activeProvider.request({
        method: "wallet_getCallsStatus",
        params: [batchId],
      })) as {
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
        return { supported: true, hash: txHash, batchId, status: "confirmed" };
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Batched wallet transaction")) {
        throw error;
      }
      // Transient polling error; retry until deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  return { supported: true, hash: null, batchId, status: "pending" };
}
