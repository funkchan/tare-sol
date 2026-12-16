import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { calculatePlan, planRequestSchema } from "@/lib/tare-engine";
import { demoMarketSnapshot, getMarketSnapshot } from "@/lib/coingecko";
import { getMintInfo, getTokenBalance } from "@/lib/solana";

export const maxDuration = 30;

const MAX_BODY_BYTES = 16 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
const NEGATIVE_CACHE_MS = 30_000;
const MAX_RATE_LIMIT_ENTRIES = 10_000;
const MAX_NEGATIVE_CACHE_ENTRIES = 1_000;
const rateLimits = new Map<string, { startedAt: number; count: number }>();
const negativeMints = new Map<string, number>();

function jsonError(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

function clientIp(request: Request) {
  const cloudflare = request.headers.get("cf-connecting-ip")?.trim();
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return (cloudflare || forwarded || "unknown").slice(0, 128);
}

function matchesRequestOrigin(request: Request, origin: string) {
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0].trim();
  const host = forwardedHost || request.headers.get("host") || requestUrl.host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const protocol = forwardedProto || requestUrl.protocol.slice(0, -1);
  return new URL(origin).origin === new URL(`${protocol}://${host}`).origin;
}

function pruneExpired<T>(cache: Map<string, T>, isExpired: (value: T) => boolean, maxSize: number) {
  for (const [key, value] of cache) if (isExpired(value)) cache.delete(key);
  while (cache.size > maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

function isRateLimited(ip: string, now: number) {
  pruneExpired(rateLimits, (entry) => now - entry.startedAt >= RATE_WINDOW_MS, MAX_RATE_LIMIT_ENTRIES);
  const entry = rateLimits.get(ip);
  if (!entry || now - entry.startedAt >= RATE_WINDOW_MS) {
    rateLimits.set(ip, { startedAt: now, count: 1 });
    pruneExpired(rateLimits, () => false, MAX_RATE_LIMIT_ENTRIES);
    return false;
  }
  if (entry.count >= RATE_LIMIT) return true;
  entry.count += 1;
  return false;
}

function readNegativeMintKey(ip: string, mint: unknown) {
  const normalized = typeof mint === "string" ? mint.trim() : "";
  return `${ip}:${createHash("sha256").update(normalized).digest("hex")}`;
}

async function readBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("Request body exceeds 16 KB");
    }
    chunks.push(value);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) throw new Error("Request body exceeds 16 KB");
  return body;
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return jsonError("Content-Type must be application/json", 415);
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (!matchesRequestOrigin(request, origin)) return jsonError("Origin is not allowed", 403);
    } catch {
      return jsonError("Origin is not allowed", 403);
    }
  }
  if (isRateLimited(clientIp(request), Date.now())) return jsonError("Too many plan requests; try again shortly", 429);

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonError("Request body exceeds 16 KB", 413);
  }
  let body: unknown;
  let bodyText: string;
  try {
    bodyText = await readBody(request);
    body = JSON.parse(bodyText);
  } catch (error) {
    return jsonError(error instanceof Error && error.message === "Request body exceeds 16 KB"
      ? error.message
      : "Request body must be valid JSON", error instanceof Error && error.message === "Request body exceeds 16 KB" ? 413 : 400);
  }

  const ip = clientIp(request);
  const rawMint = body && typeof body === "object" ? (body as Record<string, unknown>).tokenMint : undefined;
  const negativeKey = readNegativeMintKey(ip, rawMint);
  pruneExpired(negativeMints, (expiresAt) => expiresAt <= Date.now(), MAX_NEGATIVE_CACHE_ENTRIES);
  if (negativeMints.has(negativeKey)) return jsonError("Invalid token mint", 400, { details: { fieldErrors: { tokenMint: ["Must be a valid Solana address"] } } });

  const parsed = planRequestSchema.safeParse(body);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === "tokenMint")) {
      negativeMints.set(negativeKey, Date.now() + NEGATIVE_CACHE_MS);
      pruneExpired(negativeMints, () => false, MAX_NEGATIVE_CACHE_ENTRIES);
    }
    return jsonError("Invalid payout request", 400, {
      details: {
        ...parsed.error.flatten(),
        issues: parsed.error.issues.map(({ path, message, code }) => ({ path, message, code })),
      },
    });
  }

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

  if (decimals > 18) return jsonError("Token decimals exceed the supported maximum of 18", 422);

  try {
    const decimalsVerified = mintResult.status === "fulfilled";
    const plan = calculatePlan(
      input,
      market,
      decimals,
      undefined,
      decimalsVerified && market.source === "live" && !market.stale ? process.env.TARE_POLICY_SIGNING_KEY : undefined,
      decimalsVerified,
    );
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
    if (market.warning && !warnings.includes(market.warning)) warnings.push(market.warning);
    return NextResponse.json({ ...plan, warnings, treasury }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Plan calculation failed", error instanceof Error ? error.name : "unknown error");
    return jsonError("Unable to calculate plan; check server configuration.", 500);
  }
}
