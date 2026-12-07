export const WORKBENCH_STYLES = `
@font-face {
  font-family: "Geist Sans";
  src: url("/assets/fonts/geist-sans-latin.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Geist Mono";
  src: url("/assets/fonts/geist-mono-latin.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Instrument Serif";
  src: url("/assets/fonts/instrument-serif-latin.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Instrument Serif";
  src: url("/assets/fonts/instrument-serif-italic-latin.woff2") format("woff2");
  font-weight: 400;
  font-style: italic;
  font-display: swap;
}

:root {
  --paper: #f6f5f1;
  --surface: #fdfcf9;
  --sunken: #edeae3;
  --ink: #0c0f14;
  --ink-2: #2f353f;
  --ink-3: #565d68;
  --rule: #d5d0c6;
  --rule-strong: #a7a092;
  --accent: #1a375d;
  --accent-soft: #dde6f2;
  --ok: #166141;
  --ok-soft: #d7ebe1;
  --fail: #962727;
  --fail-soft: #f4dddd;
  --warn: #7e5200;
  --warn-soft: #f2e6cc;
  --neutral: #4e5764;
  --neutral-soft: #e2e4e8;
  --dot: rgba(12, 15, 20, 0.13);
  --font-sans: "Geist Sans", ui-sans-serif, system-ui, -apple-system, sans-serif;
  --font-mono: "Geist Mono", ui-monospace, "SFMono-Regular", Menlo, monospace;
  --font-display: "Instrument Serif", "Iowan Old Style", Georgia, serif;
  color-scheme: light;
}

html.dark {
  --paper: #0f1113;
  --surface: #171b20;
  --sunken: #0b0d10;
  --ink: #f1f0eb;
  --ink-2: #c9c6be;
  --ink-3: #99978f;
  --rule: #2b3037;
  --rule-strong: #434952;
  --accent: #a5c3e6;
  --accent-soft: #1b2838;
  --ok: #75c49e;
  --ok-soft: #13291f;
  --fail: #eb9393;
  --fail-soft: #2e1718;
  --warn: #e0ad4a;
  --warn-soft: #2c2210;
  --neutral: #aeb6c0;
  --neutral-soft: #1f2329;
  --dot: rgba(241, 240, 235, 0.12);
  color-scheme: dark;
}

*, *::before, *::after {
  box-sizing: border-box;
}

html {
  background: var(--paper);
  color: var(--ink);
  -webkit-text-size-adjust: 100%;
  scroll-behavior: smooth;
}

body {
  margin: 0;
  font-family: var(--font-sans);
  font-feature-settings: "ss01", "cv11";
  text-rendering: optimizeLegibility;
  background: var(--paper);
  color: var(--ink);
  line-height: 1.5;
  overflow-x: hidden;
}

::selection {
  background: var(--accent);
  color: var(--paper);
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.display {
  font-family: var(--font-display);
  font-weight: 400;
  letter-spacing: -0.015em;
  line-height: 1.04;
  margin: 0;
}

.mono {
  font-family: var(--font-mono);
  font-feature-settings: "zero", "ss02";
}

.eyebrow {
  font-family: var(--font-mono);
  font-size: 0.725rem;
  font-weight: 500;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: var(--ink-3);
}

.datum {
  display: flex;
  align-items: baseline;
  gap: 0.85rem;
  border-top: 1px solid var(--rule-strong);
  padding-top: 0.9rem;
  margin-bottom: 1.5rem;
  scroll-margin-top: 4.5rem;
  flex-wrap: wrap;
}

.datum-body {
  flex: 1 1 16rem;
  min-width: 0;
}

.datum-kicker {
  margin: 0.4rem 0 0;
  font-size: 0.925rem;
  line-height: 1.58;
  color: var(--ink-2);
  max-width: 48rem;
}

.regmarks {
  position: relative;
}
.regmarks::before,
.regmarks::after {
  content: "";
  position: absolute;
  width: 9px;
  height: 9px;
  pointer-events: none;
  border-color: var(--rule-strong);
}
.regmarks::before {
  top: -1px;
  left: -1px;
  border-top: 1px solid;
  border-left: 1px solid;
}
.regmarks::after {
  bottom: -1px;
  right: -1px;
  border-bottom: 1px solid;
  border-right: 1px solid;
}

.dot-matrix {
  background-color: var(--surface);
  background-image: radial-gradient(var(--dot) 1px, transparent 1.2px);
  background-size: 16px 16px;
}

/* Masthead */
.masthead {
  position: sticky;
  top: 0;
  z-index: 40;
  border-bottom: 1px solid var(--rule);
  background: color-mix(in srgb, var(--paper) 94%, transparent);
  backdrop-filter: blur(8px);
}
.masthead-inner {
  max-width: 1320px;
  margin: 0 auto;
  padding: 0 1.25rem;
  min-height: 3.65rem;
  display: flex;
  align-items: center;
  gap: 1rem;
  justify-content: space-between;
}
.brand-cluster {
  display: flex;
  align-items: baseline;
  gap: 0.65rem;
  min-width: 0;
}
.brand-link {
  text-decoration: none;
  color: var(--ink);
  font-size: 1.6rem;
  line-height: 1;
}
.brand-divider {
  color: var(--rule-strong);
  font-family: var(--font-mono);
  font-size: 0.78rem;
}
.brand-sub {
  font-family: var(--font-mono);
  font-size: 0.74rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.nav-links {
  display: none;
  align-items: center;
  gap: 1.35rem;
}
.nav-links a {
  text-decoration: none;
  font-size: 0.86rem;
  font-weight: 500;
  color: var(--ink-2);
  transition: color 140ms ease;
}
.nav-links a:hover {
  color: var(--ink);
}
.masthead-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
}

@media (min-width: 960px) {
  .masthead-inner {
    padding: 0 2rem;
  }
  .nav-links {
    display: flex;
  }
}

/* Shell container */
.shell {
  max-width: 1320px;
  margin: 0 auto;
  padding: 2rem 1.25rem 4rem;
}
@media (min-width: 640px) {
  .shell {
    padding: 2.5rem 2rem 5rem;
  }
}

.section-block {
  margin-top: 3.5rem;
}

/* Buttons & Controls */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 2.25rem;
  padding: 0.42rem 0.85rem;
  border-radius: 3px;
  border: 1px solid var(--rule-strong);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-sans);
  font-size: 0.825rem;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 120ms ease, background-color 120ms ease, opacity 120ms ease;
  text-decoration: none;
  white-space: normal;
  text-align: center;
  max-width: 100%;
}
.btn:hover:not(:disabled) {
  border-color: var(--ink);
}
.btn:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}
.btn[hidden] {
  display: none !important;
}
.btn-primary {
  background: var(--ink);
  color: var(--paper);
  border-color: var(--ink);
}
.btn-primary:hover:not(:disabled) {
  opacity: 0.9;
}
.btn-accent {
  background: var(--accent);
  color: #ffffff;
  border-color: var(--accent);
}
html.dark .btn-accent {
  color: #0b0d0f;
}
.btn-ghost {
  background: transparent;
  border-color: var(--rule);
  color: var(--ink-2);
}
.btn-danger {
  background: var(--fail);
  color: #ffffff;
  border-color: var(--fail);
}
.btn-danger:hover:not(:disabled) {
  opacity: 0.9;
  border-color: var(--fail);
}
html.dark .btn-danger {
  color: #0b0d0f;
}
.btn-sm {
  min-height: 1.85rem;
  padding: 0.25rem 0.6rem;
  font-size: 0.75rem;
}
.icon-btn {
  width: 2.15rem;
  height: 2.15rem;
  padding: 0;
}

.field-label {
  display: block;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ink-2);
  margin-bottom: 0.38rem;
}
.select-control,
.input-control {
  width: 100%;
  min-height: 2.35rem;
  padding: 0.45rem 0.68rem;
  border: 1px solid var(--rule-strong);
  border-radius: 3px;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 0.825rem;
}

/* Panels & Cards */
.plaque {
  border: 1px solid var(--rule);
  background: var(--surface);
  padding: 1.25rem 1.35rem;
  min-width: 0;
}
.plaque-sunken {
  border: 1px solid var(--rule);
  background: var(--sunken);
  padding: 1.05rem 1.2rem;
  min-width: 0;
}

/* Hero */
.hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.65rem;
  align-items: start;
}
@media (min-width: 1024px) {
  .hero-grid {
    grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
    gap: 2.15rem;
  }
}
.hero-title {
  font-size: clamp(2.25rem, 4.1vw, 3.45rem);
  color: var(--ink);
  margin-top: 0.45rem;
}
.hero-lead {
  margin: 0.95rem 0 0;
  font-size: 1.025rem;
  color: var(--ink-2);
  max-width: 43rem;
  line-height: 1.65;
}
.pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 1.05rem;
}
.pill {
  display: inline-block;
  padding: 0.25rem 0.6rem;
  border: 1px solid var(--rule);
  background: var(--surface);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  line-height: 1.45;
  letter-spacing: 0.04em;
  color: var(--ink-2);
  max-width: 100%;
  overflow-wrap: anywhere;
}
.pill-label {
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--ink-3);
  margin-right: 0.28rem;
}

/* Live Testnet Proof Strip */
.live-proof-strip {
  margin-top: 1.75rem;
  border: 1px solid var(--rule-strong);
  border-left: 3px solid var(--ok);
  background: var(--surface);
  padding: 1.15rem 1.35rem;
}
.live-proof-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding-bottom: 0.75rem;
  margin-bottom: 0.85rem;
  border-bottom: 1px solid var(--rule);
}
.live-proof-title-group {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}
.live-proof-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.live-proof-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
}
@media (min-width: 680px) {
  .live-proof-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1080px) {
  .live-proof-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.live-proof-cell {
  border: 1px solid var(--rule);
  background: var(--paper);
  padding: 0.65rem 0.8rem;
  min-width: 0;
}
.live-proof-cell-val {
  margin-top: 0.28rem;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.live-proof-cell-sub {
  margin-top: 0.18rem;
  font-family: var(--font-mono);
  font-size: 0.71rem;
  color: var(--ink-3);
  overflow-wrap: anywhere;
}

/* StateTag & Tones */
.state-tag {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-family: var(--font-mono);
  font-size: 0.69rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  font-weight: 500;
  max-width: 100%;
}
.state-tag > svg {
  flex-shrink: 0;
}
.state-tag > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.notice-title .state-tag {
  white-space: normal;
  align-items: flex-start;
  line-height: 1.38;
}
.notice-title .state-tag > svg {
  margin-top: 0.2em;
}
.notice-title .state-tag > span {
  overflow: visible;
  text-overflow: clip;
}
.tone-ok { color: var(--ok); }
.tone-self { color: var(--accent); }
.tone-fail { color: var(--fail); }
.tone-warn { color: var(--warn); }
.tone-neutral { color: var(--neutral); }
.tone-na { color: var(--ink-3); }

.notice {
  border-left: 2px solid var(--rule-strong);
  padding: 0.35rem 0 0.35rem 0.9rem;
  margin-top: 0.85rem;
}
.notice-ok { border-left-color: var(--ok); background: color-mix(in srgb, var(--ok-soft) 42%, transparent); padding: 0.6rem 0.85rem; }
.notice-fail { border-left-color: var(--fail); background: color-mix(in srgb, var(--fail-soft) 45%, transparent); padding: 0.6rem 0.85rem; }
.notice-warn { border-left-color: var(--warn); background: color-mix(in srgb, var(--warn-soft) 45%, transparent); padding: 0.6rem 0.85rem; }
.notice-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--ink);
}
.notice-body {
  margin-top: 0.25rem;
  font-size: 0.81rem;
  color: var(--ink-2);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* Fact list */
.fact-list {
  margin: 0;
}
.fact-row {
  display: grid;
  grid-template-columns: 8.15rem minmax(0, 1fr);
  gap: 0.7rem;
  padding: 0.48rem 0;
  border-bottom: 1px solid var(--rule);
  font-size: 0.85rem;
}
.fact-row:last-child {
  border-bottom: none;
}
.fact-row dt {
  color: var(--ink-3);
  font-size: 0.8rem;
  font-weight: 500;
}
.fact-row dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--ink);
}

/* Guided 3-step Grid */
.workflow-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.2rem;
}
@media (min-width: 1080px) {
  .workflow-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.step-badge {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  flex-wrap: wrap;
  width: 100%;
  padding-bottom: 0.6rem;
  margin-bottom: 0.75rem;
  border-bottom: 1px solid var(--rule);
}

.scope-group {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.45rem;
  margin: 0.65rem 0;
}
.scope-option {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  padding: 0.55rem 0.65rem;
  border: 1px solid var(--rule);
  border-radius: 3px;
  background: var(--paper);
  cursor: pointer;
  text-align: left;
  width: 100%;
  color: var(--ink);
  font-family: var(--font-sans);
}
.scope-option[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.scope-option-title {
  font-size: 0.82rem;
  font-weight: 600;
  display: block;
}
.scope-option-sub {
  font-family: var(--font-mono);
  font-size: 0.7rem;
  color: var(--ink-3);
  display: block;
  margin-top: 0.12rem;
}

.control-grid-2 {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.65rem;
}
@media (min-width: 520px) and (max-width: 1079px), (min-width: 1260px) {
  .control-grid-2 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.control-stack {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.65rem;
}

.control-grid-3 {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.65rem;
}
@media (min-width: 520px) {
  .control-grid-3 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/* §05 Institutional Killer Safeguards 2x2 Grid */
.killer-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.15rem;
}
@media (min-width: 980px) {
  .killer-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.spend-meter-wrap {
  margin-top: 0.85rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--rule);
  background: var(--sunken);
}
.spend-meter-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.42rem;
}
.spend-meter-ratio {
  font-family: var(--font-mono);
  font-size: 0.73rem;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.spend-meter-track {
  width: 100%;
  height: 7px;
  background: var(--paper);
  border: 1px solid var(--rule-strong);
  overflow: hidden;
}
.spend-meter-fill {
  height: 100%;
  width: 0%;
  background: var(--accent);
  transition: width 180ms ease, background-color 180ms ease;
}
.spend-meter-fill[data-over-cap="true"] {
  background: var(--fail);
}

.binding-checks-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.4rem;
  margin-top: 0.8rem;
}
@media (min-width: 520px) {
  .binding-checks-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.binding-check-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.4rem 0.55rem;
  border: 1px solid var(--rule);
  background: var(--paper);
  font-size: 0.76rem;
  min-width: 0;
}
.binding-check-label {
  color: var(--ink-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.button-stack {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.85rem;
}

/* Telemetry counters */
.counter-strip {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.65rem;
  margin-top: 1rem;
}
@media (min-width: 768px) {
  .counter-strip {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
.counter-cell {
  border: 1px solid var(--rule);
  background: var(--paper);
  padding: 0.65rem 0.75rem;
}
.counter-val {
  font-family: var(--font-mono);
  font-size: 1.35rem;
  font-weight: 600;
  color: var(--ink);
  margin-top: 0.2rem;
  font-variant-numeric: tabular-nums;
}

/* Planes 3-col */
.planes-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
}
@media (min-width: 920px) {
  .planes-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/* Mode switch */
.mode-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  border: 1px solid var(--rule-strong);
  border-radius: 3px;
  overflow: hidden;
  background: var(--sunken);
}
.mode-tab {
  border: none;
  background: transparent;
  color: var(--ink-2);
  padding: 0.45rem 0.8rem;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  letter-spacing: 0.06em;
  cursor: pointer;
}
.mode-tab[aria-selected="true"] {
  background: var(--ink);
  color: var(--paper);
}

/* Ledger tables + responsive container queries */
.ledger {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
}
.ledger th {
  text-align: left;
  font-family: var(--font-mono);
  font-size: 0.675rem;
  font-weight: 500;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--ink-3);
  padding: 0.55rem 0.75rem 0.55rem 0;
  border-bottom: 1px solid var(--rule-strong);
}
.ledger td {
  padding: 0.65rem 0.75rem 0.65rem 0;
  border-bottom: 1px solid var(--rule);
  vertical-align: top;
}
.ledger tr:last-child td {
  border-bottom: none;
}
.ledger tr[aria-current="true"] {
  background: color-mix(in srgb, var(--accent-soft) 45%, transparent);
}

.ledger-frame {
  container: ledger / inline-size;
  overflow-x: auto;
  padding-inline: 0.25rem;
  margin-inline: -0.25rem;
}

@container ledger (width < 52rem) {
  .ledger-stack-lg,
  .ledger-stack-lg > tbody {
    display: block;
  }
  .ledger-stack-lg > thead {
    position: absolute;
    left: 0;
    top: 0;
    width: 1px;
    height: 1px;
    overflow: hidden;
    contain: strict;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .ledger-stack-lg > tbody {
    border-top: 1px solid var(--rule-strong);
  }
  .ledger-stack-lg > tbody > tr {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-flow: row dense;
    gap: 0.65rem 0.9rem;
    padding: 0.85rem 0;
    border-bottom: 1px solid var(--rule);
  }
  .ledger-stack-lg > tbody > tr:last-child {
    border-bottom: none;
  }
  .ledger-stack-lg > tbody > tr[aria-current="true"] {
    padding-inline: 0.65rem;
  }
  .ledger-stack-lg > tbody > tr > td {
    display: block;
    min-width: 0;
    max-width: none;
    padding: 0;
    border: none;
  }
  .ledger-stack-lg > tbody > tr > td[data-span="full"] {
    grid-column: 1 / -1;
  }
  .ledger-stack-lg > tbody > tr > td[data-align="end"] {
    justify-self: end;
    text-align: right;
  }
  .ledger-stack-lg > tbody > tr > td[data-label]::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 0.2rem;
    font-family: var(--font-mono);
    font-size: 0.62rem;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
}

/* Receipt Inspector */
.inspector-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.15rem;
}
@media (min-width: 980px) {
  .inspector-grid {
    grid-template-columns: minmax(0, 0.92fr) minmax(0, 1.08fr);
  }
}
.json-pre {
  margin: 0;
  padding: 1rem 1.1rem;
  background: var(--sunken);
  border: 1px solid var(--rule);
  font-family: var(--font-mono);
  font-size: 0.78rem;
  line-height: 1.56;
  overflow-x: auto;
  max-width: 100%;
  max-height: 28rem;
  color: var(--ink);
  white-space: pre;
}

.diagram-svg {
  width: 100%;
  height: auto;
  display: block;
}

.footer-bar {
  margin-top: 4rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--rule-strong);
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1.5rem;
  justify-content: space-between;
  font-size: 0.78rem;
  color: var(--ink-3);
}

/* ==========================================================================
   DID.is Sub-Service Product Home (GET /) & Formatted Evidence Modal
   ========================================================================== */

.subservice-hero {
  padding: 2.5rem 0 2.35rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2rem;
  align-items: end;
}
@media (min-width: 980px) {
  .subservice-hero {
    grid-template-columns: minmax(0, 1.32fr) minmax(20rem, 0.68fr);
    gap: 2.75rem;
  }
}
.subservice-title {
  font-size: clamp(2.85rem, 5.5vw, 4.55rem);
  line-height: 1.01;
  letter-spacing: -0.022em;
  color: var(--ink);
  margin: 0.65rem 0 0;
}
.subservice-title em {
  font-style: italic;
  color: var(--accent);
}
.subservice-lead {
  margin: 1.15rem 0 0;
  font-size: 1.09rem;
  color: var(--ink-2);
  max-width: 40rem;
  line-height: 1.62;
}
.hero-trust-strip {
  margin-top: 1.65rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}
.trust-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.44rem 0.82rem;
  border: 1px solid var(--rule-strong);
  border-radius: 3px;
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 0.74rem;
  box-shadow: 0 1px 2px rgba(12, 15, 20, 0.04);
  cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease, transform 140ms ease;
}
.trust-chip-btn:hover {
  border-color: var(--ink);
  background: var(--sunken);
  transform: translateY(-1px);
}
.trust-chip-btn[aria-expanded="true"] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent-soft) 35%, var(--surface));
}

/* Hero Live Passport Card (Right Column) */
.hero-passport {
  border: 1px solid var(--rule-strong);
  background: var(--surface);
  padding: 1.2rem 1.3rem;
  box-shadow: 0 10px 28px rgba(12, 15, 20, 0.045);
}
html.dark .hero-passport {
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
}
.hero-passport-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--rule);
}
.hero-passport-rows {
  margin-top: 0.75rem;
  display: grid;
  gap: 0.58rem;
}
.hero-passport-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 0.52rem;
  border-bottom: 1px dashed var(--rule);
  font-size: 0.79rem;
}
.hero-passport-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}
.hero-passport-lbl {
  font-family: var(--font-mono);
  font-size: 0.69rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ink-3);
}
.hero-passport-val {
  font-family: var(--font-mono);
  font-size: 0.77rem;
  font-weight: 500;
  color: var(--ink);
  text-align: right;
}
.hero-passport-foot {
  margin-top: 0.85rem;
  padding-top: 0.72rem;
  border-top: 1px solid var(--rule);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.74rem;
  color: var(--ink-3);
}

/* Primary Product Console Card */
.console-section {
  padding: 0.35rem 0 2.75rem;
}
.console-frame {
  border: 1px solid var(--rule-strong);
  background: var(--surface);
  box-shadow: 0 14px 36px rgba(12, 15, 20, 0.055);
}
html.dark .console-frame {
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.32);
}
.console-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  padding: 0.95rem 1.4rem;
  border-bottom: 1px solid var(--rule);
  background: color-mix(in srgb, var(--sunken) 48%, var(--paper));
}
.console-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}
.sim-inline-select {
  min-height: 2.05rem;
  padding: 0.26rem 0.64rem;
  border: 1px solid var(--rule-strong);
  border-radius: 3px;
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 0.77rem;
}

/* Clean Preset Tabs / Pills */
.preset-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border-bottom: 1px solid var(--rule);
}
@media (min-width: 720px) {
  .preset-bar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1080px) {
  .preset-bar {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.preset-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.45rem;
  padding: 1.05rem 1.3rem;
  border: none;
  border-bottom: 3px solid transparent;
  border-right: 1px solid var(--rule);
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  font-family: var(--font-sans);
  transition: background-color 140ms ease, border-color 140ms ease;
}
.preset-btn:last-child {
  border-right: none;
}
.preset-btn:hover:not(:disabled) {
  background: var(--paper);
}
.preset-btn:disabled {
  opacity: 0.58;
  cursor: wait;
}
.preset-btn[aria-pressed="true"] {
  background: var(--paper);
  border-bottom-color: var(--ink);
}
.preset-btn[data-scenario-tone="ok"][aria-pressed="true"] {
  border-bottom-color: var(--ok);
  background: color-mix(in srgb, var(--ok-soft) 24%, var(--surface));
}
.preset-btn[data-scenario-tone="fail"][aria-pressed="true"] {
  border-bottom-color: var(--fail);
  background: color-mix(in srgb, var(--fail-soft) 22%, var(--surface));
}
.preset-title {
  font-size: 0.93rem;
  font-weight: 600;
  color: var(--ink);
}
.preset-sub {
  font-size: 0.78rem;
  color: var(--ink-3);
  line-height: 1.42;
}

/* Console Body: Clean 4-Step Horizontal Gate + Crisp Verdict */
.console-body {
  padding: 1.55rem 1.4rem;
}
.gate-rail {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.85rem;
}
@media (min-width: 680px) {
  .gate-rail {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1080px) {
  .gate-rail {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.gate-step {
  border: 1px solid var(--rule);
  background: var(--paper);
  padding: 0.95rem 1.05rem;
  border-top: 3px solid var(--rule-strong);
  min-width: 0;
  transition: border-color 160ms ease, background-color 160ms ease;
}
.gate-step[data-stage-state="pass"] {
  border-top-color: var(--ok);
  background: color-mix(in srgb, var(--ok-soft) 24%, var(--paper));
}
.gate-step[data-stage-state="fail"] {
  border-top-color: var(--fail);
  background: color-mix(in srgb, var(--fail-soft) 28%, var(--paper));
}
.gate-step[data-stage-state="skip"] {
  opacity: 0.72;
}
.gate-step-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
}
.gate-step-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--ink);
  margin-top: 0.48rem;
}
.gate-step-meta {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--ink-3);
  margin-top: 0.26rem;
  overflow-wrap: anywhere;
}

.verdict-panel {
  margin-top: 1.25rem;
  padding: 1.15rem 1.25rem;
  border: 1px solid var(--rule);
  border-left: 3px solid var(--rule-strong);
  background: var(--paper);
  display: flex;
  flex-direction: column;
  gap: 1rem;
  transition: border-color 160ms ease, background-color 160ms ease;
}
.verdict-panel[data-outcome-tone="ok"] {
  border-color: color-mix(in srgb, var(--ok) 35%, var(--rule));
  border-left-color: var(--ok);
  background: color-mix(in srgb, var(--ok-soft) 20%, var(--paper));
}
.verdict-panel[data-outcome-tone="fail"] {
  border-color: color-mix(in srgb, var(--fail) 35%, var(--rule));
  border-left-color: var(--fail);
  background: color-mix(in srgb, var(--fail-soft) 22%, var(--paper));
}
@media (min-width: 920px) {
  .verdict-panel {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}
.verdict-headline {
  font-family: var(--font-display);
  font-size: clamp(1.55rem, 2.4vw, 2rem);
  line-height: 1.12;
  color: var(--ink);
  margin: 0.3rem 0 0;
}
.verdict-caption {
  font-size: 0.88rem;
  color: var(--ink-2);
  margin: 0.3rem 0 0;
  max-width: 40rem;
}
.verdict-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  align-items: center;
}
.verdict-stat-box {
  padding: 0.45rem 0.78rem;
  border: 1px solid var(--rule);
  background: var(--surface);
  min-width: 5.5rem;
}
.verdict-stat-val {
  font-family: var(--font-mono);
  font-size: 0.94rem;
  font-weight: 600;
  color: var(--ink);
  margin-top: 0.12rem;
}
.verdict-stat-lbl {
  font-family: var(--font-mono);
  font-size: 0.64rem;
  text-transform: uppercase;
  letter-spacing: 0.09em;
  color: var(--ink-3);
}
.console-footnote {
  padding: 0.75rem 1.4rem;
  border-top: 1px solid var(--rule);
  background: var(--sunken);
  font-size: 0.77rem;
  color: var(--ink-3);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem 1rem;
}

/* DID.is Editorial Architectural Hairline Columns */
.editorial-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border: 1px solid var(--rule);
  background: var(--surface);
}
@media (min-width: 820px) {
  .editorial-columns {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.editorial-col {
  padding: 1.45rem 1.4rem;
  border-bottom: 1px solid var(--rule);
}
.editorial-col:last-child {
  border-bottom: none;
}
@media (min-width: 820px) {
  .editorial-col {
    padding: 1.65rem 1.65rem;
    border-bottom: none;
    border-right: 1px solid var(--rule);
  }
  .editorial-col:last-child {
    border-right: none;
  }
}
.editorial-col-num {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-family: var(--font-mono);
  font-size: 0.71rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--accent);
  font-weight: 600;
}
.editorial-col-title {
  font-family: var(--font-display);
  font-size: 1.58rem;
  color: var(--ink);
  margin-top: 0.45rem;
}
.editorial-col-body {
  font-size: 0.88rem;
  color: var(--ink-2);
  margin-top: 0.48rem;
  line-height: 1.6;
}

/* Clean Ledger Card for Live On-Chain Proof */
.proof-ledger-card {
  border: 1px solid var(--rule);
  background: var(--surface);
}
.proof-ledger-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.45rem 1.15rem;
  padding: 1rem 1.3rem;
  border-bottom: 1px solid var(--rule);
  align-items: center;
  transition: background-color 140ms ease;
}
.proof-ledger-row:last-child {
  border-bottom: none;
}
.proof-ledger-row:hover {
  background: var(--paper);
}
@media (min-width: 780px) {
  .proof-ledger-row {
    grid-template-columns: 17.5rem minmax(0, 1fr) auto;
  }
}

/* Compact Tabbed Code Block */
.sdk-tabs {
  display: flex;
  gap: 1.5rem;
  border-bottom: 1px solid var(--rule);
}
.sdk-tab {
  padding: 0.55rem 0;
  margin-bottom: -1px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  font-size: 0.86rem;
  color: var(--ink-3);
  cursor: pointer;
  font-family: var(--font-sans);
}
.sdk-tab[aria-selected="true"] {
  color: var(--ink);
  border-bottom-color: var(--ink);
  font-weight: 500;
}
.code-block {
  margin: 0;
  padding: 1.1rem 1.25rem;
  background: var(--sunken);
  border: 1px solid var(--rule);
  border-top: none;
  font-family: var(--font-mono);
  font-size: 0.78rem;
  line-height: 1.62;
  color: var(--ink);
  overflow-x: auto;
  white-space: pre;
}

/* Formatted Inspector Modal / Overlay (Shared across / and /workbench — Zero Raw JSON Dumps) */
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(14, 17, 22, 0.54);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.25rem;
}
.modal-backdrop[hidden] {
  display: none !important;
}
.modal-sheet {
  width: 100%;
  max-width: 46rem;
  max-height: min(86vh, 48rem);
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--rule-strong);
  box-shadow: 0 22px 48px rgba(0, 0, 0, 0.24);
  padding: 1.45rem 1.6rem;
}
.inspector-drawer-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 0.9rem;
  border-bottom: 1px solid var(--rule);
}
.inspector-drawer-title {
  font-family: var(--font-display);
  font-size: 1.65rem;
  color: var(--ink);
  margin: 0.22rem 0 0;
}
.inspector-drawer-lead {
  margin: 0.3rem 0 0;
  font-size: 0.87rem;
  color: var(--ink-2);
  line-height: 1.5;
}
.inspector-checks-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin-top: 0.95rem;
}
.inspector-check-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  padding: 0.28rem 0.6rem;
  border: 1px solid var(--rule);
  background: var(--paper);
  font-size: 0.76rem;
  color: var(--ink);
}
.inspector-kv-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.65rem;
  margin-top: 1rem;
}
@media (min-width: 720px) {
  .inspector-kv-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.inspector-kv-item {
  border: 1px solid var(--rule);
  background: var(--paper);
  padding: 0.72rem 0.88rem;
  min-width: 0;
}
.inspector-kv-label {
  font-family: var(--font-mono);
  font-size: 0.67rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ink-3);
}
.inspector-kv-val {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--ink);
  margin-top: 0.22rem;
  overflow-wrap: anywhere;
}
.inspector-kv-note {
  font-size: 0.75rem;
  color: var(--ink-2);
  margin-top: 0.16rem;
  line-height: 1.4;
}
.inspector-raw-details {
  margin-top: 1.05rem;
  border-top: 1px solid var(--rule);
  padding-top: 0.85rem;
}
.inspector-raw-details > summary {
  cursor: pointer;
  font-family: var(--font-mono);
  font-size: 0.74rem;
  color: var(--ink-2);
  user-select: none;
}

/* Sub-service Breadcrumb Bar on /workbench */
.subnav-return-bar {
  border-bottom: 1px solid var(--rule);
  background: var(--sunken);
}
.subnav-return-inner {
  max-width: 1280px;
  margin: 0 auto;
  padding: 0.5rem 1.5rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1rem;
  font-size: 0.79rem;
}
.subnav-return-link {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--ink);
  text-decoration: none;
  font-weight: 500;
}
.subnav-return-link:hover {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.001ms !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
`;
