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

test("plan endpoint rate limits requests per client IP", async () => {
  const headers = { ...jsonHeaders, "x-forwarded-for": "198.51.100.27" };
  let finalStatus = 0;
  for (let attempt = 0; attempt < 31; attempt++) {
    const response = await POST(request("{}", headers));
    finalStatus = response.status;
  }
  assert.equal(finalStatus, 429);
});
