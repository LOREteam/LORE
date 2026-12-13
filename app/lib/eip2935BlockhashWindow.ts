export const LEGACY_BLOCKHASH_WINDOW = 255n;
export const EIP2935_BLOCKHASH_WINDOW = 8_191n;
export const EIP2935_HISTORY_STORAGE_ADDRESS =
  "0x0000F90827F1C53a10cb7A02335B175320002935" as const;

export type BlockhashWindowProbeClient = {
  getCode?: (args: { address: `0x${string}` }) => Promise<string | undefined>;
  call?: (args: { to: `0x${string}`; data: `0x${string}` }) => Promise<{ data?: string }>;
};

const ACTIVE_WINDOW_CACHE_TTL_MS = 10 * 60_000;
const LEGACY_WINDOW_CACHE_TTL_MS = 2 * 60_000;
const ZERO_BYTES32_HEX = `0x${"0".repeat(64)}`;
const BYTES32_HEX_RE = /^0x[0-9a-f]{64}$/;

type WindowCacheEntry = {
  window: bigint;
  expiresAtMs: number;
};

const blockhashWindowCache = new Map<string, WindowCacheEntry>();

function encodeUint256WordHex(value: bigint): `0x${string}` {
  const safe = value < 0n ? 0n : value;
  return `0x${safe.toString(16).padStart(64, "0")}`;
}

function isNonEmptyBytecode(code: string | undefined): boolean {
  if (typeof code !== "string") return false;
  const trimmed = code.trim().toLowerCase();
  return trimmed.startsWith("0x") && trimmed.length > 2 && !/^0x0+$/.test(trimmed);
}

function isNonZeroBytes32Response(data: string | undefined): boolean {
  if (typeof data !== "string") return false;
  const trimmed = data.trim().toLowerCase();
  return BYTES32_HEX_RE.test(trimmed) && trimmed !== ZERO_BYTES32_HEX;
}

export function clearBlockhashWindowCache(): void {
  blockhashWindowCache.clear();
}

export async function resolveActiveBlockhashWindow(
  client: BlockhashWindowProbeClient | undefined,
  options?: { chainId?: number; targetBlock?: bigint; forceRefresh?: boolean },
): Promise<bigint> {
  if (!client || typeof client.getCode !== "function") {
    return LEGACY_BLOCKHASH_WINDOW;
  }

  const cacheKey = options?.chainId !== undefined ? String(options.chainId) : "default";
  const nowMs = Date.now();
  let detectedWindow: bigint | null = null;

  if (!options?.forceRefresh) {
    const cached = blockhashWindowCache.get(cacheKey);
    if (cached && nowMs < cached.expiresAtMs) {
      detectedWindow = cached.window;
    }
  }

  if (detectedWindow === null) {
    try {
      const code = await client.getCode({ address: EIP2935_HISTORY_STORAGE_ADDRESS });
      detectedWindow = isNonEmptyBytecode(code)
        ? EIP2935_BLOCKHASH_WINDOW
        : LEGACY_BLOCKHASH_WINDOW;
      const ttlMs =
        detectedWindow === EIP2935_BLOCKHASH_WINDOW
          ? ACTIVE_WINDOW_CACHE_TTL_MS
          : LEGACY_WINDOW_CACHE_TTL_MS;
      blockhashWindowCache.set(cacheKey, {
        window: detectedWindow,
        expiresAtMs: nowMs + ttlMs,
      });
    } catch {
      return LEGACY_BLOCKHASH_WINDOW;
    }
  }

  if (
    detectedWindow === EIP2935_BLOCKHASH_WINDOW &&
    options?.targetBlock !== undefined &&
    options.targetBlock >= 0n &&
    typeof client.call === "function"
  ) {
    try {
      const response = await client.call({
        to: EIP2935_HISTORY_STORAGE_ADDRESS,
        data: encodeUint256WordHex(options.targetBlock),
      });
      if (!isNonZeroBytes32Response(response?.data)) {
        return LEGACY_BLOCKHASH_WINDOW;
      }
    } catch {
      return LEGACY_BLOCKHASH_WINDOW;
    }
  }

  return detectedWindow;
}
