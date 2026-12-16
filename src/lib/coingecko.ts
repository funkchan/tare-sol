import "server-only";
import { z } from "zod";

export type MarketSnapshot = {
  source: "live" | "demo";
  stale?: boolean;
  tokenPriceUsd: number;
  twapPriceUsd: number;
  spotVsTwapDriftBps: number;
  poolLiquidityUsd: number;
  poolAddress: string | null;
  poolName: string | null;
  candleCount: number;
  observedAt: string;
  dataAsOf: string;
  warning?: string;
};

const poolSchema = z.object({
  data: z.array(z.object({
    attributes: z.object({
      address: z.string(),
      name: z.string().optional(),
      reserve_in_usd: z.string().nullable(),
      volume_usd: z.object({ h24: z.string().nullable().optional() }).nullable().optional(),
      base_token_price_usd: z.string().nullable(),
      quote_token_price_usd: z.string().nullable(),
    }),
    relationships: z.object({
      base_token: z.object({ data: z.object({ id: z.string() }) }),
      quote_token: z.object({ data: z.object({ id: z.string() }) }),
    }),
  })),
});
const ohlcvSchema = z.object({
  data: z.object({ attributes: z.object({
    ohlcv_list: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()])),
  }) }),
});
const PREFERRED_QUOTE_MINTS = new Map([
  ["solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "USDC"],
  ["solana_Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USDT"],
  ["solana_So11111111111111111111111111111111111111112", "SOL"],
]);
const TOKEN_SYMBOLS = new Map([
  ["So11111111111111111111111111111111111111112", "SOL"],
  ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", "JUP"],
  ["jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", "JTO"],
  ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "BONK"],
  ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "USDC"],
]);
type ApiTier = "demo" | "pro";
type CachedSnapshot = { snapshot: MarketSnapshot; cachedAt: number };
const apiTier: { value: ApiTier | null } = { value: null };
const lastGood = new Map<string, CachedSnapshot>();
const inFlight = new Map<string, Promise<MarketSnapshot>>();
const FRESH_CACHE_TTL_MS = 60_000;
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHED_MINTS = 100;
const REQUEST_BUDGET_MS = 12_000;

function configuredTier(): ApiTier | null {
  const plan = process.env.COINGECKO_PLAN;
  if (plan === undefined || plan === "") return null;
  if (plan === "demo" || plan === "pro") return plan;
  throw new Error("COINGECKO_PLAN must be either demo or pro");
}

function waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delay);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("CoinGecko request timed out"));
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelay(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  const delayMs = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(header) - Date.now();
  return Math.min(2000, Math.max(0, Number.isFinite(delayMs) ? delayMs : 0));
}

export function calculateHourlyTwap(candles: number[][], lastCompleteHour: number): number {
  const closes = new Map<number, number>();
  for (const candle of candles) {
    const [timestamp, , , , close] = candle;
    const age = (lastCompleteHour - timestamp) / 3600;
    if (!Number.isInteger(age) || age < 0 || age >= 24 || !Number.isFinite(close) || close <= 0) continue;
    if (closes.has(timestamp)) throw new Error("Hourly candles contain duplicate timestamps");
    closes.set(timestamp, close);
  }
  if (closes.size < 18) throw new Error("Expected at least 18 complete hourly candles");
  return [...closes.values()].reduce((sum, close) => sum + close, 0) / closes.size;
}

export function spotVsTwapDriftBps(spot: number, twap: number): number {
  if (!Number.isFinite(spot) || !Number.isFinite(twap) || spot <= 0 || twap <= 0) throw new Error("Invalid spot or TWAP price");
  return (spot / twap - 1) * 10_000;
}

