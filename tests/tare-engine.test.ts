import assert from "node:assert/strict";
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import { test } from "node:test";
import { calculateHourlyTwap, spotVsTwapDriftBps, type MarketSnapshot } from "../src/lib/coingecko";
import { calculatePlan, canonicalJson, DEFAULT_POLICY, impactBps, planRequestSchema, policyManifest, type PlanRequest } from "../src/lib/tare-engine";

const mint = "So11111111111111111111111111111111111111112";
const input: PlanRequest = { tokenMint: mint, payouts: [{ recipient: "11111111111111111111111111111111", usd: 15000 }] };
const market: MarketSnapshot = {
  source: "live", tokenPriceUsd: 1, twapPriceUsd: 1, spotVsTwapDriftBps: 0,
  poolLiquidityUsd: 10_000_000, poolAddress: mint, poolName: "Test pool", candleCount: 24,
  observedAt: "2026-01-01T00:00:00Z", dataAsOf: "2026-01-01T00:00:00Z",
};

test("hourly TWAP tolerates missing closes but requires at least 18 valid hourly closes", () => {
  const candles = Array.from({ length: 24 }, (_, i) => [3600 * (24 - i), 1, 1, 1, i + 1, 1]);
  assert.equal(calculateHourlyTwap(candles, 24 * 3600), 12.5);
  assert.equal(calculateHourlyTwap(candles.slice(0, 23), 24 * 3600), 12);
  assert.ok(Math.abs(spotVsTwapDriftBps(11, 10) - 1000) < 1e-8);
  assert.throws(() => calculateHourlyTwap(candles.slice(0, 17), 24 * 3600));
  assert.throws(() => calculateHourlyTwap([...candles.slice(0, 23), candles[0]], 24 * 3600));
});

test("gross-up rounds up base units and covers modeled slippage", () => {
  const plan = calculatePlan(input, market, 6);
  assert.equal(plan.decision, "GROSS_UP");
  const tokens = Number(plan.totalUnits) / 1e6;
  const realized = tokens * (1 - impactBps(tokens, market.poolLiquidityUsd) / 10_000);
  assert.ok(realized >= 15000);
  assert.ok(realized < 15000.00001);
  assert.equal(plan.tranches, 1);
});

test("multi-tranche sizing keeps rounded tranche impact below the policy cap", () => {
  const plan = calculatePlan(input, { ...market, poolLiquidityUsd: 1_500_000 }, 6);
  assert.equal(plan.decision, "MULTI_TRANCHE");
  assert.equal(plan.tranches, 2);
  assert.ok(plan.trancheSlippageBps <= DEFAULT_POLICY.maxSlippageBps);
  assert.equal(BigInt(plan.payouts[0].trancheUnits) * 2n, BigInt(plan.totalUnits));
  assert.equal(plan.trancheIntervalHours, 4);
});

test("calibration preferences select distinct routes without bypassing tranche caps", () => {
  const grossUp = calculatePlan(input, market, 6);
  const multi = calculatePlan({ ...input, strategyPreference: "MULTI_TRANCHE" }, market, 6);
  const fallback = calculatePlan({ ...input, strategyPreference: "USDC_FALLBACK" }, market, 6);
  assert.equal(grossUp.decision, "GROSS_UP");
  assert.equal(multi.decision, "MULTI_TRANCHE");
  assert.ok(multi.trancheSlippageBps <= DEFAULT_POLICY.maxSlippageBps);
  assert.equal(fallback.decision, "USDC_FALLBACK");
  assert.equal(fallback.payoutMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
});

test("multi-tranche calibration allows volatility up to its configured 500 bps ceiling", () => {
  const calibrated = calculatePlan({
    ...input,
    strategyPreference: "MULTI_TRANCHE",
    maxVolatilityBps: 500,
  }, { ...market, spotVsTwapDriftBps: 400 }, 6);
  const overLimit = calculatePlan({
    ...input,
    strategyPreference: "MULTI_TRANCHE",
    maxVolatilityBps: 500,
  }, { ...market, spotVsTwapDriftBps: 501 }, 6);

  assert.equal(calibrated.decision, "MULTI_TRANCHE");
  assert.equal(overLimit.decision, "USDC_FALLBACK");
});

test("demo and unverified plans cannot be signed or exported as Squads templates", () => {
  const keys = generateKeyPairSync("ed25519");
  const signingKey = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const demo = calculatePlan(input, { ...market, source: "demo" }, 6, DEFAULT_POLICY, signingKey, true);
  const unverified = calculatePlan(input, market, 6, DEFAULT_POLICY, signingKey, false);
  const live = calculatePlan(input, market, 6, DEFAULT_POLICY, signingKey, true);

  assert.equal(demo.squadsBatch, null);
  assert.equal(demo.manifest.signature, null);
  assert.equal(unverified.squadsBatch, null);
  assert.equal(unverified.manifest.signature, null);
  assert.equal(live.squadsBatch?.marketSource, "live");
  assert.equal(live.squadsBatch?.observedAt, market.observedAt);
  assert.equal(live.squadsBatch?.priceUsd, market.tokenPriceUsd);
  assert.equal(live.squadsBatch?.decimalsVerified, true);
  assert.ok(live.manifest.signature);
});

test("payout schema rejects amounts below one cent and non-finite numbers", () => {
  assert.equal(planRequestSchema.safeParse({ ...input, payouts: [{ ...input.payouts[0], usd: 0.009 }] }).success, false);
  assert.equal(planRequestSchema.safeParse({ ...input, payouts: [{ ...input.payouts[0], usd: Infinity }] }).success, false);
});

test("fallback triggers on thin liquidity, drift, or caps that rounding makes impossible", () => {
  const thin = calculatePlan(input, { ...market, poolLiquidityUsd: 100_000 }, 6);
  assert.equal(thin.decision, "USDC_FALLBACK");
  assert.equal(thin.totalUnits, "15000000000");
  assert.ok(thin.slippageSavedUsd > 0);
  assert.equal(calculatePlan(input, { ...market, spotVsTwapDriftBps: -301 }, 6).decision, "USDC_FALLBACK");
  const tiny = { ...input, payouts: [{ ...input.payouts[0], usd: 0.01 }] };
  assert.equal(calculatePlan(tiny, market, 0).decision, "USDC_FALLBACK");
});

test("policy hash is deterministic and Ed25519 signatures verify over canonical payload", () => {
  const keys = generateKeyPairSync("ed25519");
  const key = keys.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const first = policyManifest(DEFAULT_POLICY, key);
  const second = policyManifest({ ...DEFAULT_POLICY }, key);
  assert.equal(first.hash, second.hash);
  assert.equal(first.signature, second.signature);
  assert.notEqual(first.hash, policyManifest({ ...DEFAULT_POLICY, maxSlippageBps: 151 }).hash);
  assert.ok(first.signature && first.signer);
  const publicKey = createPublicKey({ key: Buffer.from(first.signer, "base64"), format: "der", type: "spki" });
  assert.equal(verify(null, Buffer.from(canonicalJson({ version: first.version, policy: first.policy })), publicKey, Buffer.from(first.signature, "base64")), true);
  assert.equal(policyManifest(DEFAULT_POLICY).signature, null);
});
