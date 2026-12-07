import { OFFLINE_PROOF_PACK_DISCLAIMER } from "./audit-proof-pack.js";
import { SHOWCASE_CLIENT_SCRIPT } from "./showcase-client.js";
import { WORKBENCH_STYLES } from "./workbench-styles.js";
import type { VerificationWorkbenchHtmlOptions } from "./workbench-ui.js";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderShowcaseHomeHtml(
  options?: VerificationWorkbenchHtmlOptions,
): string {
  const title = escapeHtml(
    options?.gatewayTitle ?? "Concordium Settlement Gate · DID.is",
  );
  const networkCaip2 = escapeHtml(
    options?.networkCaip2 ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  );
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
      </div>
      <nav class="nav-links" aria-label="Service navigation">
        <a href="#section-demo">Console</a>
        <a href="#section-evidence">On-Chain Proof</a>
        <a href="#section-integrate">SDK</a>
        <a href="/workbench">Security Lab</a>
      </nav>
      <div class="masthead-actions">
        <button type="button" class="btn btn-sm btn-ghost" data-proof-card="agent-card" aria-expanded="false">Agent Card</button>
        <a href="/workbench" class="btn btn-sm btn-primary">Workbench →</a>
        <button id="wb-theme-toggle" type="button" class="btn btn-sm icon-btn" aria-label="Toggle paper and graphite theme" title="Switch paper / graphite theme">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="5"></circle>
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path>
          </svg>
        </button>
      </div>
    </div>
  </header>

  <main id="main" class="shell">
    <!-- Clean DID.is Sub-Service Editorial Hero -->
    <section class="subservice-hero" aria-labelledby="home-hero-heading">
      <div>
        <div class="eyebrow">DID.IS SETTLEMENT EXTENSION · CONCORDIUM CIS-8004 · X402 V2</div>
        <h1 id="home-hero-heading" class="display subservice-title">
          Verify Counterparties Before Your AI Agent Pays
        </h1>
        <p class="subservice-lead">
          Identity, legal entity, and human spend authority—enforced before signing any Concordium <code>x402</code> transaction.
        </p>

        <div class="hero-trust-strip" role="group" aria-label="Live service credentials">
          <button type="button" class="trust-chip-btn" data-proof-card="live-badge" aria-expanded="false">
            <span class="state-tag tone-ok">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg>
              <span>Green Badge #1630</span>
            </span>
          </button>
          <button type="button" class="trust-chip-btn" data-proof-card="agent-card" aria-expanded="false">
            <span>Agent Card Verified</span>
          </button>
          <button type="button" class="trust-chip-btn" data-proof-card="live-pack" aria-expanded="false">
            <span>Tx <code>c3753b99…</code> · 0.1 CCD</span>
          </button>
        </div>
      </div>

      <aside class="hero-passport dot-matrix regmarks" aria-label="Live Concordium Testnet Passport">
        <div class="hero-passport-head">
          <span class="eyebrow" style="color:var(--ink)">LIVE TESTNET PASSPORT</span>
          <span class="state-tag tone-ok">
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg>
            <span>ACTIVE</span>
          </span>
        </div>
        <div class="hero-passport-rows">
          <div class="hero-passport-row">
            <span class="hero-passport-lbl">CIS-8004 Token</span>
            <span class="hero-passport-val">#1630 · JyP9Vf…AQ9N</span>
          </div>
          <div class="hero-passport-row">
            <span class="hero-passport-lbl">Card SHA-256</span>
            <span class="hero-passport-val">eb007e4f…32dd97e</span>
          </div>
          <div class="hero-passport-row">
            <span class="hero-passport-lbl">Sponsored x402</span>
            <span class="hero-passport-val">0.1 CCD · Block 51621583</span>
          </div>
          <div class="hero-passport-row">
            <span class="hero-passport-lbl">Buyer Gas Paid</span>
            <span class="hero-passport-val" style="color:var(--ok)">0 CCD (Sponsor V1)</span>
          </div>
        </div>
        <div class="hero-passport-foot">
          <span class="mono">11/11 JCS Offline Proof</span>
          <button type="button" class="btn btn-sm" data-proof-card="live-pack" aria-expanded="false">Inspect Proof →</button>
        </div>
      </aside>
    </section>

    <!-- Primary Product Surface: Pre-Payment Verification Console -->
    <section id="section-demo" class="console-section" aria-labelledby="console-label">
      <div class="console-frame regmarks">
        <div class="console-header">
          <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
            <span id="console-label" class="eyebrow" style="color:var(--ink)">PRE-PAYMENT GATE CONSOLE</span>
            <span class="mono" style="font-size:0.73rem;color:var(--ink-3)">Tool: <code>treasury_quote_fx</code> · ${networkCaip2}</span>
          </div>
          <div class="console-controls">
            <label for="sc-sel-pair" class="sr-only">Currency pair</label>
            <select id="sc-sel-pair" class="sim-inline-select" data-wb-control>
              <option value="EUR/USD">EUR/USD</option>
              <option value="GBP/USD">GBP/USD</option>
            </select>
            <label for="sc-sel-notional" class="sr-only">Notional amount</label>
            <select id="sc-sel-notional" class="sim-inline-select" data-wb-control>
              <option value="250000">$250,000</option>
              <option value="1000000">$1,000,000</option>
            </select>
            <label for="sc-sel-asset" class="sr-only">Settlement asset</label>
            <select id="sc-sel-asset" class="sim-inline-select" data-wb-control>
              <option value="CCD">0.1 CCD</option>
              <option value="USDR">0.1 USDR</option>
              <option value="EURR">0.1 EURR</option>
            </select>
            <button id="sc-btn-reset" type="button" class="btn btn-sm btn-ghost" data-wb-control>Reset</button>
          </div>
        </div>

        <div class="preset-bar" role="group" aria-label="Verification presets">
          <button type="button" class="preset-btn" data-wb-control data-scenario="approved_settle" data-scenario-tone="ok" aria-pressed="false">
            <span class="state-tag tone-ok">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg>
              <span>Authorize &amp; Settle</span>
            </span>
            <div>
              <div class="preset-title">Approved FX Settlement</div>
              <div class="preset-sub">Valid badge, LEI &amp; lease → settles 0.1 CCD</div>
            </div>
          </button>

          <button type="button" class="preset-btn" data-wb-control data-scenario="unapproved_block" data-scenario-tone="fail" aria-pressed="false">
            <span class="state-tag tone-fail">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g stroke="currentColor" stroke-width="1.6"><rect x="0.8" y="0.8" width="8.4" height="8.4" fill="none"/><path d="M2.5 2.5 L7.5 7.5 M7.5 2.5 L2.5 7.5"/></g></svg>
              <span>Block Pre-Payment</span>
            </span>
            <div>
              <div class="preset-title">No Human Lease</div>
              <div class="preset-sub">Agent acts without operator approval</div>
            </div>
          </button>

          <button type="button" class="preset-btn" data-wb-control data-scenario="fake_lei_spoof" data-scenario-tone="fail" aria-pressed="false">
            <span class="state-tag tone-fail">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g stroke="currentColor" stroke-width="1.6"><rect x="0.8" y="0.8" width="8.4" height="8.4" fill="none"/><path d="M2.5 2.5 L7.5 7.5 M7.5 2.5 L2.5 7.5"/></g></svg>
              <span>Block Spoof</span>
            </span>
            <div>
              <div class="preset-title">Unverified LEI Claim</div>
              <div class="preset-sub">Plain JSON company claim without X.509</div>
            </div>
          </button>

          <button type="button" class="preset-btn" data-wb-control data-scenario="emergency_safeguard" data-scenario-tone="fail" aria-pressed="false">
            <span class="state-tag tone-fail">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g stroke="currentColor" stroke-width="1.6"><rect x="0.8" y="0.8" width="8.4" height="8.4" fill="none"/><path d="M2.5 2.5 L7.5 7.5 M7.5 2.5 L2.5 7.5"/></g></svg>
              <span>Circuit Breaker</span>
            </span>
            <div>
              <div class="preset-title">Emergency Kill-Switch</div>
              <div class="preset-sub">Signed HMAC trip halts approved agent</div>
            </div>
          </button>
        </div>

        <div class="console-body">
          <div class="gate-rail" aria-label="4-stage verification pipeline">
            <div id="sc-stage-1" class="gate-step" data-stage-state="idle">
              <div class="gate-step-top">
                <span class="eyebrow">01 · AGENT</span>
                <span id="sc-stage-1-tag" class="state-tag tone-na"><span>READY</span></span>
              </div>
              <div class="gate-step-name">CIS-8004 Badge</div>
              <div id="sc-stage-1-detail" class="gate-step-meta">On-chain token &amp; card hash</div>
            </div>

            <div id="sc-stage-2" class="gate-step" data-stage-state="idle">
              <div class="gate-step-top">
                <span class="eyebrow">02 · ENTITY</span>
                <span id="sc-stage-2-tag" class="state-tag tone-na"><span>READY</span></span>
              </div>
              <div class="gate-step-name">ISO 17442-2 LEI</div>
              <div id="sc-stage-2-detail" class="gate-step-meta">X.509 chain &amp; active GLEIF</div>
            </div>

            <div id="sc-stage-3" class="gate-step" data-stage-state="idle">
              <div class="gate-step-top">
                <span class="eyebrow">03 · AUTHORITY</span>
                <span id="sc-stage-3-tag" class="state-tag tone-na"><span>READY</span></span>
              </div>
              <div class="gate-step-name">Human Lease &amp; Cap</div>
              <div id="sc-stage-3-detail" class="gate-step-meta">Finite scope, budget &amp; kill-switch</div>
            </div>

            <div id="sc-stage-4" class="gate-step" data-stage-state="idle">
              <div class="gate-step-top">
                <span class="eyebrow">04 · SETTLEMENT</span>
                <span id="sc-stage-4-tag" class="state-tag tone-na"><span>READY</span></span>
              </div>
              <div class="gate-step-name">Sponsored x402</div>
              <div id="sc-stage-4-detail" class="gate-step-meta">0-gas V1 transfer &amp; tool run</div>
            </div>
          </div>

          <div id="sc-outcome-banner" class="verdict-panel" data-outcome-tone="neutral">
            <div>
              <span id="sc-outcome-tag" class="state-tag tone-self"><span>SELECT A PRESET ABOVE</span></span>
              <h2 id="sc-outcome-title" class="verdict-headline">Select a preset to evaluate the gate</h2>
              <p id="sc-outcome-desc" class="verdict-caption">
                Runs the real gateway, LEI verifier, and Concordium <code>x402</code> client in an isolated session.
              </p>
            </div>
            <div class="verdict-stats">
              <div class="verdict-stat-box">
                <div class="verdict-stat-lbl">Decision</div>
                <div id="sc-m-decision" class="verdict-stat-val">Idle</div>
              </div>
              <div class="verdict-stat-box">
                <div class="verdict-stat-lbl">Settled</div>
                <div id="sc-m-payment" class="verdict-stat-val">0 CCD</div>
              </div>
              <div class="verdict-stat-box">
                <div class="verdict-stat-lbl">Tool Runs</div>
                <div id="sc-m-exec" class="verdict-stat-val">0</div>
              </div>
              <button id="sc-btn-inspect-run" type="button" class="btn btn-sm btn-primary" hidden>View Receipt</button>
            </div>
          </div>
        </div>

        <div class="console-footnote">
          <span>Isolated session sandbox · Zero live CCD spent during presets.</span>
          <a href="/workbench" class="mono" style="color:var(--accent);text-decoration:none">Open 12-vector Security Lab →</a>
        </div>
      </div>
    </section>

    <!-- DID.is Style Architectural Hairline Columns -->
    <section class="section-block" aria-labelledby="pillars-heading">
      <div class="datum">
        <span class="eyebrow">§ Architecture</span>
        <div class="datum-body">
          <h2 id="pillars-heading" class="display" style="font-size:2rem">Three gates before a single microCCD moves</h2>
        </div>
      </div>

      <div class="editorial-columns regmarks">
        <div class="editorial-col">
          <div class="editorial-col-num">Gate 01 · Identity</div>
          <div class="editorial-col-title">On-chain agent identity</div>
          <p class="editorial-col-body">
            Verifies Concordium CIS-8004 registration, active token status, and byte-exact Agent Card SHA-256 before issuing a payment challenge.
          </p>
        </div>
        <div class="editorial-col">
          <div class="editorial-col-num">Gate 02 · Entity</div>
          <div class="editorial-col-title">Legal entity proof</div>
          <p class="editorial-col-body">
            Validates ISO 17442-2 LEI X.509 certificates against caller-anchored roots and active GLEIF records—rejecting unanchored JSON claims.
          </p>
        </div>
        <div class="editorial-col">
          <div class="editorial-col-num">Gate 03 · Authority</div>
          <div class="editorial-col-title">Human lease &amp; zero-gas x402</div>
          <p class="editorial-col-body">
            Enforces finite human approval leases, CCD/USDR/EURR spend caps, and emergency kill-switches, then settles via sponsored V1 transactions.
          </p>
        </div>
      </div>
    </section>

    <!-- Clean Ledger Table for Live On-Chain Evidence -->
    <section id="section-evidence" class="section-block" aria-labelledby="evidence-heading">
      <div class="datum">
        <span class="eyebrow">§ Live Testnet</span>
        <div class="datum-body">
          <h2 id="evidence-heading" class="display" style="font-size:2rem">Recorded Concordium Testnet artifacts</h2>
        </div>
      </div>

      <div class="proof-ledger-card regmarks">
        <div class="proof-ledger-row">
          <div style="display:flex;align-items:center;gap:0.55rem">
            <span class="state-tag tone-ok"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg><span>VALID</span></span>
            <span class="eyebrow" style="color:var(--ink)">CIS-8004 Green Badge</span>
          </div>
          <div class="mono" style="font-size:0.82rem;color:var(--ink-2)">Token #1630 · <code>JyP9VfJwtqNA1veCzAQ9N</code> · Contract 12802.0</div>
          <div><button type="button" class="btn btn-sm" data-proof-card="live-badge" aria-expanded="false">Inspect Badge</button></div>
        </div>
        <div class="proof-ledger-row">
          <div style="display:flex;align-items:center;gap:0.55rem">
            <span class="state-tag tone-ok"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg><span>MATCH</span></span>
            <span class="eyebrow" style="color:var(--ink)">Agent Card Manifest</span>
          </div>
          <div class="mono" style="font-size:0.82rem;color:var(--ink-2)">SHA-256 <code>eb007e4f6f694a3f…6c32dd97e</code> · Byte-locked</div>
          <div><button type="button" class="btn btn-sm" data-proof-card="agent-card" aria-expanded="false">Inspect Card</button></div>
        </div>
        <div class="proof-ledger-row">
          <div style="display:flex;align-items:center;gap:0.55rem">
            <span class="state-tag tone-ok"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="currentColor"/></svg><span>SETTLED</span></span>
            <span class="eyebrow" style="color:var(--ink)">Sponsored x402 Transfer</span>
          </div>
          <div class="mono" style="font-size:0.82rem;color:var(--ink-2)">Block 51621583 · Tx <code>c3753b99501574d5…6d031bb1</code> · 0.1 CCD</div>
          <div><button type="button" class="btn btn-sm" data-proof-card="live-pack" aria-expanded="false">Inspect Proof Pack</button></div>
        </div>
      </div>
      <p style="margin-top:0.85rem;font-size:0.78rem;color:var(--ink-3)">${offlineProofPackDisclaimer}</p>
    </section>

    <!-- Minimal Tabbed SDK Integration -->
    <section id="section-integrate" class="section-block" aria-labelledby="sdk-heading">
      <div class="datum">
        <span class="eyebrow">§ Integration</span>
        <div class="datum-body">
          <h2 id="sdk-heading" class="display" style="font-size:2rem">Drop-in adapter for Concordium services</h2>
        </div>
      </div>

      <div class="sdk-tabs" role="tablist" aria-label="Integration snippets">
        <button type="button" role="tab" class="sdk-tab" data-sdk-tab="gateway" aria-selected="true">Merchant Gateway</button>
        <button type="button" role="tab" class="sdk-tab" data-sdk-tab="cli" aria-selected="false">Air-Gapped Verifier CLI</button>
      </div>
      <pre id="sdk-panel-gateway" class="code-block">import { createConcordiumTrustedGatewayApp } from "@didis/concordium-trusted-agent-gateway";

const app = createConcordiumTrustedGatewayApp({ agentCard, trustConfig, x402Gate });
// Non-PASS evaluations halt at HTTP 403 before any HTTP 402 payment challenge.</pre>
      <pre id="sdk-panel-cli" class="code-block" hidden>$ npx tsx src/cli.ts verify-proof-pack --file ./assets/live-testnet-proof-pack.json
{ "status": "PASS", "valid": true, "bundleSha256": "4c4b5f3fa3b7c4cf...72e05405" }</pre>
    </section>

    <footer class="footer-bar">
      <div>DID.is / Concordium Settlement Gate · Built on <code>@didis/client@0.2.8</code> &amp; <code>@x402/concordium@2.32.0</code></div>
      <div style="display:flex;gap:1.25rem;flex-wrap:wrap;align-items:center" class="mono">
        <button type="button" data-proof-card="agent-card" style="background:none;border:none;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:3px">Agent Card</button>
        <button type="button" data-proof-card="live-pack" style="background:none;border:none;padding:0;color:inherit;font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:3px">Live Proof Pack</button>
        <a href="/workbench" style="color:inherit">Security Workbench</a>
        <a href="https://did.is" target="_blank" rel="noopener noreferrer" style="color:inherit">DID.is ↗</a>
      </div>
    </footer>
  </main>

  <!-- Formatted Evidence & Manifest Modal (Never dumps raw unstyled browser JSON) -->
  <div id="sc-inspector-drawer" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sc-insp-title" hidden>
    <div class="modal-sheet regmarks">
      <div class="inspector-drawer-head">
        <div>
          <span id="sc-insp-eyebrow" class="eyebrow">VERIFIED RECORD</span>
          <h3 id="sc-insp-title" class="inspector-drawer-title">—</h3>
          <p id="sc-insp-lead" class="inspector-drawer-lead">—</p>
        </div>
        <div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap">
          <button id="sc-insp-copy" type="button" class="btn btn-sm btn-ghost mono">Copy JSON</button>
          <button id="sc-insp-download" type="button" class="btn btn-sm btn-ghost mono">Download .json</button>
          <button id="sc-insp-close" type="button" class="btn btn-sm">Close</button>
        </div>
      </div>
      <div id="sc-insp-checks" class="inspector-checks-list"></div>
      <div id="sc-insp-kv" class="inspector-kv-grid"></div>
      <details class="inspector-raw-details">
        <summary>Inspect Formatted Source JSON</summary>
        <pre id="sc-insp-raw" class="code-block" style="margin-top:0.65rem;border-top:1px solid var(--rule);max-height:16rem;overflow:auto">—</pre>
      </details>
    </div>
  </div>

  <script>${SHOWCASE_CLIENT_SCRIPT}</script>
</body>
</html>`;
}
