import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/plan/route";

const endpoint = "https://tare.example/api/plan";
const jsonHeaders = { "content-type": "application/json" };

function request(body: string, headers: HeadersInit = jsonHeaders) {
  return new Request(endpoint, { method: "POST", headers, body });
}

test("plan endpoint requires JSON, validates origin, and refuses oversized bodies", async () => {
  const wrongType = await POST(request("{}", { "content-type": "text/plain" }));
  assert.equal(wrongType.status, 415);
  assert.equal(wrongType.headers.get("cache-control"), "no-store");

  const crossOrigin = await POST(request("{}", { ...jsonHeaders, origin: "https://attacker.example" }));
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.headers.get("cache-control"), "no-store");

  const sameOrigin = await POST(request("{}", { ...jsonHeaders, origin: endpoint.replace("/api/plan", "") }));
  assert.equal(sameOrigin.status, 400);
  assert.equal(sameOrigin.headers.get("cache-control"), "no-store");

  const oversized = await POST(request(JSON.stringify({ value: "x".repeat(17_000) })));
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get("cache-control"), "no-store");
});

test("invalid mint responses are 400 and non-cacheable", async () => {
  const body = JSON.stringify({
    tokenMint: "invalid",
    payouts: [{ recipient: "11111111111111111111111111111111", usd: 1 }],
  });
  const response = await POST(request(body));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.details.fieldErrors.tokenMint[0], "Must be a valid Solana address");
});

test("validation details preserve flattened errors and include payout issue paths", async () => {
  const body = JSON.stringify({
    tokenMint: "So11111111111111111111111111111111111111112",
    payouts: [
      { recipient: "invalid", usd: 0.001 },
      { recipient: "11111111111111111111111111111111", usd: 1 },
    ],
  });
  const response = await POST(request(body));
  assert.equal(response.status, 400);
  const payload = await response.json();
  assert.ok(payload.details.fieldErrors.payouts.length > 0);
  assert.ok(payload.details.issues.some((issue: { path: unknown[] }) =>
    issue.path[0] === "payouts" && issue.path[1] === 0 && issue.path[2] === "recipient"));
  assert.ok(payload.details.issues.some((issue: { path: unknown[] }) =>
    issue.path[0] === "payouts" && issue.path[1] === 0 && issue.path[2] === "usd"));
});

test("plan endpoint rate limits requests per client IP", async () => {
  const headers = { ...jsonHeaders, "x-forwarded-for": "203.0.113.8, 198.51.100.27" };
  let finalStatus = 0;
  for (let attempt = 0; attempt < 31; attempt++) {
    const response = await POST(request("{}", {
      ...headers,
      "x-forwarded-for": `203.0.113.${attempt}, 198.51.100.27`,
    }));
    finalStatus = response.status;
  }
  assert.equal(finalStatus, 429);
});

test("Cloudflare client IP takes precedence over forwarded addresses", async () => {
  const headers = { ...jsonHeaders, "cf-connecting-ip": "198.51.100.99" };
  let finalStatus = 0;
  for (let attempt = 0; attempt < 31; attempt++) {
    const response = await POST(request("{}", {
      ...headers,
      "x-forwarded-for": `203.0.113.${attempt}`,
    }));
    finalStatus = response.status;
  }
  assert.equal(finalStatus, 429);
});
