export interface LineaPriceSnapshot {
  usd: number;
  change24h: number | null;
  fetchedAt: number;
}

const PRICE_FRESH_TTL_MS = 60_000;
const PRICE_STALE_TTL_MS = 10 * 60_000;
const PRICE_FETCH_TIMEOUT_MS = 2_500;
const LINEA_MAINNET_TOKEN = "0x1789e0043623282D5DCc7F213d703C6D8BAfBB04";

let cachedPrice: LineaPriceSnapshot | null = null;
let inflightFetch: Promise<LineaPriceSnapshot | null> | null = null;

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchLineaPriceFromSources(): Promise<LineaPriceSnapshot | null> {
  // Primary: CoinGecko simple price
  const cg = (await fetchJsonWithTimeout(
    "https://api.coingecko.com/api/v3/simple/price?ids=linea&vs_currencies=usd&include_24hr_change=true",
    PRICE_FETCH_TIMEOUT_MS,
  )) as { linea?: { usd?: number; usd_24h_change?: number } } | null;

  if (cg?.linea && typeof cg.linea.usd === "number" && Number.isFinite(cg.linea.usd) && cg.linea.usd > 0) {
    return {
      usd: cg.linea.usd,
      change24h:
        typeof cg.linea.usd_24h_change === "number" && Number.isFinite(cg.linea.usd_24h_change)
          ? cg.linea.usd_24h_change
          : null,
      fetchedAt: Date.now(),
    };
  }

  // Fallback: DexScreener Linea token pairs (pick highest liquidity USD pair)
  const dex = (await fetchJsonWithTimeout(
    `https://api.dexscreener.com/latest/dex/tokens/${LINEA_MAINNET_TOKEN}`,
    PRICE_FETCH_TIMEOUT_MS,
  )) as {
    pairs?: Array<{
      priceUsd?: string;
      priceChange?: { h24?: number };
      liquidity?: { usd?: number };
    }>;
  } | null;

  if (Array.isArray(dex?.pairs) && dex.pairs.length > 0) {
    const best = dex.pairs
      .filter((pair) => {
        const p = Number.parseFloat(String(pair.priceUsd ?? ""));
        return Number.isFinite(p) && p > 0;
      })
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];

    if (best) {
      const usd = Number.parseFloat(String(best.priceUsd));
      const change = best.priceChange?.h24;
      return {
        usd,
        change24h: typeof change === "number" && Number.isFinite(change) ? change : null,
        fetchedAt: Date.now(),
      };
    }
  }

  return null;
}

function triggerPriceRefresh(): Promise<LineaPriceSnapshot | null> {
  if (inflightFetch) return inflightFetch;
  inflightFetch = fetchLineaPriceFromSources()
    .then((fresh) => {
      if (fresh) {
        cachedPrice = fresh;
      }
      return cachedPrice;
    })
    .finally(() => {
      inflightFetch = null;
    });
  return inflightFetch;
}

export async function getCachedLineaPrice(maxWaitMs = 1_200): Promise<LineaPriceSnapshot | null> {
  const now = Date.now();
  if (cachedPrice && now - cachedPrice.fetchedAt < PRICE_FRESH_TTL_MS) {
    return cachedPrice;
  }
  if (cachedPrice && now - cachedPrice.fetchedAt < PRICE_STALE_TTL_MS) {
    void triggerPriceRefresh();
    return cachedPrice;
  }

  const refreshPromise = triggerPriceRefresh();
  if (maxWaitMs <= 0) {
    return cachedPrice;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  return Promise.race([
    refreshPromise,
    new Promise<LineaPriceSnapshot | null>((resolve) => {
      timer = setTimeout(() => resolve(cachedPrice), maxWaitMs);
    }),
  ]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}
