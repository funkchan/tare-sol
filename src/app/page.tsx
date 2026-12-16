"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity, ArrowDown, ArrowDownRight, Check, ChevronDown, Copy, Download, FileJson2,
  Fingerprint, Layers3, Plus, Radio, Scale, ShieldCheck, SlidersHorizontal, Trash2,
  TriangleAlert, Wallet,
} from "lucide-react";
import type { TarePlan } from "@/lib/tare-engine";
import WeighTicket, { symbolForMint } from "./WeighTicket";

type Recipient = { id: number; address: string; usd: string };
type PayoutFieldErrors = Record<number, { recipient?: string; usd?: string }>;
const SOL_MINT = "So11111111111111111111111111111111111111112";
const PRESETS = [
  { id: "gross-up", label: "Liquid Major · JUP · $5,000", target: "GROSS_UP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", amount: "5000" },
  { id: "multi-tranche", label: "Mid-Cap · JUP · $10,000", target: "MULTI_TRANCHE", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", amount: "10000", maxVolatilityBps: 500 },
  { id: "fallback", label: "Stress Test · BONK · $150,000", target: "USDC_FALLBACK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", amount: "150000" },
];
const initialRecipients: Recipient[] = [
  { id: 1, address: "11111111111111111111111111111111", usd: "5000" },
  { id: 2, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", usd: "2500" },
  { id: 3, address: "So11111111111111111111111111111111111111112", usd: "1250" },
];
const usd = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = (value: number, digits = 2) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const price = (value: number) => value.toLocaleString("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: value >= 1 ? 6 : Math.min(20, Math.max(6, 5 - Math.floor(Math.log10(Math.abs(value))))),
});
const compactUsd = (value: number) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2,
}).format(value);
const moneyParts = (value: number) => {
  const [whole, fraction] = usd(value).split(".");
  return { whole, fraction };
};
const gaugeStatus = (value: number | null, threshold: number) =>
  value === null ? "ok" : value > threshold ? "breach" : value >= threshold * 0.8 ? "warn" : "ok";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function validationErrors(details: unknown) {
  const detail = asRecord(details);
  const flattened = asRecord(detail?.fieldErrors);
  const fields: Record<string, string[]> = {};
  const payouts: PayoutFieldErrors = {};
  const issues = Array.isArray(detail?.issues) ? detail.issues : [];
  let hasPayoutIssue = false;

  for (const [field, rawMessages] of Object.entries(flattened ?? {})) {
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) continue;
    if (field === "payouts") continue;
    const message = field === "tokenMint"
      ? "Enter a valid Solana token mint address."
      : field === "treasury"
        ? "Enter a valid Solana wallet address."
        : rawMessages.find((item): item is string => typeof item === "string");
    if (message) fields[field] = [message];
  }

  for (const rawIssue of issues) {
    const issue = asRecord(rawIssue);
    if (!issue || !Array.isArray(issue.path)) continue;
    const [root, index, field] = issue.path;
    if (root !== "payouts") continue;
    hasPayoutIssue = true;
    if (typeof index !== "number" || !Number.isInteger(index)) continue;
    const fieldErrors = payouts[index] ?? {};
    if (field === "recipient") fieldErrors.recipient = "Enter a valid Solana wallet address.";
    else if (field === "usd") fieldErrors.usd = issue.code === "too_small"
      ? "Enter an amount of at least $0.01."
      : issue.code === "too_big"
        ? "Enter an amount of $1,000,000,000 or less."
        : "Enter a valid USD amount.";
    else fields.payouts = ["Review the recipient wallet addresses and amounts."];
    payouts[index] = fieldErrors;
  }

  if (!hasPayoutIssue && Array.isArray(flattened?.payouts) && flattened.payouts.length > 0) {
    fields.payouts = ["Review the recipient wallet addresses and amounts."];
  }
  return { fields, payouts, hasDetails: Boolean(flattened && Object.keys(flattened).length) || issues.length > 0 };
}

