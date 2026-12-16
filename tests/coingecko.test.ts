import assert from "node:assert/strict";
import { test } from "node:test";
import { getMarketSnapshot } from "../src/lib/coingecko";

test("skips zero-volume pools and selects the first pool with at least 18 hourly closes", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "test-key";
  const mint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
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
    assert.ok(Number.isFinite(Date.parse(result.dataAsOf)));
    assert.ok(Number.isFinite(Date.parse(result.observedAt)));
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

test("prefers strongly liquid USDC-quoted SOL pools over SOL as the quote asset", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.COINGECKO_API_KEY;
  process.env.COINGECKO_API_KEY = "test-key";
  const mint = "So11111111111111111111111111111111111111112";
  let selectedPool = "";
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/pools")) {
      return Response.json({ data: [
        {
          attributes: { address: "monero-sol", name: "MONERO / SOL", reserve_in_usd: "1000000", volume_usd: { h24: "1000" }, base_token_price_usd: "2", quote_token_price_usd: "3" },
          relationships: { base_token: { data: { id: "solana_monero" } }, quote_token: { data: { id: `solana_${mint}` } } },
        },
        {
          attributes: { address: "sol-usdc", name: "SOL / USDC", reserve_in_usd: "600000", volume_usd: { h24: "800" }, base_token_price_usd: "150", quote_token_price_usd: "1" },
          relationships: {
            base_token: { data: { id: `solana_${mint}` } },
            quote_token: { data: { id: "solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" } },
          },
        },
      ] });
    }
    selectedPool = parsed.pathname.includes("/sol-usdc/") ? "sol-usdc" : "monero-sol";
    const lastHour = Number(parsed.searchParams.get("before_timestamp")) - 3599;
    return Response.json({ data: { attributes: {
      ohlcv_list: Array.from({ length: 24 }, (_, i) => [lastHour - i * 3600, 1, 1, 1, 150, 0]),
    } } });
  };
  try {
    const result = await getMarketSnapshot(mint);
    assert.equal(result.poolAddress, "sol-usdc");
    assert.equal(result.poolName, "SOL / USDC");
    assert.equal(selectedPool, "sol-usdc");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = originalKey;
  }
});

test("uses explicit API plan, retries a 429 once, coalesces requests, and marks stale fallback", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const originalKey = process.env.COINGECKO_API_KEY;
  const originalPlan = process.env.COINGECKO_PLAN;
  process.env.COINGECKO_API_KEY = "test-key";
  process.env.COINGECKO_PLAN = "pro";
  const mint = "11111111111111111111111111111111";
  const requested: { host: string; keyHeader: string | null }[] = [];
  let pool429s = 0;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url));
    const headers = new Headers(init?.headers);
    requested.push({
      host: parsed.host,
      keyHeader: headers.get("x-cg-pro-api-key") ? "pro" : headers.get("x-cg-demo-api-key") ? "demo" : null,
    });
    if (parsed.pathname.endsWith("/pools")) {
      if (pool429s++ === 0) return new Response(null, { status: 429, headers: { "Retry-After": "0" } });
      return Response.json({ data: [{
        attributes: {
          address: "coalesced-pool", name: "Coalesced pool", reserve_in_usd: "1000000",
          volume_usd: { h24: "1000" }, base_token_price_usd: "1", quote_token_price_usd: "1",
        },
        relationships: {
          base_token: { data: { id: `solana_${mint}` } },
          quote_token: { data: { id: "solana_quote" } },
        },
      }] });
    }
    const lastHour = Number(parsed.searchParams.get("before_timestamp")) - 3599;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return Response.json({ data: { attributes: {
      ohlcv_list: Array.from({ length: 24 }, (_, i) => [lastHour - i * 3600, 1, 1, 1, 1, 0]),
    } } });
  };
  try {
    const [first, coalesced] = await Promise.all([getMarketSnapshot(mint), getMarketSnapshot(mint)]);
    assert.equal(first.poolAddress, "coalesced-pool");
    assert.equal(coalesced.poolAddress, "coalesced-pool");
    assert.ok(requested.every(({ host, keyHeader }) => host === "pro-api.coingecko.com" && keyHeader === "pro"));
    assert.equal(requested.filter(({ host }) => host === "pro-api.coingecko.com").length, 3);

    const fetchesAfterSuccess = requested.length;
    const fresh = await getMarketSnapshot(mint);
    assert.equal(fresh.stale, undefined);
    assert.equal(requested.length, fetchesAfterSuccess);

    globalThis.fetch = async () => { throw new Error("offline"); };
    Date.now = () => originalNow() + 61_000;
    const stale = await getMarketSnapshot(mint);
    assert.equal(stale.stale, true);
    assert.match(stale.warning ?? "", /STALE DATA/);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    if (originalKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = originalKey;
    if (originalPlan === undefined) delete process.env.COINGECKO_PLAN;
    else process.env.COINGECKO_PLAN = originalPlan;
  }
});

test("falls back between API plans on HTTP 400 and 401", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.COINGECKO_API_KEY;
  const originalPlan = process.env.COINGECKO_PLAN;
  process.env.COINGECKO_API_KEY = "test-key";
  process.env.COINGECKO_PLAN = "demo";
  try {
    for (const [mint, status] of [
      ["jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", 401],
      ["DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", 400],
    ] as const) {
      const hosts: string[] = [];
      globalThis.fetch = async (url, init) => {
        const parsed = new URL(String(url));
        hosts.push(parsed.host);
        const headers = new Headers(init?.headers);
        if (parsed.host === "api.coingecko.com") {
          assert.equal(headers.get("x-cg-demo-api-key"), "test-key");
          return new Response(null, { status });
        }
        assert.equal(headers.get("x-cg-pro-api-key"), "test-key");
        if (parsed.pathname.endsWith("/pools")) return Response.json({ data: [] });
        throw new Error("No candle request expected for an empty pool page");
      };
      await assert.rejects(getMarketSnapshot(mint), /No liquid, nonzero-volume pool/);
      assert.deepEqual(hosts, ["api.coingecko.com", "pro-api.coingecko.com"]);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.COINGECKO_API_KEY;
    else process.env.COINGECKO_API_KEY = originalKey;
    if (originalPlan === undefined) delete process.env.COINGECKO_PLAN;
    else process.env.COINGECKO_PLAN = originalPlan;
  }
});
