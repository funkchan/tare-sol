# Tare

Tare explores Solana payout planning with CoinGecko Onchain data, Alchemy RPC and a policy-driven gross-up, tranche or USDC fallback decision. It does **not** submit transactions.

## Live demo

Try Tare at [tare.selfhosters.me](https://tare.selfhosters.me).

## How CoinGecko API is used

All CoinGecko calls run server-side. Tare searches up to two pages of Solana pools for the selected mint, prioritizes suitable quote pools, then ranks candidates by reported reserves and tries pools with enough recent hourly candles. It averages up to 24 complete hourly closes for an hourly-sampled 24-hour TWAP approximation (not an exact continuous-time TWAP), compares the pool spot price with that estimate for drift, and uses the pool's reported liquidity in its slippage model. The selected pool and candle count are shown with the plan.

`COINGECKO_PLAN` explicitly selects the Demo or Pro host and key header. If it is unset, Tare starts with Demo, remembers the first successful tier, and tries the other tier after an HTTP 400 or 401. Successful snapshots are cached per mint for 60 seconds; after that, Tare refreshes and may show a last-good snapshot as stale for up to 15 minutes if the refresh fails. Concurrent requests for the same mint share a fetch.

## How Solana is used

Tare reads Solana mainnet through Alchemy RPC to verify the mint account's decimals and recognize both the original SPL Token program and Token-2022. If a treasury owner is supplied, it also reads that owner's non-frozen token balance for the planned payout mint. For eligible live data, Tare outputs an unsigned Squads v4 preparation template for review; it is not an executable transaction or a Squads proposal. No transactions are sent.

## How Tare acts as an agent

On each plan request, Tare requests live CoinGecko market data and Solana mint details, then autonomously applies policy thresholds: by default, 150 bps modeled slippage, 300 bps absolute spot-versus-TWAP drift, and a 10% gross-up cap. It chooses gross-up, multi-tranche (testing up to four tranches), or USDC fallback without requiring the user to select an outcome; drift breaches or a 1,000 bps single-batch slippage trigger force fallback, while calibration presets can request a strategy subject to the applicable guardrails. The selected outcome and its reason appear in the **Decision log**. Market-derived figures trace to the selected CoinGecko pool and its displayed candles. Tare uses no LLM.

## Screenshots

<figure>
  <img src="docs/screenshots/desktop.png" alt="Tare desktop view, first viewport">
  <figcaption>Desktop — first viewport.</figcaption>
</figure>

<figure>
  <img src="docs/screenshots/desktop-full.png" alt="Tare full desktop view">
  <figcaption>Desktop — full page.</figcaption>
</figure>

<figure>
  <img src="docs/screenshots/mobile.png" alt="Tare mobile view" width="320">
  <figcaption>Mobile — 320 pixels wide.</figcaption>
</figure>

## Setup

Requires Node.js 20+. Run `npm install`, copy `.env.example` to `.env.local`, configure the keys, and run `npm run dev`. Open http://localhost:3000.

- `COINGECKO_API_KEY`: CoinGecko Demo or Pro key; choose its host with `COINGECKO_PLAN`.
- `COINGECKO_PLAN`: `demo` or `pro`; selects the CoinGecko API host/header explicitly. Unset behavior starts with `demo` and automatically tries the other tier after an HTTP 400 or 401. `.env.example` explicitly pins `demo`.
- `ALCHEMY_API_KEY`: Alchemy Solana mainnet key.
- `TARE_POLICY_SIGNING_KEY`: optional base64 PKCS#8 DER Ed25519 **private** key. Keep it secret and restrict server access. If absent, the policy manifest is visibly unsigned. Generate and store the key using your organization's key-management practices; do not commit it or share it in chat.

Run `npm test`, `npm run typecheck`, `npm run build`, and `npm audit --omit=dev`. Optional native dependency install scripts are explicitly denied.

## Docker

The standalone Docker image is the canonical production deployment method. Build and run with your local environment configuration:

```sh
docker build -t tare .
docker run -p 127.0.0.1:3000:3000 --init --restart unless-stopped --env-file .env.local tare
```

For a direct standalone production run, export the required runtime environment variables in your shell first, then build, copy the static assets, and start the generated server:

```sh
npm run build
mkdir -p .next/standalone/.next
cp -R .next/static .next/standalone/.next/
cp -R public .next/standalone/ 2>/dev/null || true
node .next/standalone/server.js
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