function GuardrailGauge({ label, value, reading, limit, threshold }: { label: string; value: number | null; reading: string; limit: number; threshold: string }) {
  const status = gaugeStatus(value, limit);
  const fill = value === null ? 0 : Math.min(100, Math.max(0, value / (limit * 1.5) * 100));
  return (
    <div className={`gauge-row status-${status}`}>
      <div className="gauge-label"><span>{label}</span><strong>{reading}</strong></div>
      <div className="gauge-track" role="meter" aria-label={label} aria-valuenow={value ?? 0} aria-valuetext={reading} aria-valuemin={0}>
        <span className="gauge-fill" style={{ width: `${fill}%` }} />
        <i className="gauge-threshold" />
        <i className="gauge-tick tick-quarter" /><i className="gauge-tick tick-half" /><i className="gauge-tick tick-three-quarter" />
      </div>
      <small>LIMIT {threshold}</small>
    </div>
  );
}

export default function Home() {
  const [recipients, setRecipients] = useState(initialRecipients);
  const [mint, setMint] = useState(SOL_MINT);
  const [treasury, setTreasury] = useState("");
  const [plan, setPlan] = useState<TarePlan | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);
  const [tab, setTab] = useState<"manifest" | "squads">("manifest");
  const [copied, setCopied] = useState(false);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [payoutFieldErrors, setPayoutFieldErrors] = useState<PayoutFieldErrors>({});
  const readoutRef = useRef<HTMLElement>(null);
  const [errorKind, setErrorKind] = useState<"validation" | "retryable" | "local" | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const removeButtonRefs = useRef(new Map<number, HTMLButtonElement>());
  const pendingRemoveFocus = useRef<number | "add" | null>(null);
  const activeScenario = PRESETS.find((preset) => preset.id === activePreset);
  const strategyPreference = activeScenario?.target;
  const maxVolatilityBps = activeScenario?.maxVolatilityBps;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setErrorKind(null);
    const timer = setTimeout(async () => {
      const focusedField = document.activeElement instanceof HTMLInputElement
        ? document.activeElement
        : null;
      try {
        const response = await fetch("/api/plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tokenMint: mint,
            payouts: recipients.map(({ address, usd }) => ({ recipient: address, usd: Number(usd) })),
            ...(strategyPreference ? { strategyPreference } : {}),
            ...(maxVolatilityBps ? { maxVolatilityBps } : {}),
            ...(treasury ? { treasury } : {}),
          }),
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        const responseData = asRecord(data);
        if (!response.ok) {
          const validation = validationErrors(responseData?.details);
          if (response.status >= 500 || response.status === 429
            || (typeof responseData?.error === "string" && /internal error/i.test(responseData.error))) {
            setError("Couldn't load market data. Please retry.");
            setErrorKind("retryable");
          } else if (response.status === 400 && validation.hasDetails) {
            setFieldErrors(validation.fields);
            setPayoutFieldErrors(validation.payouts);
            setError("Invalid payout request");
            setErrorKind("validation");
          } else {
            setError(typeof responseData?.error === "string" ? responseData.error : "Could not calculate the plan.");
            setErrorKind("local");
          }
          if (document.activeElement === document.body && focusedField?.isConnected) {
            focusedField.focus({ preventScroll: true });
          }
          return;
        }
        setPlan(data as TarePlan);
        setError("");
        setErrorKind(null);
        setFieldErrors({});
        setPayoutFieldErrors({});
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError("Couldn't load market data. Please retry.");
        setErrorKind("retryable");
        if (document.activeElement === document.body && focusedField?.isConnected) {
          focusedField.focus({ preventScroll: true });
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [mint, recipients, treasury, strategyPreference, maxVolatilityBps, retryKey]);

  useEffect(() => {
    if (pendingRemoveFocus.current === null) return;
    const target = pendingRemoveFocus.current === "add"
      ? undefined
      : removeButtonRefs.current.get(pendingRemoveFocus.current);
    pendingRemoveFocus.current = null;
    if (target && !target.disabled) target.focus();
    else addButtonRef.current?.focus();
  }, [recipients]);

  const updateRecipient = (id: number, field: "address" | "usd", value: string) => {
    setActivePreset(null);
    setFieldErrors({});
    setPayoutFieldErrors({});
    setRecipients((current) => current.map((recipient) => recipient.id === id ? { ...recipient, [field]: value } : recipient));
  };
  const choosePreset = (preset: typeof PRESETS[number]) => {
    setActivePreset(preset.id);
    setMint(preset.mint);
    setFieldErrors({});
    setPayoutFieldErrors({});
    setRecipients([{ id: 1, address: "11111111111111111111111111111111", usd: preset.amount }]);
    if (window.matchMedia("(max-width: 760px)").matches) {
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
      requestAnimationFrame(() => readoutRef.current?.scrollIntoView({ behavior, block: "start" }));
    }
  };
  const removeRecipient = (id: number) => {
    const index = recipients.findIndex((recipient) => recipient.id === id);
    const nextFocusId = recipients[index + 1]?.id ?? recipients[index - 1]?.id;
    setActivePreset(null);
    setFieldErrors({});
    setPayoutFieldErrors({});
    pendingRemoveFocus.current = nextFocusId ?? "add";
    setRecipients((current) => current.filter((item) => item.id !== id));
  };
  const canExportSquads = plan?.mode === "live" && plan.decimalsVerified && !plan.market.stale && plan.squadsBatch !== null;
  const preview = plan
    ? tab === "manifest"
      ? JSON.stringify(plan.manifest, null, 2)
      : canExportSquads
        ? JSON.stringify(plan.squadsBatch, null, 2)
        : ""
    : "";
  const copyPreview = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard. Select the JSON to copy it manually.");
      setErrorKind("local");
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
  const currentSymbol = symbolForMint(plan?.payoutMint ?? mint);
  const tareUsd = plan ? plan.grossUsd - plan.totalUsd : 0;
  const tareRatio = plan && plan.totalUsd > 0 ? tareUsd / plan.totalUsd * 100 : 0;
  const balanceRows = [
    { label: "NET TARGET", operator: "", value: plan?.totalUsd ?? null },
    { label: "TARE OVERHEAD", operator: "+", value: plan ? tareUsd : null },
    { label: "GROSS PAYOUT", operator: "=", value: plan?.grossUsd ?? null },
  ];

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><div className="brand-mark"><Scale size={19} strokeWidth={2.2} /></div><span>tare<span className="brand-dot">.</span></span><i /></div>
        <div className="header-center"><span className="header-pip" /> TARE · ANALYTICAL PAYMASTER</div>
        <div className={`header-status ${errorKind === "retryable" ? "pending" : plan?.market.stale ? "stale" : plan?.mode ?? "pending"}`}><span /> {loading && plan ? "UPDATING" : errorKind === "retryable" ? "UNAVAILABLE" : plan?.market.stale ? "STALE DATA" : plan?.mode === "live" ? "LIVE DATA" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</div>
      </header>

      <div className="workspace">
        <div className="breadcrumbs"><span>WORKSPACE</span><span>/</span><strong>PAYOUT PLANNER</strong><span className="crumb-right">SYSTEM / 001</span></div>
        <section className="intro">
          <div><div className="eyebrow"><span className="tiny-square" /> YOUR PAYOUT WORKSPACE</div><h1>Precision in. <em>Balance out.</em></h1><p>Make every payout whole, even when the market moves.</p></div>
          <div className="intro-side"><div className="intro-icon"><Activity size={17} /></div><div><span>MARKET STATUS</span><strong><i /> {plan?.market.stale ? "STALE DATA" : plan?.mode === "live" ? "LIVE SNAPSHOT" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</strong></div></div>
        </section>

        <div className="notice"><TriangleAlert size={15} /><span><strong>{plan?.market.stale ? "Stale market data." : plan?.mode === "live" ? "Live market data." : plan?.mode === "demo" ? "Simulated market data." : "Loading market data."}</strong> {plan?.warnings.join(" ") || (plan?.mode === "live" ? "Estimates are not executable quotes." : plan?.mode === "demo" ? "Live data is unavailable. Estimates are simulated." : "Market snapshot is being prepared.")} No transactions are sent.</span><span className="notice-tag">{loading ? "UPDATING" : plan?.market.stale ? "STALE DATA" : plan?.mode === "live" ? "LIVE DATA" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</span></div>
        <div className="presets"><span>CALIBRATION SCENARIOS</span>{PRESETS.map((preset) => <button key={preset.id} className={activePreset === preset.id ? "active" : ""} aria-pressed={activePreset === preset.id} title={`Calibration target: ${preset.target}`} onClick={() => choosePreset(preset)}>{preset.label}</button>)}<small>Routes use current live liquidity; stress results may escalate.</small></div>

        <div className="main-grid">
          <div className="left-column">
            <section className="panel payout-panel">
              <div className="panel-heading"><div className="heading-with-icon"><div className="section-icon"><Wallet size={17} /></div><div><div className="section-kicker">01 / SETUP</div><h2>Payout details</h2></div></div><SlidersHorizontal size={16} className="muted-icon" /></div>
              <div className="panel-body">
                <div className="field-label"><label htmlFor="mint">PAYOUT TOKEN MINT</label><span>SOLANA MAINNET</span></div>
                <div className="token-field"><div className="token-logo">{symbolForMint(mint)}</div><div className="token-name"><strong>{symbolForMint(mint)} token</strong><span>Solana address</span></div><input id="mint" value={mint} onChange={(event) => { setActivePreset(null); setFieldErrors({}); setPayoutFieldErrors({}); setMint(event.target.value); }} spellCheck={false} aria-label="Payout token mint" aria-invalid={Boolean(fieldErrors.tokenMint?.length)} aria-describedby={fieldErrors.tokenMint?.length ? "mint-error" : undefined} /><ChevronDown size={15} /></div>
                {fieldErrors.tokenMint?.length ? <p className="field-error" id="mint-error">{fieldErrors.tokenMint.join(" ")}</p> : null}
                <div className="field-label treasury-label"><label htmlFor="treasury">TREASURY OWNER <span>(OPTIONAL)</span></label></div>
                <div className="token-field treasury-field"><input id="treasury" value={treasury} onChange={(event) => { setFieldErrors({}); setPayoutFieldErrors({}); setTreasury(event.target.value); }} placeholder="Solana wallet address" spellCheck={false} aria-invalid={Boolean(fieldErrors.treasury?.length)} aria-describedby={fieldErrors.treasury?.length ? "treasury-error" : undefined} /></div>
                {fieldErrors.treasury?.length ? <p className="field-error" id="treasury-error">{fieldErrors.treasury.join(" ")}</p> : null}
                <p className="treasury-status">Treasury: {plan?.treasury.status.replace("_", " ") ?? "awaiting plan"}{plan?.treasury.balanceUnits ? ` / ${plan.treasury.balanceUnits} base units` : ""}</p>
                <div className="recipient-heading"><div><div className="field-label plain">RECIPIENTS <span className="count">{String(recipients.length).padStart(2, "0")}</span></div><p>Set the USD amount each wallet should receive.</p></div><span className="usd-label">AMOUNT (USD)</span></div>
                <div className="recipient-list" role="group" aria-label="Payout recipients">
                  {recipients.map((recipient, index) => <div className="recipient-row" key={recipient.id}>
                    <span className="row-index">{String(index + 1).padStart(2, "0")}</span>
                    <div className="address-field"><label htmlFor={`address-${recipient.id}`}>WALLET ADDRESS</label><input id={`address-${recipient.id}`} value={recipient.address} onChange={(event) => updateRecipient(recipient.id, "address", event.target.value)} spellCheck={false} aria-invalid={Boolean(payoutFieldErrors[index]?.recipient)} aria-describedby={payoutFieldErrors[index]?.recipient ? `recipient-address-error-${index}` : undefined} />{payoutFieldErrors[index]?.recipient && <p className="field-error" id={`recipient-address-error-${index}`}>{payoutFieldErrors[index].recipient}</p>}{plan?.payouts[index] && <small className="recipient-impact">Solo impact: {number(plan.payouts[index].estimatedSlippageBps, 1)} bps</small>}</div>
                    <div className="amount-entry"><div className="amount-field"><span>$</span><input aria-label={`Recipient ${index + 1} amount in USD`} type="number" min="0.01" step="0.01" value={recipient.usd} onChange={(event) => updateRecipient(recipient.id, "usd", event.target.value)} aria-invalid={Boolean(payoutFieldErrors[index]?.usd)} aria-describedby={payoutFieldErrors[index]?.usd ? `recipient-amount-error-${index}` : undefined} /></div>{payoutFieldErrors[index]?.usd && <p className="field-error" id={`recipient-amount-error-${index}`}>{payoutFieldErrors[index].usd}</p>}</div>
                    <button ref={(element) => { if (element) removeButtonRefs.current.set(recipient.id, element); else removeButtonRefs.current.delete(recipient.id); }} className="remove-button" aria-label={`Remove recipient ${index + 1}`} disabled={recipients.length === 1} onClick={() => removeRecipient(recipient.id)}><Trash2 size={14} /></button>
                  </div>)}
                </div>
                {fieldErrors.payouts?.length ? <p className="field-error" id="payouts-error">{fieldErrors.payouts.join(" ")}</p> : null}
                <button ref={addButtonRef} className="add-button" disabled={recipients.length >= 50} onClick={() => { setActivePreset(null); setFieldErrors({}); setRecipients((current) => [...current, { id: Math.max(...current.map((item) => item.id)) + 1, address: "", usd: "" }]); }}><Plus size={15} /> Add recipient</button>
                <div className="payout-total"><div><span>NET PAYOUT TOTAL</span><small>Amount recipients should receive</small></div><strong><small>$</small>{plan ? usd(plan.totalUsd) : "—"}</strong></div>
              </div>
            </section>

            <section className="panel policy-strip"><div className="policy-title"><ShieldCheck size={17} /><div><strong>Policy guardrails</strong><span>Default policy applied</span></div></div><div className="policy-values"><div><span>MAX SLIPPAGE</span><strong>1.50%</strong></div><div><span>MAX DRIFT</span><strong>3.00%</strong></div><div><span>MAX GROSS-UP</span><strong>10.00%</strong></div></div></section>
          </div>

          <div className="right-column">
            <section className={`readout ${loading && plan ? "is-updating" : ""}`} ref={readoutRef} tabIndex={-1} aria-busy={loading}>
              <div className="readout-top"><div><span className="readout-kicker"><span /> TARE ANALYSIS</span><h2>Gross-up &amp; slippage</h2></div><div className="live-tag"><Radio size={12} /> {loading ? "UPDATING" : plan?.market.stale ? "STALE DATA" : plan?.mode === "live" ? "LIVE DATA" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</div></div>
              <div className={`screen ${plan?.mode === "demo" ? "simulated" : ""}`}>
                <div className="screen-header"><span>ANALYTICAL BALANCE · USD</span><span className={`stability-lamp ${plan?.mode === "live" && !plan.market.stale && !loading ? "stable" : plan?.mode === "demo" ? "simulated" : ""}`}><i />{plan?.market.stale ? "STALE" : plan?.mode === "live" && !loading ? "STABLE" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</span></div>
                <div className="balance-equation">
                  {balanceRows.map((row) => {
                    const parts = row.value === null ? null : moneyParts(row.value);
                    return <div className={`equation-row ${row.label === "GROSS PAYOUT" ? "gross" : ""}`} key={row.label}>
                      <span className="equation-label"><b>{row.operator}</b>{row.label}</span>
                      <span className="equation-currency">$</span>
                      <span className="equation-whole">{parts?.whole ?? "—"}</span>
                      <span className="equation-fraction">.{parts?.fraction ?? "——"}</span>
                    </div>;
                  })}
                </div>
                <div className="balance-beam">
                  <div className="beam-labels"><span>NET + TARE = GROSS</span><span>TARE / NET {plan ? `${number(tareRatio, 2)}%` : "—"}</span></div>
                  <div className="beam-track"><i style={{ width: `${Math.min(100, tareRatio * 10)}%` }} /></div>
                </div>
                <div className="screen-bottom"><span>ESTIMATED TOKEN OUTPUT</span><span>{plan ? number(plan.estimatedTokens, 4) : "—"} {currentSymbol}</span></div>
              </div>
              {error && <div className="form-error" role="alert">{error}{errorKind === "validation" ? ". Check all wallet addresses and amounts." : null}{errorKind === "retryable" && <button className="retry-button" onClick={() => { readoutRef.current?.focus(); setRetryKey((current) => current + 1); }}>Retry</button>}</div>}
              <div className="guardrail-gauges">
                <GuardrailGauge label="Slippage" value={plan ? plan.decision === "MULTI_TRANCHE" ? plan.trancheSlippageBps : plan.aggregateSlippageBps : null} reading={plan ? `${number(plan.decision === "MULTI_TRANCHE" ? plan.trancheSlippageBps : plan.aggregateSlippageBps, 1)} bps` : "—"} limit={150} threshold="150 bps" />
                <GuardrailGauge label="24h TWAP drift" value={plan ? Math.abs(plan.driftBps) : null} reading={plan ? `${number(Math.abs(plan.driftBps), 1)} bps` : "—"} limit={300} threshold="300 bps" />
                <GuardrailGauge label="Gross-up" value={plan ? Math.max(0, plan.grossUpBps) : null} reading={plan ? `${number(Math.max(0, plan.grossUpBps) / 100, 2)}%` : "—"} limit={1000} threshold="10%" />
              </div>
              <div className="breakdown">
                <div className="breakdown-row"><span>Spot / 24h TWAP price</span><strong>{plan ? `$${price(plan.market.tokenPriceUsd)} / $${price(plan.market.twapPriceUsd)}` : "—"}</strong></div>
                <div className="breakdown-row"><span>Selected pool / liquidity</span><strong>{plan ? `${plan.market.poolName ?? "Pool"} / ${compactUsd(plan.market.poolLiquidityUsd)}` : "—"}</strong></div>
                <div className="breakdown-row adjustment"><span>Tare</span><strong>+ ${plan ? usd(tareUsd) : "—"}</strong></div>
                {plan?.decision === "USDC_FALLBACK" && <div className="breakdown-row"><span>Estimated slippage avoided</span><strong>${usd(plan.slippageSavedUsd)}</strong></div>}
              </div>
              <div className="readout-foot"><span><span className="pulse-dot" /> SINGLE-POOL AMM ESTIMATE*</span><span>{plan?.market.candleCount ? `${plan.market.candleCount} / 24 HOURLY CLOSES` : "NO LIVE CLOSES"} <ArrowDownRight size={13} /></span></div>
              <p className="estimate-note">*Heuristic, not a guaranteed bound or executable quote; fees and concentrated liquidity are excluded.</p>
            </section>

            <section className="panel decision-panel">
              <div className="decision-heading"><div className="heading-with-icon"><div className="section-icon small"><Layers3 size={15} /></div><div><div className="section-kicker">02 / AGENT REASONING</div><h2>Decision log</h2></div></div><span className="decision-id">POLICY / 01</span></div>
              <div className="decision-content">
                <div className="timeline"><div className="timeline-icon"><Check size={13} /></div><div><div className="timeline-title">{plan?.decision === "MULTI_TRANCHE" ? "Multi-tranche selected" : plan?.decision === "USDC_FALLBACK" ? "USDC fallback selected" : plan ? "Gross-up selected" : "Awaiting valid inputs"} <span>{plan ? "ACTIVE" : "PENDING"}</span></div><p>{plan?.reason || "Enter valid Solana addresses and positive USD amounts to calculate."}</p></div></div>
                <div className="decision-keys" aria-label="Strategy indicators">
                  {(["GROSS_UP", "MULTI_TRANCHE", "USDC_FALLBACK"] as const).map((strategy) => {
                    const active = plan?.decision === strategy;
                    const state = strategy === "USDC_FALLBACK" ? "warn" : "ok";
                    return <div key={strategy} className={`strategy-key ${active ? `active status-${state}` : ""}`} aria-label={`${strategy.replaceAll("_", " ")}${active ? ", active" : ", inactive"}`}><i />{strategy}</div>;
                  })}
                </div>
              </div>
            </section>
          </div>
        </div>

        <section className="panel manifest-panel">
          <div className="manifest-heading"><div className="heading-with-icon"><div className="section-icon"><FileJson2 size={17} /></div><div><div className="section-kicker">03 / OUTPUT</div><h2>Manifest preview</h2></div></div><div className="manifest-meta"><Fingerprint size={16} /> DETERMINISTIC SHA-256 <span>•</span> {plan?.manifest.signature ? "POLICY SIGNED" : "UNSIGNED"}</div></div>
          {plan && <WeighTicket plan={plan} />}
          <details className="raw-json">
            <summary>Raw JSON · Policy manifest / Squads batch</summary>
            <div className="manifest-content"><div className="manifest-explainer"><div className="manifest-orb"><Fingerprint size={28} /></div><h3>Built for accountability.</h3><p>A reproducible policy fingerprint and a Squads preparation template, ready for your review.</p><div className="manifest-warning"><ShieldCheck size={15} /> {plan?.manifest.signature ? "Policy signed; template not executable" : "Policy unsigned; template not executable"}</div></div><div className="code-window"><div className="code-toolbar"><div className="tabs" role="tablist" aria-label="Raw output format"><button id="manifest-tab" role="tab" aria-selected={tab === "manifest"} aria-controls="json-preview" tabIndex={tab === "manifest" ? 0 : -1} className={tab === "manifest" ? "selected" : ""} onKeyDown={(event) => { if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); setTab("squads"); document.getElementById("squads-tab")?.focus(); } }} onClick={() => setTab("manifest")}>Policy manifest</button><button id="squads-tab" role="tab" aria-selected={tab === "squads"} aria-controls="json-preview" tabIndex={tab === "squads" ? 0 : -1} className={tab === "squads" ? "selected" : ""} onKeyDown={(event) => { if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); setTab("manifest"); document.getElementById("manifest-tab")?.focus(); } }} onClick={() => setTab("squads")}>Squads batch</button></div><div className="export-buttons"><button className="copy-button" onClick={copyPreview} disabled={!preview || (tab === "squads" && !canExportSquads)}>{copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "COPIED" : "COPY"}</button><button className="copy-button" onClick={downloadPreview} disabled={!preview || (tab === "squads" && !canExportSquads)}><Download size={13} /> DOWNLOAD</button><span className="copy-status" role="status">{copied ? "Copied" : ""}</span></div></div><pre id="json-preview" tabIndex={0} role="region" aria-label="Raw JSON preview" aria-labelledby={tab === "manifest" ? "manifest-tab" : "squads-tab"}>{preview || (plan ? "// Squads export is blocked for simulated, stale, or unverified plans." : "// A valid plan will appear here.")}</pre></div></div>
          </details>
        </section>
        <footer><div className="footer-brand"><Scale size={14} /> TARE <span> / </span> PRECISION FOR EVERY PAYOUT</div><a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">Data powered by CoinGecko API</a><div className="footer-version">V 0.1.0 <span>●</span> {loading ? "UPDATING" : plan?.market.stale ? "STALE DATA" : plan?.mode === "live" ? "LIVE DATA" : plan?.mode === "demo" ? "SIMULATED" : "CALIBRATING"}</div></footer>
      </div>
    </main>
  );
}
