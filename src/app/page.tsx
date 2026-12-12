"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity, ArrowDown, ArrowDownRight, ArrowRight, Check, ChevronDown, CircleHelp,
  Copy, Crosshair, Download, FileJson2, Fingerprint, Layers3, Plus, Radio, Scale, ShieldCheck,
  SlidersHorizontal, Trash2, TriangleAlert, Wallet,
} from "lucide-react";
import type { TarePlan } from "@/lib/tare-engine";

type Recipient = { id: number; address: string; usd: string };
const SOL_MINT = "So11111111111111111111111111111111111111112";
const PRESETS = [
  { label: "Liquid major / JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "Mid-cap / JTO", mint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL" },
  { label: "Meme stress / BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
];
const initialRecipients: Recipient[] = [
  { id: 1, address: "11111111111111111111111111111111", usd: "5000" },
  { id: 2, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", usd: "2500" },
  { id: 3, address: "So11111111111111111111111111111111111111112", usd: "1250" },
];
const usd = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = (value: number, digits = 2) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export default function Home() {
  const [recipients, setRecipients] = useState(initialRecipients);
  const [mint, setMint] = useState(SOL_MINT);
  const [treasury, setTreasury] = useState("");
  const [plan, setPlan] = useState<TarePlan | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"manifest" | "squads">("manifest");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setPlan(null);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tokenMint: mint,
            payouts: recipients.map(({ address, usd }) => ({ recipient: address, usd: Number(usd) })),
            ...(treasury ? { treasury } : {}),
          }),
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not calculate the plan");
        setPlan(data);
        setError("");
      } catch (caught) {
        if (controller.signal.aborted) return;
        setPlan(null);
        setError(caught instanceof Error ? caught.message : "Could not calculate the plan");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [mint, recipients, treasury]);

  const updateRecipient = (id: number, field: "address" | "usd", value: string) => {
    setRecipients((current) => current.map((recipient) => recipient.id === id ? { ...recipient, [field]: value } : recipient));
  };
  const preview = plan ? JSON.stringify(tab === "manifest" ? plan.manifest : plan.squadsBatch, null, 2) : "";
  const copyPreview = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard. Select the JSON to copy it manually.");
    }
  }, [preview]);
  const downloadPreview = () => {
    const url = URL.createObjectURL(new Blob([preview], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = tab === "manifest" ? "tare-policy-manifest.json" : "tare-squads-template.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark"><Scale size={19} strokeWidth={2.2} /></div><span>tare<span className="brand-dot">.</span></span><i /></div>
        <div className="header-center"><span className="header-pip" /> SOLANA PAYOUT INTELLIGENCE <span className="header-slash">/</span> <span>WORKSPACE 01</span></div>
        <div className="header-right"><span className="network"><span /> MAINNET</span><span className="header-divider" /><span className="header-icon" title="Illustrative workspace"><CircleHelp size={17} /></span></div>
      </header>

      <div className="workspace">
        <div className="breadcrumbs"><span>WORKSPACE</span><span>/</span><strong>PAYOUT PLANNER</strong><span className="crumb-right">SYSTEM / 001</span></div>
        <section className="intro">
          <div><div className="eyebrow"><span className="tiny-square" /> YOUR PAYOUT WORKSPACE</div><h1>Precision in. <em>Balance out.</em></h1><p>Make every payout whole, even when the market moves.</p></div>
          <div className="intro-side"><div className="intro-icon"><Activity size={17} /></div><div><span>AGENT STATUS</span><strong><i /> READY TO PLAN</strong></div></div>
        </section>

        <div className="notice"><TriangleAlert size={15} /><span><strong>{plan?.mode === "live" ? "Live market data." : "Demo data."}</strong> {plan?.warnings.join(" ") || (plan?.mode === "live" ? "Estimates are not executable quotes." : "Live data is unavailable or still loading. Estimates are simulated.")} No transactions are sent.</span><span className="notice-tag">{plan?.mode === "live" ? "LIVE DATA" : "DEMO DATA"}</span></div>
        <div className="presets"><span>QUICK SCENARIOS / $15,000</span>{PRESETS.map((preset) => <button key={preset.mint} onClick={() => { setMint(preset.mint); setRecipients([{ id: 1, address: "11111111111111111111111111111111", usd: "15000" }]); }}>{preset.label}</button>)}<small>Outcomes vary with live markets.</small></div>

        <div className="main-grid">
          <div className="left-column">
            <section className="panel payout-panel">
              <div className="panel-heading"><div className="heading-with-icon"><div className="section-icon"><Wallet size={17} /></div><div><div className="section-kicker">01 / SETUP</div><h2>Payout details</h2></div></div><SlidersHorizontal size={16} className="muted-icon" /></div>
              <div className="panel-body">
                <div className="field-label"><label htmlFor="mint">PAYOUT TOKEN MINT</label><span>SOLANA MAINNET</span></div>
                <div className="token-field"><div className="token-logo">◎</div><div className="token-name"><strong>Token mint</strong><span>Solana address</span></div><input id="mint" value={mint} onChange={(event) => setMint(event.target.value)} spellCheck={false} aria-label="Payout token mint" /><ChevronDown size={15} /></div>
                <div className="field-label treasury-label"><label htmlFor="treasury">TREASURY OWNER <span>(OPTIONAL)</span></label></div>
                <div className="token-field treasury-field"><input id="treasury" value={treasury} onChange={(event) => setTreasury(event.target.value)} placeholder="Solana wallet address" spellCheck={false} /></div>
                <p className="treasury-status">Treasury: {plan?.treasury.status.replace("_", " ") ?? "awaiting plan"}{plan?.treasury.balanceUnits ? ` / ${plan.treasury.balanceUnits} base units` : ""}</p>
                <div className="recipient-heading"><div><div className="field-label plain">RECIPIENTS <span className="count">{String(recipients.length).padStart(2, "0")}</span></div><p>Set the USD amount each wallet should receive.</p></div><span className="usd-label">AMOUNT (USD)</span></div>
                <div className="recipient-list">
                  {recipients.map((recipient, index) => <div className="recipient-row" key={recipient.id}>
                    <span className="row-index">{String(index + 1).padStart(2, "0")}</span>
                    <div className="address-field"><label htmlFor={`address-${recipient.id}`}>WALLET ADDRESS</label><input id={`address-${recipient.id}`} value={recipient.address} onChange={(event) => updateRecipient(recipient.id, "address", event.target.value)} spellCheck={false} />{plan?.payouts[index] && <small className="recipient-impact">Solo impact: {number(plan.payouts[index].estimatedSlippageBps, 1)} bps</small>}</div>
                    <div className="amount-field"><span>$</span><input aria-label={`Recipient ${index + 1} amount in USD`} type="number" min="0.01" step="0.01" value={recipient.usd} onChange={(event) => updateRecipient(recipient.id, "usd", event.target.value)} /></div>
                    <button className="remove-button" aria-label={`Remove recipient ${index + 1}`} disabled={recipients.length === 1} onClick={() => setRecipients((current) => current.filter((item) => item.id !== recipient.id))}><Trash2 size={14} /></button>
                  </div>)}
                </div>
                <button className="add-button" disabled={recipients.length >= 50} onClick={() => setRecipients((current) => [...current, { id: Math.max(...current.map((item) => item.id)) + 1, address: "", usd: "" }])}><Plus size={15} /> Add recipient</button>
                <div className="payout-total"><div><span>NET PAYOUT TOTAL</span><small>Amount recipients should receive</small></div><strong><small>$</small>{plan ? usd(plan.totalUsd) : "—"}</strong></div>
              </div>
            </section>

            <section className="panel policy-strip"><div className="policy-title"><ShieldCheck size={17} /><div><strong>Policy guardrails</strong><span>Default policy applied</span></div></div><div className="policy-values"><div><span>MAX SLIPPAGE</span><strong>1.50%</strong></div><div><span>MAX DRIFT</span><strong>3.00%</strong></div><div><span>MAX GROSS-UP</span><strong>10.00%</strong></div></div></section>
          </div>

          <div className="right-column">
            <section className="readout">
              <div className="readout-top"><div><span className="readout-kicker"><span /> TARE ANALYSIS</span><h2>Gross-up &amp; slippage</h2></div><div className="live-tag"><Radio size={12} /> {loading ? "UPDATING" : plan?.mode === "live" ? "LIVE DATA" : "DEMO DATA"}</div></div>
              <div className="screen">
                <div className="screen-header"><span>ESTIMATED TOTAL PAYOUT</span><Crosshair size={15} /></div>
                <div className="screen-value"><span>$</span>{plan ? usd(plan.grossUsd) : "—"}<small>USD</small></div>
                <div className="screen-bottom"><span>NET + ESTIMATED ADJUSTMENT</span><span>◎ {plan ? number(plan.estimatedTokens, 4) : "—"} {plan?.decision === "USDC_FALLBACK" ? "USDC" : "TOKENS"}</span></div>
              </div>
              {error && <div className="form-error" role="alert">{error}. Check all wallet addresses and amounts.</div>}
              <div className="breakdown">
                <div className="breakdown-row"><span><i className="legend-dot gray" /> Net payout</span><strong>${plan ? usd(plan.totalUsd) : "—"}</strong></div>
                <div className="breakdown-row"><span><i className="legend-dot amber" /> 24h TWAP drift <small>{plan ? `${number(plan.driftBps, 1)} bps` : "—"}</small></span><strong>{plan && plan.decision !== "USDC_FALLBACK" ? `${number(plan.driftBps / 100)}%` : "—"}</strong></div>
                <div className="breakdown-row"><span>Spot / hourly-close average</span><strong>{plan ? `$${number(plan.market.tokenPriceUsd, 6)} / $${number(plan.market.twapPriceUsd, 6)}` : "—"}</strong></div>
                <div className="breakdown-row"><span><i className="legend-dot green" /> Batch exit slippage <small>{plan ? `${number(plan.aggregateSlippageBps, 1)} bps` : "—"}</small></span><strong>{plan ? `${number(plan.aggregateSlippageBps / 100)}%` : "—"}</strong></div>
                <div className="breakdown-row"><span>Pool liquidity / tranche impact</span><strong>{plan ? `$${usd(plan.market.poolLiquidityUsd)} / ${number(plan.trancheSlippageBps, 1)} bps` : "—"}</strong></div>
                {plan?.decision === "USDC_FALLBACK" && <div className="breakdown-row"><span>Est. slippage avoided (zero USDC exit cost)</span><strong>${usd(plan.slippageSavedUsd)}</strong></div>}
                <div className="breakdown-row adjustment"><span>Total adjustment</span><strong>+ ${plan ? usd(plan.grossUsd - plan.totalUsd) : "—"}</strong></div>
              </div>
              <div className="readout-foot"><span><span className="pulse-dot" /> SINGLE-POOL AMM UPPER-BOUND ESTIMATE*</span><span>24 HOURLY CLOSES <ArrowDownRight size={13} /></span></div>
              <p className="estimate-note">*Heuristic, not a guaranteed bound or executable quote; fees and concentrated liquidity are excluded.</p>
            </section>

            <section className="panel decision-panel">
              <div className="decision-heading"><div className="heading-with-icon"><div className="section-icon small"><Layers3 size={15} /></div><div><div className="section-kicker">02 / AGENT REASONING</div><h2>Decision log</h2></div></div><span className="decision-id">POLICY / 01</span></div>
              <div className="decision-content">
                <div className="timeline"><div className="timeline-icon"><Check size={13} /></div><div><div className="timeline-title">{plan?.decision === "MULTI_TRANCHE" ? "Multi-tranche selected" : plan?.decision === "USDC_FALLBACK" ? "USDC fallback selected" : plan ? "Gross-up selected" : "Awaiting valid inputs"} <span>{plan ? "ACTIVE" : "PENDING"}</span></div><p>{plan?.reason || "Enter valid Solana addresses and positive USD amounts to calculate."}</p></div></div>
                <div className="decision-options"><span><i className={plan?.decision === "GROSS_UP" ? "active" : ""} /> GROSS-UP</span><span><i className={plan?.decision === "MULTI_TRANCHE" ? "active" : ""} /> MULTI-TRANCHE</span><span><i className={plan?.decision === "USDC_FALLBACK" ? "active" : ""} /> USDC FALLBACK</span></div>
              </div>
            </section>
          </div>
        </div>

        <section className="panel manifest-panel">
          <div className="manifest-heading"><div className="heading-with-icon"><div className="section-icon"><FileJson2 size={17} /></div><div><div className="section-kicker">03 / OUTPUT</div><h2>Manifest preview</h2></div></div><div className="manifest-meta"><Fingerprint size={16} /> DETERMINISTIC SHA-256 <span>•</span> {plan?.manifest.signature ? "SIGNED" : "UNSIGNED"}</div></div>
          <div className="manifest-content"><div className="manifest-explainer"><div className="manifest-orb"><Fingerprint size={28} /></div><h3>Built for accountability.</h3><p>A reproducible policy fingerprint and a Squads preparation template, ready for your review.</p><div className="manifest-warning"><ShieldCheck size={15} /> {plan?.manifest.signature ? "Policy signed; template not executable" : "Policy unsigned; template not executable"}</div><ArrowDown className="manifest-arrow" size={17} /></div><div className="code-window"><div className="code-toolbar"><div className="tabs"><button className={tab === "manifest" ? "selected" : ""} onClick={() => setTab("manifest")}>Policy manifest</button><button className={tab === "squads" ? "selected" : ""} onClick={() => setTab("squads")}>Squads batch</button></div><div className="export-buttons"><button className="copy-button" onClick={copyPreview} disabled={!preview}>{copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "COPIED" : "COPY"}</button><button className="copy-button" onClick={downloadPreview} disabled={!preview}><Download size={13} /> DOWNLOAD</button></div></div><pre>{preview || "// A valid plan will appear here."}</pre></div></div>
        </section>
        <footer><div className="footer-brand"><Scale size={14} /> TARE <span> / </span> PRECISION FOR EVERY PAYOUT</div><div>Data powered by CoinGecko API <ArrowRight size={13} /></div><div className="footer-version">V 0.1.0 <span>●</span> ALL SYSTEMS NOMINAL</div></footer>
      </div>
    </main>
  );
}
