# Tare

Tare explores Solana payout planning with CoinGecko Onchain data, Alchemy RPC and a policy-driven gross-up, tranche or USDC fallback decision. It does **not** submit transactions.

## Setup

Requires Node.js 20+. Run `npm install`, copy `.env.example` to `.env.local`, configure the keys, and run `npm run dev`. Open http://localhost:3000.

- `COINGECKO_API_KEY`: CoinGecko Demo or Pro key; choose its host with `COINGECKO_PLAN`.
- `COINGECKO_PLAN`: `demo` or `pro`; selects the CoinGecko API host/header explicitly. Defaults to `demo`.
- `ALCHEMY_API_KEY`: Alchemy Solana mainnet key.
- `TARE_POLICY_SIGNING_KEY`: optional base64 PKCS#8 DER Ed25519 **private** key. Keep it secret and restrict server access. If absent, the policy manifest is visibly unsigned. Generate and store the key using your organization's key-management practices; do not commit it or share it in chat.

Run `npm test`, `npm run typecheck`, `npm run build`, and `npm audit --omit=dev`. Optional native dependency install scripts are explicitly denied.

## Docker

The standalone Docker image is the canonical production deployment method. Build and run with your local environment configuration:

```sh
docker build -t tare .
docker run -p 127.0.0.1:3000:3000 --init --restart unless-stopped --env-file .env.local tare
```

Keep port 3000 bound to localhost and run the container behind Cloudflare Tunnel; do not expose port 3000 publicly. Docker's `--env-file` does not strip quotes or an `export` prefix, so use plain `KEY=value` lines. Values supplied through `--env-file` are visible in `docker inspect`, including `TARE_POLICY_SIGNING_KEY`. The app reads this key from `process.env.TARE_POLICY_SIGNING_KEY`, not a mounted secret file; in production, prefer injecting it as an environment variable from a Kubernetes Secret or orchestrator secret.

## Deployment and smoke test

Set `COINGECKO_PLAN=pro` with a CoinGecko Pro API key in production when using the Pro plan. Deploy the standalone Docker image behind Cloudflare Tunnel and configure the required runtime environment variables securely. After deployment, open the planner and verify the API response reports `mode === "live"` and that the selected pool and candle count are populated before relying on market data. The application marks cached market data stale and blocks Squads exports when a fresh, verified plan is unavailable.

[Data powered by CoinGecko API](https://www.coingecko.com/en/api)

## Data and estimates

All external requests are server-side. CoinGecko pool search examines up to two pages, skips zero-volume pools, ranks the remainder by reported USD reserves, then tries up to five until one has at least 18 valid closes in the 24-hour window. Requests share a 12-second budget, and a single `Retry-After` is honored for up to two seconds on rate limiting. The selected pool and actual close count are shown with the plan. The API does not guarantee that its ranked results cover every pool. OHLCV uses the queried mint as the token, includes no-trade intervals, excludes the current incomplete hour, and requires the newest close to be no more than two hours old. The arithmetic mean of the available closes is an hourly approximation, **not an exact continuous-time TWAP**. On refresh failure, a bounded per-mint 15-minute last-good cache may be shown with a stale warning; stale data cannot be signed or exported.

If market lookup fails or the hourly series is incomplete, the planner displays visibly labeled demo market data. If mint lookup fails, it assumes nine demo decimals and labels the plan demo. Demo, stale, and unverified outputs are not actionable: their policy digest is unsigned and the Squads batch is omitted. Live templates require verified on-chain token decimals. The plan endpoint requires JSON, validates same-origin requests when an Origin is supplied, caps bodies at 16 KiB, and applies an in-memory per-IP request limit. A treasury address is optional; the check sums non-frozen token accounts for the payout mint, including USDC on fallback. Balance is not proof of transferability, authority, fee coverage, or future availability. RPC errors are shown as unavailable, not sufficient.

The default policy limits modeled per-tranche slippage to 150 bps, absolute drift to 300 bps and gross-up to 10%. A 1,000 bps single-batch slippage trigger selects USDC; otherwise the planner tests up to four tranches four hours apart, and falls back if none satisfy the limits. Tranches assume the pool recovers between sales; no scheduler exists. The AMM estimate is a simple single-pool constant-product heuristic based on half the reported USD liquidity. It is not a guaranteed upper bound, DEX quote or guarantee of recipient proceeds: fees, concentrated liquidity, price changes, token extensions, price impact from other trades and actual routing are excluded. Fallback savings compare modeled original-token slippage with **zero** USDC exit cost, not a live USDC quote.

Calibration presets select real mints, sample amounts and a strategy preference. The multi-tranche demonstration allows up to 500 bps of market drift while still enforcing modeled slippage and gross-up caps; otherwise the planner falls back to USDC. Pool ranking prefers strongly liquid USDC, USDT, USD or SOL quote pools when available. Replace the sample recipient address before using any output.

## Manifests and safety

The server signs only its fixed default policy, not user-supplied policy settings or the payout plan. The manifest's SHA-256 hash and Ed25519 signature cover the UTF-8 canonical JSON of `{ "version": "1", "policy": ... }` with recursively sorted keys and no whitespace. The signature is base64, and the public key is base64 SPKI DER. Consumers must verify both the signature and the expected signer using an independently trusted public key. A valid policy signature **does not authorize, authenticate, or bind a payout plan**.

The Squads v4 preparation JSON is unsigned, non-executable and **not** an importable Squads proposal. It contains planned base units per recipient and tranche, but no multisig or vault identity, account addresses, instructions, transaction, or signatures. A trusted operator must independently construct and validate all transactions with the Squads SDK and a current quote. No wallet is connected, funds transferred, or transactions submitted.

## Structure

- `src/lib/coingecko.ts` — server-only pool and hourly market data.
- `src/lib/solana.ts` — server-only mint and treasury RPC lookups.
- `src/lib/tare-engine.ts` — policy, strategy, amount calculations and manifest/template export.
- `src/app/api/` — health and plan Route Handlers.
