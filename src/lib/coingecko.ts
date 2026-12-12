import "server-only";
import { z } from "zod";

export type MarketSnapshot = {
  source: "live" | "demo";
  tokenPriceUsd: number;
  twapPriceUsd: number;
  spotVsTwapDriftBps: number;
  poolLiquidityUsd: number;
  poolAddress: string | null;
  poolName: string | null;
  candleCount: number;
  observedAt: string;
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
let apiTier: "demo" | "pro" | null = null;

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

async function getJson(path: string): Promise<unknown> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error("COINGECKO_API_KEY is not configured");
  const request = (host: string, header: string) => fetch(`https://${host}/api/v3${path}`, {
    headers: { [header]: key }, next: { revalidate: 300 }, signal: AbortSignal.timeout(10_000),
  });
  let response = apiTier === "pro"
    ? await request("pro-api.coingecko.com", "x-cg-pro-api-key")
    : await request("api.coingecko.com", "x-cg-demo-api-key");
  if (response.status === 400) {
    const body: unknown = await response.clone().json().catch(() => null);
    const isProKey = z.object({ status: z.object({ error_message: z.string() }) }).safeParse(body);
    if (isProKey.success && isProKey.data.status.error_message.includes("Pro API key")) {
      response = await request("pro-api.coingecko.com", "x-cg-pro-api-key");
      if (response.ok) apiTier = "pro";
    }
  }
  if (!response.ok) throw new Error(`CoinGecko request failed (${response.status})`);
  if (!apiTier) apiTier = "demo";
  return response.json();
}

export async function getMarketSnapshot(mint: string): Promise<MarketSnapshot> {
  const allPools: z.infer<typeof poolSchema>["data"] = [];
  for (let page = 1; page <= 10; page++) {
    const data = poolSchema.parse(await getJson(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=${page}`));
    allPools.push(...data.data);
    if (data.data.length < 20) break;
  }
  const pools = allPools.flatMap((pool) => {
    const liquidity = Number(pool.attributes.reserve_in_usd);
    const volume = Number(pool.attributes.volume_usd?.h24);
    const base = pool.relationships.base_token.data.id === `solana_${mint}`;
    const quote = pool.relationships.quote_token.data.id === `solana_${mint}`;
    const price = Number(base ? pool.attributes.base_token_price_usd : quote ? pool.attributes.quote_token_price_usd : null);
    return Number.isFinite(liquidity) && liquidity > 0 && Number.isFinite(volume) && volume > 0 && Number.isFinite(price) && price > 0
      ? [{ address: pool.attributes.address, name: pool.attributes.name ?? pool.attributes.address, liquidity, price }] : [];
  }).sort((a, b) => b.liquidity - a.liquidity);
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
      const candles = ohlcvSchema.parse(await getJson(`/onchain/networks/solana/pools/${encodeURIComponent(pool.address)}/ohlcv/hour?${params}`));
      const candleCount = candles.data.attributes.ohlcv_list.filter(([timestamp, , , , close]) => {
        const age = (lastCompleteHour - timestamp) / 3600;
        return Number.isInteger(age) && age >= 0 && age < 24 && Number.isFinite(close) && close > 0;
      }).length;
      const twap = calculateHourlyTwap(candles.data.attributes.ohlcv_list, lastCompleteHour);
      return {
        source: "live", tokenPriceUsd: pool.price, twapPriceUsd: twap,
        spotVsTwapDriftBps: spotVsTwapDriftBps(pool.price, twap),
        poolLiquidityUsd: pool.liquidity, poolAddress: pool.address, poolName: pool.name,
        candleCount, observedAt: new Date().toISOString(),
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(lastError instanceof Error ? `No top pool had at least 18 usable hourly candles: ${lastError.message}` : "No top pool had at least 18 usable hourly candles");
}

export function demoMarketSnapshot(reason: string): MarketSnapshot {
  return {
    source: "demo", tokenPriceUsd: 145.28, twapPriceUsd: 146.35,
    spotVsTwapDriftBps: spotVsTwapDriftBps(145.28, 146.35),
    poolLiquidityUsd: 2_000_000, poolAddress: null, poolName: null, candleCount: 0,
    observedAt: new Date().toISOString(), warning: reason,
  };
}
