import "server-only";
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import DecimalBase from "decimal.js";
import { PublicKey } from "@solana/web3.js";
import { z } from "zod";
import type { MarketSnapshot } from "./coingecko";

const Decimal = DecimalBase.clone({ precision: 60 });
const publicKey = z.string().refine((value) => {
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}, "Must be a valid Solana address");

export const DEFAULT_POLICY = {
  maxSlippageBps: 150, maxTwapDriftBps: 300, maxGrossUpBps: 1000,
  fallbackSlippageBps: 1000, maxTranches: 4, trancheIntervalHours: 4,
};
export const policySchema = z.object({
  maxSlippageBps: z.number().int().min(1).max(9999),
  maxTwapDriftBps: z.number().int().min(1).max(9999),
  maxGrossUpBps: z.number().int().min(1).max(9999),
  fallbackSlippageBps: z.number().int().min(1).max(9999),
  maxTranches: z.number().int().min(2).max(4),
  trancheIntervalHours: z.number().int().min(1).max(24),
}).strict();
export const planRequestSchema = z.object({
  tokenMint: publicKey,
  treasury: publicKey.optional(),
  strategyPreference: z.enum(["GROSS_UP", "MULTI_TRANCHE", "USDC_FALLBACK"]).optional(),
  maxVolatilityBps: z.number().int().min(1).max(500).optional(),
  payouts: z.array(z.object({
    recipient: publicKey,
    usd: z.number().min(0.01).max(1_000_000_000),
  }).strict()).min(1).max(50),
}).strict();

