import { NextResponse } from "next/server";
import { calculatePlan, planRequestSchema } from "@/lib/tare-engine";
import { demoMarketSnapshot, getMarketSnapshot } from "@/lib/coingecko";
import { getMintInfo, getTokenBalance } from "@/lib/solana";

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }
  const parsed = planRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid payout request", details: parsed.error.flatten() }, { status: 400 });

  const input = parsed.data;
  const [marketResult, mintResult] = await Promise.allSettled([getMarketSnapshot(input.tokenMint), getMintInfo(input.tokenMint)]);
  const warnings: string[] = [];
  let market = marketResult.status === "fulfilled" ? marketResult.value : demoMarketSnapshot("CoinGecko data unavailable or incomplete.");
  if (marketResult.status === "rejected") {
    console.warn("CoinGecko market lookup failed", marketResult.reason instanceof Error ? marketResult.reason.message : "unknown error");
    warnings.push("CoinGecko data unavailable or incomplete; displayed prices and liquidity are simulated.");
  }
  let decimals: number;
  if (mintResult.status === "rejected") {
    console.warn("Solana mint lookup failed", mintResult.reason instanceof Error ? mintResult.reason.name : "unknown error");
    warnings.push("Mint decimals could not be verified; 9 demo decimals are assumed.");
    decimals = 9;
    if (market.source === "live") market = { ...market, source: "demo", warning: "Mint decimals could not be verified." };
  } else {
    decimals = mintResult.value.decimals;
  }

  try {
    const plan = calculatePlan(input, market, decimals, undefined, process.env.TARE_POLICY_SIGNING_KEY);
    let treasury: { status: "not_requested" | "sufficient" | "insufficient" | "unavailable"; balanceUnits?: string };
    if (!input.treasury) treasury = { status: "not_requested" };
    else if (market.source === "demo") treasury = { status: "unavailable" };
    else {
      try {
        const balanceUnits = await getTokenBalance(input.treasury, plan.payoutMint);
        treasury = { status: BigInt(balanceUnits) >= BigInt(plan.totalUnits) ? "sufficient" : "insufficient", balanceUnits };
      } catch (error) {
        console.warn("Treasury lookup failed", error instanceof Error ? error.name : "unknown error");
        warnings.push("Treasury balance could not be verified.");
        treasury = { status: "unavailable" };
      }
    }
    return NextResponse.json({ ...plan, warnings, treasury }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Plan calculation failed", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Unable to calculate plan; check server configuration." }, { status: 500 });
  }
}