async function getJson(path: string, signal: AbortSignal): Promise<unknown> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not configured");
  const explicitTier = configuredTier();
  const firstTier = explicitTier ?? apiTier.value ?? "demo";
  const requestTier = (tier: ApiTier) => fetch(
    `https://${tier === "pro" ? "pro-api.coingecko.com" : "api.coingecko.com"}/api/v3${path}`,
    {
      headers: { [tier === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: key },
      signal,
    },
  );
  const getResponse = async (tier: ApiTier) => {
    let response = await requestTier(tier);
    if (response.status === 429) {
      const delay = retryDelay(response);
      if (delay !== null) {
        await waitForRetry(delay, signal);
        response = await requestTier(tier);
      }
    }
    return response;
  };
  let response = await getResponse(firstTier);
  let responseTier = firstTier;
  if (response.status === 400 || response.status === 401) {
    const alternateTier: ApiTier = firstTier === "pro" ? "demo" : "pro";
    const fallback = await getResponse(alternateTier);
    if (fallback.ok) {
      response = fallback;
      responseTier = alternateTier;
    }
  }
  if (!response.ok) throw new Error(`CoinGecko request failed (${response.status})`);
  const data = await response.json();
  apiTier.value = responseTier;
  return data;
}

async function fetchMarketSnapshot(mint: string, signal: AbortSignal): Promise<MarketSnapshot> {
  const allPools: z.infer<typeof poolSchema>["data"] = [];
  let pageWarning: string | undefined;
  for (let page = 1; page <= 2; page++) {
    try {
      const data = poolSchema.parse(await getJson(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=${page}`, signal));
      allPools.push(...data.data);
      if (data.data.length < 20) break;
    } catch (error) {
      if (allPools.length === 0) throw error;
      pageWarning = "CoinGecko pool pagination was partial; only successful pool pages were considered.";
      break;
    }
  }
  const parsedPools = allPools.flatMap((pool) => {
    const liquidity = Number(pool.attributes.reserve_in_usd);
    const volume = Number(pool.attributes.volume_usd?.h24);
    const baseTokenId = pool.relationships.base_token.data.id;
    const quoteTokenId = pool.relationships.quote_token.data.id;
    const base = baseTokenId === `solana_${mint}`;
    const quote = pool.relationships.quote_token.data.id === `solana_${mint}`;
    const price = Number(base ? pool.attributes.base_token_price_usd : quote ? pool.attributes.quote_token_price_usd : null);
    const poolNameParts = (pool.attributes.name ?? "").split("/").map((part) => part.trim());
    const baseName = (poolNameParts[0] ?? "").toUpperCase();
    const quoteName = (poolNameParts.at(-1) ?? "").toUpperCase();
    const quoteSymbol = PREFERRED_QUOTE_MINTS.get(quoteTokenId) ?? quoteName;
    const requestedSymbol = TOKEN_SYMBOLS.get(mint);
    const requestedAssetIsBase = base || Boolean(requestedSymbol && baseName.includes(requestedSymbol));
    const quotePriority = quoteTokenId === `solana_${mint}` || quoteSymbol === requestedSymbol ? 0
      : quoteSymbol === "USDC" || quoteSymbol === "USDT" || quoteSymbol === "USD" ? 2
        : quoteSymbol === "SOL" ? 1 : 0;
    return Number.isFinite(liquidity) && liquidity > 0 && Number.isFinite(volume) && volume > 0 && Number.isFinite(price) && price > 0
      ? [{ address: pool.attributes.address, name: pool.attributes.name ?? pool.attributes.address, liquidity, price, quotePriority, requestedAssetIsBase }] : [];
  });
  const strongestLiquidity = Math.max(...parsedPools.map((pool) => pool.liquidity));
  const pools = parsedPools.map((pool) => ({
    ...pool,
    quotePriority: pool.liquidity >= strongestLiquidity * 0.5 ? pool.quotePriority : 0,
    requestedBasePriority: pool.requestedAssetIsBase ? 1 : 0,
  })).sort((a, b) => b.quotePriority - a.quotePriority || b.requestedBasePriority - a.requestedBasePriority || b.liquidity - a.liquidity);
  const candidates = pools.slice(0, 5);
  if (!candidates.length) throw new Error("No liquid, nonzero-volume pool in CoinGecko's top pools");
  const lastCompleteHour = Math.floor(Date.now() / 3_600_000) * 3600 - 3600;
  let lastError: unknown;
  for (const pool of candidates) {
    try {
      const params = new URLSearchParams({
        aggregate: "1", limit: "24", currency: "usd", token: mint,
        include_empty_intervals: "true", before_timestamp: String(lastCompleteHour + 3599),
      });
      const candles = ohlcvSchema.parse(await getJson(`/onchain/networks/solana/pools/${encodeURIComponent(pool.address)}/ohlcv/hour?${params}`, signal));
      const usable = candles.data.attributes.ohlcv_list.filter(([timestamp, , , , close]) => {
        const age = (lastCompleteHour - timestamp) / 3600;
        return Number.isInteger(age) && age >= 0 && age < 24 && Number.isFinite(close) && close > 0;
      });
      const timestamps = new Set(usable.map(([timestamp]) => timestamp));
      const newestClose = Math.max(...timestamps);
      const dataAsOf = new Date(newestClose * 1000).toISOString();
      if (!Number.isFinite(newestClose) || Date.now() - newestClose * 1000 > 2 * 60 * 60_000) {
        throw new Error("Newest hourly close is more than two hours old");
      }
      const candleCount = timestamps.size;
      const twap = calculateHourlyTwap(usable, lastCompleteHour);
      return {
        source: "live", tokenPriceUsd: pool.price, twapPriceUsd: twap,
        spotVsTwapDriftBps: spotVsTwapDriftBps(pool.price, twap),
        poolLiquidityUsd: pool.liquidity, poolAddress: pool.address, poolName: pool.name,
        candleCount, observedAt: new Date().toISOString(), dataAsOf,
        ...(pageWarning ? { warning: pageWarning } : {}),
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(lastError instanceof Error ? `No top pool had at least 18 usable hourly candles: ${lastError.message}` : "No top pool had at least 18 usable hourly candles");
}

function trimCache<T>(cache: Map<string, T>, maxSize: number) {
  while (cache.size > maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) return;
    cache.delete(oldestKey);
  }
}

export async function getMarketSnapshot(mint: string): Promise<MarketSnapshot> {
  const current = inFlight.get(mint);
  if (current) return current;
  const cached = lastGood.get(mint);
  if (cached && Date.now() - cached.cachedAt <= FRESH_CACHE_TTL_MS) return cached.snapshot;
  const controller = AbortSignal.timeout(REQUEST_BUDGET_MS);
  const request = fetchMarketSnapshot(mint, controller)
    .then((snapshot) => {
      lastGood.delete(mint);
      lastGood.set(mint, { snapshot, cachedAt: Date.now() });
      trimCache(lastGood, MAX_CACHED_MINTS);
      return snapshot;
    })
    .catch((error: unknown) => {
      const cached = lastGood.get(mint);
      if (cached && Date.now() - cached.cachedAt <= CACHE_TTL_MS) {
        return {
          ...cached.snapshot,
          stale: true,
          warning: `STALE DATA: CoinGecko refresh failed; showing last successful data from ${cached.snapshot.dataAsOf}.`,
        };
      }
      throw error;
    })
    .finally(() => inFlight.delete(mint));
  inFlight.set(mint, request);
  return request;
}

export function demoMarketSnapshot(reason: string): MarketSnapshot {
  return {
    source: "demo", tokenPriceUsd: 145.28, twapPriceUsd: 146.35,
    spotVsTwapDriftBps: spotVsTwapDriftBps(145.28, 146.35),
    poolLiquidityUsd: 2_000_000, poolAddress: null, poolName: null, candleCount: 0,
    observedAt: new Date().toISOString(), dataAsOf: new Date().toISOString(), warning: reason,
  };
}
