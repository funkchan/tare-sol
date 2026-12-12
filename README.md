# Tare

Tare explores Solana payout planning with CoinGecko Onchain data, Alchemy RPC and a policy-driven gross-up, tranche or USDC fallback decision. It does **not** submit transactions.

## Setup

Requires Node.js 20+. Run `npm install`, copy `.env.example` to `.env.local`, configure the keys, and run `npm run dev`. Open http://localhost:3000.

- `COINGECKO_API_KEY`: CoinGecko Demo or Pro key. Tare detects Pro keys automatically.
- `ALCHEMY_API_KEY`: Alchemy Solana mainnet key.
- `TARE_POLICY_SIGNING_KEY`: optional base64 PKCS#8 DER Ed25519 **private** key. Keep it secret and restrict server access. If absent, the policy manifest is visibly unsigned. Generate and store the key using your organization's key-management practices; do not commit it or share it in chat.

Run `npm test`, `npx tsc --noEmit`, and `npm run build`. Optional native dependency install scripts are explicitly denied.

## Data and estimates

All external requests are server-side. CoinGecko responses are cached for five minutes. Pool search examines up to the first 10 pages (200 pools) returned by CoinGecko, skips zero-volume pools, ranks the remainder by reported USD reserves, then tries up to five until one has at least 18 valid closes in the 24-hour window. The selected pool and actual close count are shown with the plan. The API does not guarantee that its ranked results cover every pool. OHLCV uses the queried mint as the token, includes no-trade intervals, and excludes the current incomplete hour. The arithmetic mean of the available closes is an hourly approximation, **not an exact continuous-time TWAP**.

If market lookup fails or the hourly series is incomplete, the planner displays visibly labeled demo market data. If mint lookup fails, it assumes nine demo decimals and labels the plan demo. Demo outputs are not actionable. A treasury address is optional; the check sums non-frozen token accounts for the payout mint, including USDC on fallback. Balance is not proof of transferability, authority, fee coverage, or future availability. RPC errors are shown as unavailable, not sufficient.

The default policy limits modeled per-tranche slippage to 150 bps, absolute drift to 300 bps and gross-up to 10%. A 1,000 bps single-batch slippage trigger selects USDC; otherwise the planner tests up to four tranches four hours apart, and falls back if none satisfy the limits. Tranches assume the pool recovers between sales; no scheduler exists. The AMM estimate is a simple single-pool constant-product heuristic based on half the reported USD liquidity. It is not a guaranteed upper bound, DEX quote or guarantee of recipient proceeds: fees, concentrated liquidity, price changes, token extensions, price impact from other trades and actual routing are excluded. Fallback savings compare modeled original-token slippage with **zero** USDC exit cost, not a live USDC quote.

Calibration presets select real mints, sample amounts and a strategy preference. Multi-tranche mode is selected only when its modeled caps are met; otherwise the planner falls back to USDC. Replace the sample recipient address before using any output.

## Manifests and safety

The server signs only its fixed default policy, not user-supplied policy settings or the payout plan. The manifest's SHA-256 hash and Ed25519 signature cover the UTF-8 canonical JSON of `{ "version": "1", "policy": ... }` with recursively sorted keys and no whitespace. The signature is base64, and the public key is base64 SPKI DER. Consumers must verify both the signature and the expected signer using an independently trusted public key. A valid policy signature **does not authorize, authenticate, or bind a payout plan**.

The Squads v4 preparation JSON is unsigned, non-executable and **not** an importable Squads proposal. It contains planned base units per recipient and tranche, but no multisig or vault identity, account addresses, instructions, transaction, or signatures. A trusted operator must independently construct and validate all transactions with the Squads SDK and a current quote. No wallet is connected, funds transferred, or transactions submitted.

## Structure

- `src/lib/coingecko.ts` — server-only pool and hourly market data.
- `src/lib/solana.ts` — server-only mint and treasury RPC lookups.
- `src/lib/tare-engine.ts` — policy, strategy, amount calculations and manifest/template export.
- `src/app/api/` — health and plan Route Handlers.
