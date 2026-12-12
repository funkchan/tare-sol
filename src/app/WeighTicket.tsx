import type { TarePlan } from "@/lib/tare-engine";

const usd = (value: number) => value.toLocaleString("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function symbolForMint(mint: string) {
  const symbols: Record<string, string> = {
    So11111111111111111111111111111111111111112: "SOL",
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: "JUP",
    jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL: "JTO",
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  };
  return symbols[mint] ?? "TOKEN";
}

export default function WeighTicket({ plan }: { plan: TarePlan }) {
  const tare = plan.grossUsd - plan.totalUsd;
  const timestamp = new Date(plan.market.observedAt).toISOString();
  const symbol = symbolForMint(plan.payoutMint);

  return (
    <article className="weigh-ticket" aria-label="Payout metrology certificate">
      <header className="ticket-header">
        <div>
          <span className="ticket-eyebrow">TARE / METROLOGY CERTIFICATE</span>
          <h3>Analytical weigh-ticket</h3>
        </div>
        <span className={`ticket-mode ${plan.market.stale ? "stale" : plan.mode}`}>
          {plan.market.stale ? "STALE DATA" : plan.mode === "live" ? "LIVE MEASUREMENT" : "SIMULATED"}
        </span>
      </header>
      <div className="ticket-meta">
        <div><span>TICKET ID</span><strong>WT-{plan.manifest.hash.slice(0, 10).toUpperCase()}</strong></div>
        <div><span>ISSUED (UTC)</span><strong>{timestamp}</strong></div>
        <div><span>MINT / ASSET</span><strong>{symbolForMint(plan.tokenMint)} · {plan.tokenMint.slice(0, 6)}…{plan.tokenMint.slice(-4)}</strong></div>
        {plan.payoutMint !== plan.tokenMint && <div><span>SETTLEMENT TOKEN</span><strong>{symbol} · {plan.payoutMint.slice(0, 6)}…{plan.payoutMint.slice(-4)}</strong></div>}
        <div><span>SELECTED POOL</span><strong>{plan.market.poolName ?? "Simulated pool"}{plan.market.candleCount ? ` · ${plan.market.candleCount}/24 closes` : ""}</strong></div>
      </div>
      <div className="ticket-ledger" aria-label="Net, tare, and gross payout">
        <div><span>NET</span><strong><small>$</small>{usd(plan.totalUsd)}</strong></div>
        <div><span>TARE</span><strong><small>$</small>{usd(tare)}</strong></div>
        <div className="ticket-gross"><span>GROSS</span><strong><small>$</small>{usd(plan.grossUsd)}</strong></div>
      </div>
      <div className="ticket-bottom">
        <div><span>STRATEGY</span><strong>{plan.decision.replaceAll("_", " ")}</strong></div>
        <div className="ticket-stamps">
          <strong className={plan.manifest.signature ? "signed" : "unsigned"}>{plan.manifest.signature ? "POLICY SIGNED" : "UNSIGNED"}</strong>
          <strong className="non-executable">{plan.squadsBatch ? "NON-EXECUTABLE SQUADS TEMPLATE" : "SQUADS EXPORT BLOCKED"}</strong>
        </div>
      </div>
      <a className="ticket-source" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">
        Data powered by CoinGecko API
      </a>
    </article>
  );
}
