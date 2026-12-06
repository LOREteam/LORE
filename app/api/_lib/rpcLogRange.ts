export const DEFAULT_MIN_RPC_LOG_CHUNK_BLOCKS = 50n;

export function collectRpcErrorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  for (let depth = 0; depth < 6 && current != null; depth += 1) {
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    if (typeof current !== "object") {
      parts.push(String(current));
      break;
    }
    if (seen.has(current)) break;
    seen.add(current);
    for (const key of ["message", "shortMessage", "details"] as const) {
      const val = (current as Record<string, unknown>)[key];
      if (typeof val === "string" && val.length > 0) {
        parts.push(val);
      }
    }
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join(" ");
}

export function extractExplicitProviderMaxBlockRange(
  error: unknown,
  minBlocks = DEFAULT_MIN_RPC_LOG_CHUNK_BLOCKS,
): bigint | null {
  const combined = collectRpcErrorText(error);
  const match =
    combined.match(/\branges?\s+over\s+(\d+)\s+blocks\b/i) ??
    combined.match(/\bmax(?:imum)?\s+block\s+range[^0-9]{0,20}(\d+)\b/i) ??
    combined.match(/\bupto\s+a\s+(\d+)\s+block\s+range\b/i) ??
    combined.match(/\blimited\s+to\s+(\d+)\s+blocks?\b/i);
  if (!match) return null;
  const parsed = BigInt(match[1]);
  if (parsed <= 0n) return null;
  return parsed < minBlocks ? minBlocks : parsed;
}

export function isRpcLogRangeLimitError(error: unknown): boolean {
  if (extractExplicitProviderMaxBlockRange(error, 1n) !== null) {
    return true;
  }
  const message = collectRpcErrorText(error).toLowerCase();
  return (
    message.includes("more than 10000") ||
    message.includes("too many results") ||
    message.includes("block range") ||
    message.includes("max block") ||
    message.includes("too large") ||
    (message.includes("range") &&
      (message.includes("exceeds limit") ||
        message.includes("not supported") ||
        message.includes("too wide"))) ||
    message.includes("request exceeds defined limit") ||
    message.includes("exceeds the max")
  );
}

export function resolveReducedRpcLogChunk(input: {
  currentChunk: bigint;
  maxChunk: bigint;
  minChunk?: bigint;
  error: unknown;
}): { nextChunk: bigint; nextMaxChunk: bigint } | null {
  const minChunk = input.minChunk ?? DEFAULT_MIN_RPC_LOG_CHUNK_BLOCKS;
  if (!isRpcLogRangeLimitError(input.error) || input.currentChunk <= minChunk) {
    return null;
  }
  const explicitMax = extractExplicitProviderMaxBlockRange(input.error, minChunk);
  const nextMaxChunk =
    explicitMax !== null && explicitMax < input.maxChunk ? explicitMax : input.maxChunk;
  const candidate =
    explicitMax !== null && explicitMax < input.currentChunk
      ? explicitMax
      : input.currentChunk / 2n;
  const nextChunk = candidate < minChunk ? minChunk : candidate;
  return { nextChunk, nextMaxChunk };
}
