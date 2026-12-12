import assert from "node:assert/strict";
import { test } from "node:test";
import { getMarketSnapshot } from "../src/lib/coingecko";

test("skips zero-volume pools and selects the first pool with at least 18 hourly closes", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "test-key";
  const mint = "So11111111111111111111111111111111111111112";
  const seen: string[] = [];
  const pool = (address: string, liquidity: string, volume = "100") => ({
    attributes: { address, name: `${address} market`, reserve_in_usd: liquidity, volume_usd: { h24: volume }, base_token_price_usd: "5", quote_token_price_usd: "2" },
    relationships: { base_token: { data: { id: "solana_other" } }, quote_token: { data: { id: `solana_${mint}` } } },
  });
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    seen.push(parsed.toString());
    if (parsed.pathname.endsWith("/pools")) {
      return Response.json({ data: parsed.searchParams.get("page") === "1"
        ? [pool("zero-volume", "10000", "0"), ...Array.from({ length: 19 }, (_, i) => pool(`pool${i}`, String(1000 - i)))]
        : [pool("deepest", "900")] });
    }
    assert.match(parsed.pathname, /\/pool[01]\/ohlcv\/hour/);
    assert.equal(parsed.searchParams.get("token"), mint);
    assert.equal(parsed.searchParams.get("include_empty_intervals"), "true");
    const lastHour = Number(parsed.searchParams.get("before_timestamp")) - 3599;
    const count = parsed.pathname.includes("/pool0/") ? 17 : 23;
    return Response.json({ data: { attributes: { ohlcv_list: Array.from({ length: count }, (_, i) => [lastHour - i * 3600, 1, 1, 1, 1, 0]) } } });
  };
  try {
    const result = await getMarketSnapshot(mint);
    assert.equal(result.poolAddress, "pool1");
    assert.equal(result.poolName, "pool1 market");
    assert.equal(result.poolLiquidityUsd, 999);
    assert.equal(result.candleCount, 23);
    assert.equal(result.tokenPriceUsd, 2);
    assert.equal(result.twapPriceUsd, 1);
    assert.ok(Math.abs(result.spotVsTwapDriftBps - 10000) < 1e-8);
    assert.equal(seen.length, 4);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = originalKey;
  }
});
