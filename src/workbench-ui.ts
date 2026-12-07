import { OFFLINE_PROOF_PACK_DISCLAIMER } from "./audit-proof-pack.js";
import { WORKBENCH_CLIENT_SCRIPT } from "./workbench-client.js";
import { WORKBENCH_STYLES } from "./workbench-styles.js";

export interface VerificationWorkbenchHtmlOptions {
  gatewayTitle?: string;
  didisBaseUrl?: string;
  networkCaip2?: string;
  operatorRootDid?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function truncateMiddle(raw: string, head = 18, tail = 8): string {
  if (raw.length <= head + tail + 3) {
    return raw;
  }
  return `${raw.slice(0, head)}…${raw.slice(-tail)}`;
}

export function renderVerificationWorkbenchHtml(
  options?: VerificationWorkbenchHtmlOptions,
): string {
  const title = escapeHtml(
    options?.gatewayTitle ?? "Concordium × DID.is Verification Workbench",
  );
  const didisBaseUrl = escapeHtml(options?.didisBaseUrl ?? "https://did.is/api");
  const networkCaip2 = escapeHtml(
    options?.networkCaip2 ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  );
  const rawOperatorRoot = options?.operatorRootDid ?? "did:web:did.is";
  const operatorRootDid = escapeHtml(rawOperatorRoot);
  const operatorRootShort = escapeHtml(truncateMiddle(rawOperatorRoot, 18, 8));
  const operatorRootSvgShort = escapeHtml(truncateMiddle(rawOperatorRoot, 11, 5));
  const offlineProofPackDisclaimer = escapeHtml(OFFLINE_PROOF_PACK_DISCLAIMER);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%23101113'/%3E%3Ccircle cx='8' cy='8' r='4.2' fill='%23f6f5f1'/%3E%3C/svg%3E" />
  <script>
    try {
      const saved = localStorage.getItem("didis-theme");
      if (saved === "dark") document.documentElement.classList.add("dark");
    } catch {}
  </script>
  <style>${WORKBENCH_STYLES}</style>
</head>
<body data-wb-ready="false" data-wb-busy="false">
  <a href="#main" class="sr-only">Skip to content</a>

  <header class="masthead">
    <div class="masthead-inner">
      <div class="brand-cluster">
        <a href="https://did.is" target="_blank" rel="noopener noreferrer" class="display brand-link" aria-label="DID.is">DID.is</a>
        <span class="brand-divider">/</span>
        <a href="/" class="brand-sub" style="text-decoration:none;color:var(--ink)">Concordium</a>
        <span class="brand-divider">/</span>
        <span class="brand-sub">Workbench</span>
      </div>
      <nav class="nav-links" aria-label="Workbench sections">
        <a href="#section-workflow">§01 Guided Gate</a>
        <a href="#section-planes">§02 Orthogonal Planes</a>
        <a href="#section-vectors">§03 Vectors V01–V12</a>
        <a href="#section-receipt">§04 JCS Receipt</a>
        <a href="#section-killer">§05 Safeguards</a>
      </nav>
      <div class="masthead-actions">
        <a href="/" class="btn btn-sm btn-primary">← Overview</a>
        <button type="button" class="btn btn-sm btn-ghost mono" data-wb-modal="agent-card">Agent Card</button>
        <button id="wb-theme-toggle" type="button" class="btn btn-sm icon-btn" aria-label="Toggle paper and graphite theme" title="Switch paper / graphite theme">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="5"></circle>
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path>
          </svg>
        </button>
      </div>
    </div>
  </header>

  <div class="subnav-return-bar">
    <div class="subnav-return-inner">
      <a href="/" class="subnav-return-link">← Back to Concordium Service Home</a>
      <span class="mono" style="font-size:0.72rem;color:var(--ink-3)">Deep Security Lab · 12 Adversarial Vectors &amp; Safeguard Rig</span>
    </div>
  </div>

  <main id="main" class="shell">
    <section class="hero-grid" aria-labelledby="wb-hero-heading">
      <div>
        <div class="eyebrow">STANDALONE ADAPTER · ZERO CORE MUTATION · NO PAY-TO-VERIFY</div>
        <h1 id="wb-hero-heading" class="display hero-title">Institutional Agent Execution &amp; Settlement Workbench</h1>
        <p class="hero-lead">
          Verify on-chain Concordium CIS-8004 agent registration, caller-anchored ISO 17442-2 LEI X.509 certificates, and finite human delegation leases <em>before</em> issuing an x402 V2 payment challenge or invoking a wrapped domain tool. Categorical verdicts only—never numeric trust scores.
        </p>
        <div class="pill-row">
          <span class="pill"><span class="pill-label">EVIDENCE CLASS:</span> ISOLATED DETERMINISTIC SANDBOX</span>
          <span class="pill"><span class="pill-label">NETWORK:</span> ${networkCaip2}</span>
          <span class="pill" title="${operatorRootDid}"><span class="pill-label">ROOT:</span> ${operatorRootShort}</span>
          <span class="pill"><span class="pill-label">UPSTREAM:</span> ${didisBaseUrl}</span>
        </div>
        <div class="notice" style="margin-top:1.1rem">
          <div class="notice-title">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="var(--accent)"/></svg>
            Evidence Boundary Disclosure
          </div>
          <div class="notice-body">
            Interactive controls below run inside an isolated per-session deterministic rig exercising the real <code>createConcordiumTrustedGatewayApp</code>, <code>createDidisGuard</code>, <code>ConcordiumTrustedBuyerClient</code>, and Ed25519 <code>@concordium/web-sdk</code> V1 sponsored transactions without mutating live state.
          </div>
        </div>
      </div>

      <div class="plaque dot-matrix regmarks" aria-label="Architecture and Dispatch Boundary Illustration">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.75rem;flex-wrap:wrap">
          <span class="eyebrow">ILLUSTRATION · ACTOR DELEGATION VS COMPUTED DISPATCH GATE</span>
          <span class="mono" style="font-size:0.72rem;color:var(--ink-3)">Advisory Diagram (Not Live Proof)</span>
        </div>
        <svg class="diagram-svg" viewBox="0 0 580 264" role="img" aria-label="Separation between advisory actor delegation context and enforced pre-payment gateway dispatch boundary">
          <rect x="8" y="10" width="256" height="244" fill="var(--paper)" stroke="var(--rule-strong)" stroke-dasharray="3 2"/>
          <text x="20" y="31" font-family="Geist Mono, monospace" font-size="9.5" font-weight="600" fill="var(--ink-2)" letter-spacing="0.8">ADVISORY / EXTERNAL CONTEXT</text>

          <rect x="20" y="46" width="232" height="52" fill="var(--surface)" stroke="var(--rule-strong)"/>
          <text x="30" y="66" font-family="Geist Sans, sans-serif" font-size="10.8" font-weight="600" fill="var(--ink)">Human Operator (${operatorRootSvgShort})</text>
          <text x="30" y="84" font-family="Geist Mono, monospace" font-size="9.2" fill="var(--ink-2)">Finite scope + approvalDeadline</text>

          <rect x="20" y="112" width="232" height="52" fill="var(--surface)" stroke="var(--rule-strong)"/>
          <text x="30" y="132" font-family="Geist Sans, sans-serif" font-size="11.2" font-weight="600" fill="var(--ink)">CIS-8004 Registry &amp; LEI x5c</text>
          <text x="30" y="150" font-family="Geist Mono, monospace" font-size="9.2" fill="var(--ink-2)">Card SHA-256 + OID 1.3.6.1.4.1.52266.1</text>

          <rect x="20" y="178" width="232" height="54" fill="var(--surface)" stroke="var(--rule-strong)"/>
          <text x="30" y="198" font-family="Geist Sans, sans-serif" font-size="11.2" font-weight="600" fill="var(--ink)">x402 V2 Buyer Client</text>
          <text x="30" y="216" font-family="Geist Mono, monospace" font-size="9.2" fill="var(--ink-2)">Verifies JCS receipt before V1 tx sign</text>

          <rect x="284" y="10" width="288" height="244" fill="var(--paper)" stroke="var(--accent)" stroke-width="1.5"/>
          <text x="296" y="31" font-family="Geist Mono, monospace" font-size="9.5" font-weight="600" fill="var(--accent)" letter-spacing="0.8">ENFORCED GATEWAY DISPATCH BOUNDARY</text>

          <rect x="298" y="46" width="260" height="54" fill="var(--surface)" stroke="var(--rule-strong)"/>
          <text x="308" y="66" font-family="Geist Mono, monospace" font-size="10.5" font-weight="600" fill="var(--ink)">1. Orthogonal Planes C + L + G</text>
          <text x="308" y="84" font-family="Geist Sans, sans-serif" font-size="10.2" fill="var(--ink-2)">Non-PASS → HTTP 403 (0 x402, 0 handler)</text>

          <rect x="298" y="113" width="260" height="52" fill="var(--surface)" stroke="var(--rule-strong)"/>
          <text x="308" y="133" font-family="Geist Mono, monospace" font-size="10.5" font-weight="600" fill="var(--ink)">2. Concordium x402 V2 Settlement</text>
          <text x="308" y="151" font-family="Geist Sans, sans-serif" font-size="10.2" fill="var(--ink-2)">Sponsored V1 co-sign &amp; finality check</text>

          <rect x="298" y="178" width="260" height="54" fill="var(--surface)" stroke="var(--ok)" stroke-width="1.4"/>
          <text x="308" y="198" font-family="Geist Mono, monospace" font-size="10.5" font-weight="600" fill="var(--ok)">3. createDidisGuard().wrap(handler)</text>
          <text x="308" y="216" font-family="Geist Sans, sans-serif" font-size="10.2" fill="var(--ink-2)">Post-await JCS pin + deadline re-check</text>

          <path d="M252 72 L296 72 M252 138 L296 86 M252 205 L296 139" stroke="var(--ink-3)" stroke-width="1.3" fill="none"/>
        </svg>
      </div>
    </section>

    <!-- Live Concordium Testnet Verification Strip -->
    <section class="live-proof-strip regmarks" aria-label="Verified Live Concordium Testnet Evidence">
      <div class="live-proof-header">
        <div class="live-proof-title-group">
          <span class="state-tag tone-ok">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg>
            <span>LIVE TESTNET VERIFIED · GREEN BADGE ACTIVE</span>
          </span>
          <span class="eyebrow">REAL ON-CHAIN REGISTRATION &amp; SPONSORED X402 SETTLEMENT PROOF</span>
        </div>
        <div class="live-proof-actions">
          <button type="button" class="btn btn-sm mono" data-wb-modal="live-badge">Inspect Green Badge</button>
          <button type="button" class="btn btn-sm btn-ghost mono" data-wb-modal="live-pack" data-pack-src="/assets/live-testnet-proof-pack.json">Inspect Live Proof Pack</button>
        </div>
      </div>
      <div class="live-proof-grid">
        <div class="live-proof-cell">
          <div class="eyebrow">CIS-8004 AGENT TOKEN</div>
          <div class="live-proof-cell-val">JyP9VfJwtqNA1veCzAQ9N</div>
          <div class="live-proof-cell-sub">tokenId 1630 · contract 12802.0 · Active</div>
        </div>
        <div class="live-proof-cell">
          <div class="eyebrow">AGENT CARD SHA-256</div>
          <div class="live-proof-cell-val" title="eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e">eb007e4f6f694a3f…6c32dd97e</div>
          <div class="live-proof-cell-sub">100% byte-exact match on Testnet</div>
        </div>
        <div class="live-proof-cell">
          <div class="eyebrow">LIVE X402 V1 SETTLEMENT TX</div>
          <div class="live-proof-cell-val" title="c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1">c3753b99501574d5…6d031bb1</div>
          <div class="live-proof-cell-sub">Block 51621583 · 0.1 CCD · Buyer gas 0 CCD</div>
        </div>
        <div class="live-proof-cell">
          <div class="eyebrow">AIR-GAPPED BUNDLE SHA-256</div>
          <div class="live-proof-cell-val" title="4c4b5f3fa3b7c4cfa1c9c341c4335f4039e6da1f1762c4be066d2f6372e05405">4c4b5f3fa3b7c4cf…72e05405</div>
          <div class="live-proof-cell-sub">concordium-didis-proof-pack/v1 · 11/11 PASS</div>
        </div>
      </div>
    </section>

    <section id="section-workflow" class="section-block" aria-labelledby="sec01-heading">
      <div class="datum">
        <span class="eyebrow">§01</span>
        <div class="datum-body">
          <h2 id="sec01-heading" class="display" style="font-size:2rem">Concrete Task, Human Approval &amp; Observed Execution</h2>
          <p class="datum-kicker">
            Step through explicit finite operator approval, execute the identical FX quoting task, and inspect measured wrapped-handler calls, buyer signatures, and RFC 8785 receipt hashes.
          </p>
        </div>
        <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap">
          <div class="mode-tabs" role="tablist" aria-label="Time evaluation model">
            <button type="button" role="tab" class="mode-tab" data-wb-control data-eval-mode-tab="LIVE_CURRENT_TIME" aria-selected="true">LIVE_CURRENT_TIME</button>
            <button type="button" role="tab" class="mode-tab" data-wb-control data-eval-mode-tab="HISTORICAL_REPLAY" aria-selected="false">HISTORICAL_REPLAY</button>
          </div>
          <button id="btn-reset-session" type="button" class="btn btn-sm btn-ghost" data-wb-control>Reset Session</button>
        </div>
      </div>

      <p id="wb-time-model-note" class="mono" style="font-size:0.75rem;color:var(--ink-2);margin:0 0 1.15rem"></p>

      <div class="workflow-grid">
        <!-- Column 1: Concrete Task & Human Delegation -->
        <div class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">STEP 1 · EXPLICIT HUMAN LEASE</span>
            <span id="wb-approval-status"></span>
          </div>
          <dl class="fact-list">
            <div class="fact-row">
              <dt>Protected Tool</dt>
              <dd class="mono">treasury_quote_fx (treasury:quote_fx)</dd>
            </div>
            <div class="fact-row">
              <dt>Operator Root</dt>
              <dd id="wb-operator-root" class="mono">did:web:did.is</dd>
            </div>
            <div class="fact-row">
              <dt>Pinned JCS SHA</dt>
              <dd id="wb-pin-sha" class="mono">—</dd>
            </div>
          </dl>

          <div class="scope-group" role="group" aria-label="Delegation capability scope">
            <button type="button" class="scope-option" data-wb-control data-scope-choice="fx_quote" aria-pressed="true">
              <div>
                <span class="scope-option-title">Full Quote Scope (Read + FX Quote)</span>
                <span class="scope-option-sub">Grants [treasury:read_rates, treasury:quote_fx]</span>
              </div>
            </button>
            <button type="button" class="scope-option" data-wb-control data-scope-choice="read_only" aria-pressed="false">
              <div>
                <span class="scope-option-title">Read-Only Scope (Insufficient for FX Quote)</span>
                <span class="scope-option-sub">Grants [treasury:read_rates] → blocks treasury:quote_fx</span>
              </div>
            </button>
          </div>

          <label class="field-label" for="sel-approval-ttl">Finite Lease Horizon (approvalDeadline)</label>
          <select id="sel-approval-ttl" class="select-control" data-wb-control>
            <option value="180">+180 seconds (Fresh 3-minute operator lease)</option>
            <option value="30">+30 seconds (Short-lived lease)</option>
            <option value="-30">-30 seconds (Already expired deadline test)</option>
          </select>

          <div class="button-stack">
            <button id="btn-grant-approval" type="button" class="btn btn-primary" data-wb-control>Issue Fresh Human Approval</button>
            <button id="btn-revoke-approval" type="button" class="btn btn-ghost" data-wb-control>Revoke Lease</button>
          </div>
          <p id="wb-approval-detail" style="margin:0.75rem 0 0;font-size:0.76rem;color:var(--ink-3);line-height:1.45"></p>
        </div>

        <!-- Column 2: Same-Task Attempt & Adversarial Controls -->
        <div class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">STEP 2 · EXECUTE SAME TASK</span>
            <span id="wb-step2-price-pill" class="mono" style="font-size:0.7rem;color:var(--ink-3)">0.1 CCD (100000 atomic)</span>
          </div>

          <div class="control-grid-2">
            <div>
              <label class="field-label" for="sel-fx-pair">FX Pair</label>
              <select id="sel-fx-pair" class="select-control" data-wb-control>
                <option value="EUR/USD">EUR/USD</option>
                <option value="GBP/USD">GBP/USD</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="inp-notional">Notional (USD)</label>
              <input id="inp-notional" type="number" class="input-control" value="250000" min="1000" step="1000" data-wb-control />
            </div>
          </div>

          <div style="margin-top:0.65rem">
            <label class="field-label" for="sel-lei-preset">Counterparty LEI Credential Carrier</label>
            <select id="sel-lei-preset" class="select-control" data-wb-control>
              <option value="lei-confirmed">Anchored ISO 17442-2 x5c (506700GE1G29325QX363 · ACTIVE)</option>
              <option value="rogue-ca-unanchored">Rogue Unanchored CA x5c (INDETERMINATE)</option>
              <option value="lei-lapsed">GLEIF Lapsed Registration (004L5FPTUREIWK9T2N63 · FAIL)</option>
              <option value="claim-spoof">Plain JSON LEI Claim Spoof — No x5c (INDETERMINATE)</option>
              <option value="w3c-unbound">Unbound W3C VC Issuer (INDETERMINATE)</option>
            </select>
          </div>

          <div class="control-stack" style="margin-top:0.65rem">
            <div>
              <label class="field-label" for="sel-transport-mode">x402 Transport Mode</label>
              <select id="sel-transport-mode" class="select-control" data-wb-control>
                <option value="buyer_auto_x402">Buyer Preflight → Verify Receipt → Auto Sign</option>
                <option value="unpaid_probe">Unpaid Probe Only (Expect HTTP 402 if PASS)</option>
                <option value="preattached_payment">Pre-Attach Payment Signature on First Call</option>
                <option value="expired_sponsored_tx">Expired Sponsored V1 Tx (Settlement Reject)</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="sel-tool-drift">MCP Tool Definition Integrity</label>
              <select id="sel-tool-drift" class="select-control" data-wb-control>
                <option value="clean">Pinned Canonical Schema (Clean)</option>
                <option value="static_drift">Static Schema Drift (Pre-Check Block)</option>
                <option value="toctou_rugpull">Post-Await TOCTOU Mutation (Wrap Block)</option>
              </select>
            </div>
          </div>

          <label style="display:flex;align-items:center;gap:0.5rem;margin-top:0.7rem;font-size:0.79rem;color:var(--ink-2);cursor:pointer">
            <input id="chk-tamper-card" type="checkbox" data-wb-control />
            <span>Tamper 1 byte of served CIS-8004 Agent Card JSON (<code>CARD_HASH_MISMATCH</code>)</span>
          </label>

          <div class="button-stack" style="margin-top:0.95rem">
            <button id="btn-run-invoke" type="button" class="btn btn-accent" data-wb-control>Invoke Protected Tool (/v1/agent/invoke)</button>
            <button id="btn-run-evaluate" type="button" class="btn" data-wb-control>Unpaid Evaluate (/v1/trust/evaluate)</button>
          </div>
        </div>

        <!-- Column 3: Measured Outcome -->
        <div class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">STEP 3 · OBSERVED MEASUREMENT</span>
            <span id="wb-session-id" class="mono" style="font-size:0.68rem;color:var(--ink-3)">—</span>
          </div>

          <div id="wb-outcome-empty" class="plaque-sunken" style="font-size:0.82rem;color:var(--ink-2)">
            No action executed for the current approval state yet. Issue a human approval lease in Step 1 (or leave unapproved to observe fail-closed blocking) and run Step 2.
          </div>

          <div id="wb-outcome-card" hidden>
            <div id="wb-outcome-notice" class="notice">
              <div id="wb-outcome-headline" class="notice-title"></div>
              <div id="wb-outcome-summary" class="notice-body"></div>
            </div>

            <dl class="fact-list" style="margin-top:0.8rem">
              <div class="fact-row">
                <dt>HTTP Response</dt>
                <dd id="obs-http-status" class="mono">—</dd>
              </div>
              <div class="fact-row">
                <dt>Wrapped Handler</dt>
                <dd id="obs-handlers-call" class="mono" style="font-weight:600">—</dd>
              </div>
              <div class="fact-row">
                <dt>Buyer Signatures</dt>
                <dd id="obs-sigs-call" class="mono">—</dd>
              </div>
              <div class="fact-row">
                <dt>x402 Challenged</dt>
                <dd id="obs-x402-challenged" class="mono">—</dd>
              </div>
              <div class="fact-row">
                <dt>CCD Settlement</dt>
                <dd id="obs-settled" class="mono">—</dd>
              </div>
              <div class="fact-row">
                <dt>JCS Receipt Hash</dt>
                <dd id="obs-jcs-valid" class="mono">—</dd>
              </div>
            </dl>
          </div>
        </div>
      </div>

      <!-- Cumulative Session Telemetry Strip -->
      <div class="counter-strip" aria-label="Session cumulative counters">
        <div class="counter-cell">
          <div class="eyebrow">WRAPPED HANDLER RUNS</div>
          <div id="cnt-handlers-total" class="counter-val">0</div>
        </div>
        <div class="counter-cell">
          <div class="eyebrow">BUYER V1 SIGNATURES</div>
          <div id="cnt-sigs-total" class="counter-val">0</div>
        </div>
        <div class="counter-cell">
          <div class="eyebrow">X402 SETTLEMENTS</div>
          <div id="cnt-settled-total" class="counter-val">0</div>
        </div>
        <div class="counter-cell">
          <div class="eyebrow">BLOCKED INVOCATIONS</div>
          <div id="cnt-blocked-total" class="counter-val">0</div>
        </div>
        <div class="counter-cell">
          <div class="eyebrow">UNPAID EVALUATIONS</div>
          <div id="cnt-eval-total" class="counter-val">0</div>
        </div>
      </div>
    </section>

    <!-- §02 Orthogonal Planes -->
    <section id="section-planes" class="section-block" aria-labelledby="sec02-heading">
      <div class="datum">
        <span class="eyebrow">§02</span>
        <div class="datum-body">
          <h2 id="sec02-heading" class="display" style="font-size:2rem">Orthogonal Verification Planes (Fail-Closed Composition)</h2>
          <p class="datum-kicker">
            Each plane produces an independent categorical verdict (<code>PASS</code>, <code>FAIL</code>, <code>INDETERMINATE</code>, or <code>SKIP</code>) accompanied by distinct geometry, tone, and text.
          </p>
        </div>
      </div>

      <div class="planes-grid">
        <article class="plaque">
          <div class="step-badge">
            <span class="eyebrow">PLANE C · CONCORDIUM CIS-8004</span>
            <span id="plane-c-tag"></span>
          </div>
          <dl class="fact-list">
            <div class="fact-row"><dt>Token / Contract</dt><dd id="plane-c-token" class="mono">—</dd></div>
            <div class="fact-row"><dt>Registry &amp; Card</dt><dd id="plane-c-status" class="mono">—</dd></div>
            <div class="fact-row"><dt>Raw SHA-256</dt><dd id="plane-c-hash" class="mono">—</dd></div>
          </dl>
        </article>

        <article class="plaque">
          <div class="step-badge">
            <span class="eyebrow">PLANE L · ORGANIZATION LEI X5C</span>
            <span id="plane-l-tag"></span>
          </div>
          <dl class="fact-list">
            <div class="fact-row"><dt>Expected LEI</dt><dd id="plane-l-lei" class="mono">—</dd></div>
            <div class="fact-row"><dt>Anchor &amp; Carrier</dt><dd id="plane-l-anchor" class="mono">—</dd></div>
            <div class="fact-row"><dt>GLEIF Status</dt><dd id="plane-l-gleif">—</dd></div>
          </dl>
        </article>

        <article class="plaque">
          <div class="step-badge">
            <span class="eyebrow">PLANE G · EXECUTION GUARD</span>
            <span id="plane-g-tag"></span>
          </div>
          <dl class="fact-list">
            <div class="fact-row"><dt>Guard Decision</dt><dd id="plane-g-decision" class="mono">—</dd></div>
            <div class="fact-row"><dt>Finite Deadline</dt><dd id="plane-g-deadline" class="mono">—</dd></div>
            <div class="fact-row"><dt>Verification</dt><dd id="plane-g-detail">—</dd></div>
          </dl>
        </article>
      </div>
    </section>

    <!-- §03 Scenario Vector Matrix V01-V12 -->
    <section id="section-vectors" class="section-block" aria-labelledby="sec03-heading">
      <div class="datum">
        <span class="eyebrow">§03</span>
        <div class="datum-body">
          <h2 id="sec03-heading" class="display" style="font-size:2rem">Anti-Spoofing Scenario Matrix (V01–V12)</h2>
          <p class="datum-kicker">
            Execute any canonical specification vector against the real gateway and buyer rig to verify pre-payment short-circuiting, LEI anti-spoofing, and TOCTOU protection.
          </p>
        </div>
      </div>

      <div class="plaque">
        <div class="ledger-frame">
          <table class="ledger ledger-stack-lg">
            <thead>
              <tr>
                <th>Vector</th>
                <th>Verdict</th>
                <th>Planes (C · L · G)</th>
                <th>Gate &amp; Handler</th>
                <th>Anti-Spoofing Claim</th>
                <th>Run</th>
              </tr>
            </thead>
            <tbody id="wb-vectors-tbody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- §04 Receipt Inspector -->
    <section id="section-receipt" class="section-block" aria-labelledby="sec04-heading">
      <div class="datum">
        <span class="eyebrow">§04</span>
        <div class="datum-body">
          <h2 id="sec04-heading" class="display" style="font-size:2rem">RFC 8785 Canonical Audit Receipt Inspector</h2>
          <p class="datum-kicker">
            Every evaluation and invocation emits a deterministic <code>concordium-didis-receipt/v1</code> JSON receipt hashed under <code>rfc8785-binary64-v1</code> with explicit non-claims.
          </p>
        </div>
      </div>

      <div class="inspector-grid">
        <div class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">RECEIPT METADATA &amp; LIMITATIONS</span>
            <span id="rcpt-mode-tag"></span>
          </div>
          <dl class="fact-list">
            <div class="fact-row">
              <dt>Schema</dt>
              <dd class="mono">concordium-didis-receipt/v1</dd>
            </div>
            <div class="fact-row">
              <dt>JCS Profile</dt>
              <dd class="mono">rfc8785-binary64-v1</dd>
            </div>
            <div class="fact-row">
              <dt>receiptSha256</dt>
              <dd id="rcpt-sha256" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>Subject Agent</dt>
              <dd id="wb-agent-did" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>CIS-8004 Token</dt>
              <dd id="wb-token-addr" class="mono">—</dd>
            </div>
          </dl>

          <div id="rcpt-replay-box" class="notice notice-warn" hidden>
            <div class="notice-title">Historical Replay Disclaimer</div>
            <div id="rcpt-replay-text" class="notice-body"></div>
          </div>

          <div style="margin-top:0.9rem">
            <div class="eyebrow" style="margin-bottom:0.4rem">EXPLICIT STANDARD LIMITATIONS</div>
            <ul id="rcpt-limitations" style="margin:0;padding-left:1.15rem;font-size:0.78rem;color:var(--ink-2);line-height:1.5">
              <li>Pre-execution check and x402 settlement do not verify off-chain business performance after response delivery.</li>
              <li>Organization LEI validation relies on operator-configured X.509 roots and the dated GLEIF Golden Copy snapshot; EU QTSP trusted lists are not checked.</li>
              <li>CIS-8004, CIS-8, did:ccd, and x402 are ecosystem/draft specifications, not published ISO/W3C recommendations.</li>
            </ul>
          </div>
        </div>

        <div class="plaque">
          <div class="step-badge">
            <span class="eyebrow">CANONICAL RECEIPT PAYLOAD</span>
            <span class="mono" style="font-size:0.68rem;color:var(--ink-3)">UTF-8 JSON</span>
          </div>
          <pre id="rcpt-json-pre" class="json-pre">// Canonical AuditReceipt JSON (concordium-didis-receipt/v1) will appear here.</pre>
        </div>
      </div>
    </section>

    <!-- §05 Institutional Killer Safeguards & Air-Gapped Proof Pack -->
    <section id="section-killer" class="section-block" aria-labelledby="sec05-heading">
      <div class="datum">
        <span class="eyebrow">§05</span>
        <div class="datum-body">
          <h2 id="sec05-heading" class="display" style="font-size:2rem">Institutional Killer Safeguards &amp; Air-Gapped Proof Pack</h2>
          <p class="datum-kicker">
            Session-isolated emergency kill-switch webhooks, multi-asset pre-signature spend guardrails (<code>CCD</code> / <code>USDR</code> / <code>EURR</code>), mutual DID ↔ Concordium binding, and zero-network RFC 8785 proof-pack verification. Active safeguards below immediately govern protected invocation in <code>§01</code>.
          </p>
        </div>
      </div>

      <div class="killer-grid">
        <!-- Card 1: Counterparty Kill-Switch -->
        <article id="card-killswitch" class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">CARD 1 · COUNTERPARTY KILL-SWITCH</span>
            <span id="ks-status-tag"></span>
          </div>
          <div class="pill-row" style="margin-top:0;margin-bottom:0.75rem">
            <span class="pill">concordium-didis-killswitch/v1</span>
            <span id="ks-verify-tag"></span>
          </div>

          <label class="field-label" for="sel-ks-reason">Emergency Trip Reason Code</label>
          <select id="sel-ks-reason" class="select-control" data-wb-control>
            <option value="MANUAL_EMERGENCY_TRIP">MANUAL_EMERGENCY_TRIP — Operator Emergency Halt</option>
            <option value="CIS8004_INACTIVE_OR_REVOKED">CIS8004_INACTIVE_OR_REVOKED — On-Chain Registry Revoked</option>
            <option value="AGENT_CARD_HASH_DRIFT">AGENT_CARD_HASH_DRIFT — Raw Card SHA-256 Drift</option>
            <option value="LEI_NOT_ACTIVE_OR_MISMATCH">LEI_NOT_ACTIVE_OR_MISMATCH — GLEIF Status Lapsed</option>
            <option value="DID_WATCH_CHANGE_ALERT">DID_WATCH_CHANGE_ALERT — DID.is Watch Alert</option>
            <option value="BIDIRECTIONAL_BINDING_BROKEN">BIDIRECTIONAL_BINDING_BROKEN — Mutual Binding Broken</option>
          </select>

          <div class="button-stack">
            <button id="btn-ks-trip" type="button" class="btn btn-danger" data-wb-control>Sign &amp; Trip Kill-Switch</button>
            <button id="btn-ks-clear" type="button" class="btn" data-wb-control>Sign &amp; Clear</button>
          </div>

          <dl class="fact-list" style="margin-top:0.85rem">
            <div class="fact-row">
              <dt>Active Kills</dt>
              <dd id="ks-active-count" class="mono">0</dd>
            </div>
            <div class="fact-row">
              <dt>Target / Reason</dt>
              <dd id="ks-reason-detail" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>JCS SHA-256</dt>
              <dd id="ks-jcs-digest" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>HMAC-SHA256</dt>
              <dd id="ks-hmac-sig" class="mono">—</dd>
            </div>
          </dl>
        </article>

        <!-- Card 2: Multi-Asset Pre-Signature Spend Guard -->
        <article id="card-spend-guard" class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">CARD 2 · MULTI-ASSET SPEND GUARD</span>
            <span id="sp-decision-tag"></span>
          </div>

          <div class="control-grid-2">
            <div>
              <label class="field-label" for="sel-sp-asset">Concordium Asset</label>
              <select id="sel-sp-asset" class="select-control" data-wb-control>
                <option value="CCD">CCD (Native · 6 decimals)</option>
                <option value="USDR">USDR (PLT · 6 decimals)</option>
                <option value="EURR">EURR (PLT · 6 decimals)</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="sel-sp-payto-mode">Recipient PayTo Allowlist</label>
              <select id="sel-sp-payto-mode" class="select-control" data-wb-control>
                <option value="allow_sandbox">Allowlisted Sandbox PayTo</option>
                <option value="block_sandbox">Restrict Allowlist (Trigger PAY_TO_NOT_ALLOWLISTED)</option>
              </select>
            </div>
          </div>

          <div class="control-grid-3" style="margin-top:0.65rem">
            <div>
              <label class="field-label" for="inp-sp-amount">Requested Amt</label>
              <input id="inp-sp-amount" type="text" inputmode="decimal" class="input-control" value="0.1" data-wb-control />
            </div>
            <div>
              <label class="field-label" for="inp-sp-max-tx">Per-Tx Cap</label>
              <input id="inp-sp-max-tx" type="text" inputmode="decimal" class="input-control" value="0.5" data-wb-control />
            </div>
            <div>
              <label class="field-label" for="inp-sp-max-daily">24h Daily Cap</label>
              <input id="inp-sp-max-daily" type="text" inputmode="decimal" class="input-control" value="1" data-wb-control />
            </div>
          </div>

          <div class="button-stack">
            <button id="btn-sp-apply" type="button" class="btn btn-primary" data-wb-control>Apply Policy / Dry-Run Check</button>
            <button id="btn-sp-reset-ledger" type="button" class="btn btn-ghost" data-wb-control>Clear Session Ledger</button>
          </div>

          <div class="spend-meter-wrap" aria-label="Factual cumulative session spend ratio">
            <div class="spend-meter-head">
              <span class="eyebrow">CUMULATIVE 24H BUDGET USED (ATOMIC RATIO)</span>
              <span id="sp-meter-ratio" class="spend-meter-ratio">0 / 1 CCD (0 / 1000000 atomic)</span>
            </div>
            <div class="spend-meter-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="sp-meter-bar">
              <div id="sp-meter-fill" class="spend-meter-fill" data-over-cap="false"></div>
            </div>
          </div>

          <dl class="fact-list" style="margin-top:0.75rem">
            <div class="fact-row">
              <dt>Violation Code</dt>
              <dd id="sp-violation-code" class="mono">NONE</dd>
            </div>
            <div class="fact-row">
              <dt>Remaining 24h</dt>
              <dd id="sp-remaining-daily" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>Dry-Run Check</dt>
              <dd id="sp-decision-detail">—</dd>
            </div>
          </dl>
        </article>

        <!-- Card 3: Bidirectional DID <-> Concordium Binding -->
        <article id="card-binding" class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">CARD 3 · BIDIRECTIONAL DID ↔ CONCORDIUM BINDING</span>
            <span id="bind-status-tag"></span>
          </div>
          <div class="pill-row" style="margin-top:0;margin-bottom:0.75rem">
            <span class="pill">concordium-didis-binding/v1</span>
          </div>

          <label class="field-label" for="sel-bind-preset">Mutual Identity Binding Preset</label>
          <select id="sel-bind-preset" class="select-control" data-wb-control>
            <option value="VALID_MUTUAL_BINDING">Mutual Bound (Forward DID ∩ Reverse Badge ∩ PayTo)</option>
            <option value="MISSING_FORWARD_DID_CLAIM">Missing DID Forward Claim (FORWARD_DID_TO_CONCORDIUM_UNDECLARED)</option>
            <option value="REVERSE_BADGE_OWNER_MISMATCH">Badge Owner Drift (ON_CHAIN_OWNER_MISMATCH)</option>
            <option value="UNBOUND_PAYTO_ACCOUNT">Unbound PayTo Account (PAYTO_ACCOUNT_UNBOUND)</option>
          </select>

          <div class="button-stack">
            <button id="btn-bind-verify" type="button" class="btn btn-primary" data-wb-control>Verify Binding</button>
          </div>

          <div class="binding-checks-grid" aria-label="Forward and reverse binding check breakdown">
            <div class="binding-check-item"><span class="binding-check-label">DID Resolved</span><span id="bind-chk-did"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">Forward DID → CCD</span><span id="bind-chk-forward"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">CIS-8004 / CIS-8 Contracts</span><span id="bind-chk-contracts"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">On-Chain Owner Match</span><span id="bind-chk-owner"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">Reverse Badge → DID</span><span id="bind-chk-reverse"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">Account Intersection</span><span id="bind-chk-intersect"></span></div>
            <div class="binding-check-item"><span class="binding-check-label">x402 PayTo Bound</span><span id="bind-chk-payto"></span></div>
          </div>

          <dl class="fact-list" style="margin-top:0.75rem">
            <div class="fact-row">
              <dt>Error Code</dt>
              <dd id="bind-error-code" class="mono">NONE</dd>
            </div>
            <div class="fact-row">
              <dt>Verification</dt>
              <dd id="bind-detail">—</dd>
            </div>
          </dl>
        </article>

        <!-- Card 4: Air-Gapped Offline Audit Proof Pack -->
        <article id="card-proof-pack" class="plaque regmarks">
          <div class="step-badge">
            <span class="eyebrow">CARD 4 · AIR-GAPPED OFFLINE AUDIT PROOF PACK</span>
            <span id="pp-status-tag"></span>
          </div>
          <div class="pill-row" style="margin-top:0;margin-bottom:0.75rem">
            <span class="pill">concordium-didis-proof-pack/v1</span>
            <span class="pill">ZERO NETWORK VERIFICATION</span>
          </div>

          <label class="field-label" for="sel-pp-tamper">Tamper Simulation Mode (For Tamper Check Button)</label>
          <select id="sel-pp-tamper" class="select-control" data-wb-control>
            <option value="agent_card_byte">Mutate 1 Byte of Embedded Agent Card (AGENT_CARD_RAW_HASH_MISMATCH)</option>
            <option value="receipt_field">Mutate Receipt Verdict / GLEIF Field (RECEIPT_HASH_MISMATCH)</option>
          </select>

          <div class="button-stack">
            <button id="btn-pp-build" type="button" class="btn btn-primary" data-wb-control>Build &amp; Verify Offline Proof Pack</button>
            <button id="btn-pp-tamper" type="button" class="btn btn-danger" data-wb-control>Simulate Tamper Check</button>
            <button id="btn-pp-download" type="button" class="btn btn-ghost" data-wb-control disabled>Download JSON</button>
          </div>

          <dl class="fact-list" style="margin-top:0.85rem">
            <div class="fact-row">
              <dt>Cached Receipt</dt>
              <dd id="pp-receipt-sha" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>Bundle JCS SHA</dt>
              <dd id="pp-bundle-sha" class="mono">—</dd>
            </div>
            <div class="fact-row">
              <dt>Offline Result</dt>
              <dd id="pp-verify-summary">Click "Build &amp; Verify Offline Proof Pack" to assemble and verify a deterministic bundle.</dd>
            </div>
          </dl>

          <div class="notice" style="margin-top:0.85rem">
            <div class="notice-title">Offline Proof Pack Boundary Disclosure</div>
            <div id="pp-disclaimer-text" class="notice-body">${offlineProofPackDisclaimer}</div>
          </div>
        </article>
      </div>
    </section>

    <footer class="footer-bar">
      <div>DID.is × Concordium Trusted Agent Gateway · Standalone Public-API &amp; SDK Adapter (<code>@didis/client@0.2.8</code>, <code>@x402/concordium@2.32.0</code>)</div>
      <div style="display:flex;gap:1.15rem;flex-wrap:wrap" class="mono">
        <a href="/" style="color:inherit">← Service Overview</a>
        <button type="button" data-wb-modal="agent-card" style="background:none;border:none;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:3px">Agent Card</button>
        <span>Categorical Verdicts Only · Zero Core Mutation</span>
      </div>
    </footer>
  </main>

  <div id="wb-inspector-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="wb-modal-title" hidden>
    <div class="modal-sheet regmarks">
      <div class="inspector-drawer-head">
        <div>
          <span id="wb-modal-eyebrow" class="eyebrow">VERIFIED RECORD</span>
          <h3 id="wb-modal-title" class="inspector-drawer-title">—</h3>
          <p id="wb-modal-lead" class="inspector-drawer-lead">—</p>
        </div>
        <div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap">
          <button id="wb-modal-copy" type="button" class="btn btn-sm btn-ghost mono">Copy JSON</button>
          <button id="wb-modal-download" type="button" class="btn btn-sm btn-ghost mono">Download .json</button>
          <button id="wb-modal-close" type="button" class="btn btn-sm">Close</button>
        </div>
      </div>
      <div id="wb-modal-checks" class="inspector-checks-list"></div>
      <div id="wb-modal-kv" class="inspector-kv-grid"></div>
      <details class="inspector-raw-details">
        <summary>Inspect Formatted Source JSON</summary>
        <pre id="wb-modal-raw" class="code-block" style="margin-top:0.65rem;border-top:1px solid var(--rule);max-height:16rem;overflow:auto">—</pre>
      </details>
    </div>
  </div>

  <script>${WORKBENCH_CLIENT_SCRIPT}</script>
</body>
</html>`;
}