export type Policy = z.infer<typeof policySchema>;
export type PlanRequest = z.infer<typeof planRequestSchema>;
export type TarePlan = ReturnType<typeof calculatePlan> & {
  decimalsVerified: boolean;
  warnings: string[];
  treasury: { status: "not_requested" | "sufficient" | "insufficient" | "unavailable"; balanceUnits?: string };
};
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function policyManifest(policy: Policy, encodedKey?: string) {
  const payload = { version: "1", policy };
  const canonical = canonicalJson(payload);
  const hash = createHash("sha256").update(canonical).digest("hex");
  if (!encodedKey) return { ...payload, algorithm: "sha256" as const, hash, signature: null, signer: null };
  const key = createPrivateKey({ key: Buffer.from(encodedKey, "base64"), format: "der", type: "pkcs8" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Policy signing key must be Ed25519");
  return {
    ...payload, algorithm: "sha256" as const, hash,
    signature: sign(null, Buffer.from(canonical), key).toString("base64"),
    signer: createPublicKey(key).export({ format: "der", type: "spki" }).toString("base64"),
  };
}

export function impactBps(usd: number, liquidity: number): number {
  if (!Number.isFinite(usd) || usd < 0 || !Number.isFinite(liquidity) || liquidity <= 0) throw new Error("Invalid liquidity or payout");
  return new Decimal(usd).div(new Decimal(liquidity).div(2).plus(usd)).mul(10_000).toNumber();
}

export function calculatePlan(
  input: PlanRequest,
  market: MarketSnapshot,
  decimals: number,
  policy: Policy = DEFAULT_POLICY,
  signingKey?: string,
  decimalsVerified = market.source === "live",
) {
  policySchema.parse(policy);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error("Unsupported mint decimals");
  if (!Number.isFinite(decimals) || input.payouts.some((payout) => !Number.isFinite(payout.usd))) {
    throw new Error("Invalid payout precision or amount");
  }
  const total = input.payouts.reduce((sum, item) => sum.plus(item.usd), new Decimal(0));
  const totalUsd = total.toNumber();
  const liquidity = market.poolLiquidityUsd;
  const aggregateImpact = impactBps(totalUsd, liquidity);
  const drift = market.spotVsTwapDriftBps;
  const maxVolatilityBps = input.strategyPreference === "MULTI_TRANCHE"
    ? input.maxVolatilityBps ?? policy.maxTwapDriftBps
    : policy.maxTwapDriftBps;
  const protectedPrice = Decimal.min(market.tokenPriceUsd, market.twapPriceUsd);
  const reserve = new Decimal(liquidity).div(2);
  let decision: "GROSS_UP" | "MULTI_TRANCHE" | "USDC_FALLBACK" = "GROSS_UP";
  let count = 1;
  let reason = "Batch fits the slippage, drift, and gross-up guardrails.";

  function model(n: number) {
    const target = total.div(n);
    const adjustedTarget = target.mul(market.tokenPriceUsd).div(protectedPrice);
    if (adjustedTarget.gte(reserve)) return null;
    const grossSpotUsd = adjustedTarget.mul(reserve).div(reserve.minus(adjustedTarget));
    const multiplier = grossSpotUsd.mul(n).div(total);
    const factor = new Decimal(10).pow(decimals);
    const roundedTrancheUsd = input.payouts.reduce((sum, payout) =>
      sum.plus(new Decimal(payout.usd).mul(multiplier).div(market.tokenPriceUsd).div(n).mul(factor).ceil()), new Decimal(0))
      .div(factor).mul(market.tokenPriceUsd);
    return {
      grossSpotUsd,
      impact: impactBps(roundedTrancheUsd.toNumber(), liquidity),
      grossUpBps: roundedTrancheUsd.div(target).minus(1).mul(10_000).toNumber(),
    };
  }
  const single = model(1);
  if (Math.abs(drift) > maxVolatilityBps) {
    decision = "USDC_FALLBACK"; reason = "Absolute spot-versus-TWAP drift exceeds policy.";
  } else if (aggregateImpact >= policy.fallbackSlippageBps) {
    decision = "USDC_FALLBACK"; reason = "Single-batch estimated slippage exceeds the fallback trigger.";
  } else if (!single || single.impact > policy.maxSlippageBps || single.grossUpBps > policy.maxGrossUpBps) {
    const found = Array.from({ length: policy.maxTranches - 1 }, (_, index) => index + 2)
      .find((n) => { const candidate = model(n); return candidate && candidate.impact <= policy.maxSlippageBps && candidate.grossUpBps <= policy.maxGrossUpBps; });
    if (found) { decision = "MULTI_TRANCHE"; count = found; reason = `Split into ${found} tranches at ${policy.trancheIntervalHours}-hour intervals to meet the modeled caps.`; }
    else { decision = "USDC_FALLBACK"; reason = "No allowed tranche count meets the slippage and gross-up caps."; }
  }
  if (input.strategyPreference === "USDC_FALLBACK") {
    decision = "USDC_FALLBACK";
    reason = "Stress calibration requests settlement in USDC.";
  } else if (input.strategyPreference === "MULTI_TRANCHE" && decision !== "USDC_FALLBACK") {
    const found = Array.from({ length: policy.maxTranches - 1 }, (_, index) => index + 2)
      .find((n) => { const candidate = model(n); return candidate && candidate.impact <= policy.maxSlippageBps && candidate.grossUpBps <= policy.maxGrossUpBps; });
    if (found) {
      decision = "MULTI_TRANCHE";
      count = found;
      reason = `Calibration requests ${found} tranches at ${policy.trancheIntervalHours}-hour intervals; modeled caps are met.`;
    } else {
      decision = "USDC_FALLBACK";
      reason = "Requested multi-tranche calibration cannot meet modeled caps; USDC fallback selected.";
    }
  }
  const fallback = decision === "USDC_FALLBACK";
  const payoutDecimals = fallback ? 6 : decimals;
  const payoutMint = fallback ? USDC_MINT : input.tokenMint;
  const factor = new Decimal(10).pow(payoutDecimals);
  const multiplier = fallback ? new Decimal(1) : model(count)!.grossSpotUsd.mul(count).div(total);
  const price = fallback ? new Decimal(1) : new Decimal(market.tokenPriceUsd);
  const payouts = input.payouts.map((payout) => {
    const amount = new Decimal(payout.usd).mul(multiplier).div(price);
    const perTranche = amount.div(count).mul(factor).ceil();
    const units = perTranche.mul(count);
    return {
      ...payout, estimatedSlippageBps: impactBps(payout.usd, liquidity),
      tokenUnits: units.toFixed(0), trancheUnits: perTranche.toFixed(0),
      estimatedTokens: units.div(factor).toNumber(), grossUsd: units.div(factor).mul(price).toNumber(),
    };
  });
  const totalUnits = payouts.reduce((sum, item) => sum.plus(item.tokenUnits), new Decimal(0));
  const grossUsd = totalUnits.div(factor).mul(price).toNumber();
  const exportEligible = market.source === "live" && !market.stale && decimalsVerified;
  const manifest = policyManifest(policy, exportEligible ? signingKey : undefined);
  const squadsBatch = exportEligible ? {
    format: "squads-v4-preparation-template" as const, executable: false as const,
    warning: "Not a Squads proposal or executable transaction. Review and construct instructions separately.",
    policyHash: manifest.hash, tokenMint: payoutMint, decimals: payoutDecimals,
    tranches: count, trancheIntervalHours: policy.trancheIntervalHours,
    transfers: payouts.map(({ recipient, usd, trancheUnits }) => ({ recipient, targetUsd: usd, unitsPerTranche: trancheUnits })),
    marketSource: market.source,
    observedAt: market.observedAt,
    priceUsd: fallback ? 1 : market.tokenPriceUsd,
    decimalsVerified: true as const,
  } : null;
  return {
    mode: market.source, market, tokenMint: input.tokenMint, decimalsVerified, decision, reason, driftBps: drift, totalUsd, grossUsd,
    grossUpBps: (grossUsd / totalUsd - 1) * 10_000,
    estimatedTokens: totalUnits.div(factor).toNumber(), totalUnits: totalUnits.toFixed(0), decimals: payoutDecimals,
    payoutMint, tranches: count, trancheIntervalHours: policy.trancheIntervalHours,
    aggregateSlippageBps: aggregateImpact,
    trancheSlippageBps: fallback ? 0 : model(count)!.impact,
    slippageSavedUsd: fallback ? totalUsd * aggregateImpact / 10_000 : 0,
    payouts, manifest, squadsBatch,
  };
}
