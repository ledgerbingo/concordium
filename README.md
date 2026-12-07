# Concordium × DID.is Trusted Agent Gateway

**Verify first. Pay second. Prove everything offline.**

A standalone security gateway and interactive browser demo built for the **Concordium Trusted Agents Hackathon**. It makes sure an AI agent **never pays a fake counterparty, never runs a tampered tool, and never exceeds its human-approved budget** when settling transactions on Concordium (`x402`).

> **100% Standalone Adapter**: Built purely on top of the public [`@didis/client`](https://www.npmjs.com/package/@didis/client) SDK (`0.2.8`), public `https://did.is/api` endpoints, and `@x402/concordium` (`2.32.0`)—with **zero changes** to `DID.is` core.

<p align="center">
  <img src="./assets/architecture-flow.svg" alt="How It Works: Verify First, Pay Second, Prove Offline" width="100%" />
</p>

---

## Live Deployment & On-Chain Testnet Proof (Verified `2026-12-03`)

Judges and reviewers can inspect the live deployed gateway, verify the official Concordium green badge, check the finalized Testnet `x402` V1 sponsored settlement transaction, and verify the captured Proof Pack 100% offline right now:

| Verification Artifact | Live Value / Endpoint |
| :--- | :--- |
| **Live Service Overview (`DID.is / Concordium`)** | [`https://concordium.did.is/`](https://concordium.did.is/) |
| **Live Deep Security Workbench (`§01`–`§05`)** | [`https://concordium.did.is/workbench`](https://concordium.did.is/workbench) |
| **Live A2A Agent Card (`concordium-badge/v1`)** | [`https://concordium.did.is/.well-known/agent-card.json`](https://concordium.did.is/.well-known/agent-card.json) (`SHA-256`: `eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e`) |
| **Official Concordium Green Badge Check** | [`https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet`](https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet) (`badge_valid: true`, `issues: []`) |
| **Concordium Testnet `CIS-8004` Agent Token** | `JyP9VfJwtqNA1veCzAQ9N` (`tokenId: 1630`, contract `ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0`, `Active`) |
| **Operator Root & Agent Leaf DIDs (`DID.is`)** | Root `did:key:z6Mkh7PwXqSxBFr9DMjGSu2M1865f7HDCMoio61DTRhQhrkr` → Leaf `did:key:z6MktF3QBJd2CAyqYVs1nHD8aZTW9BCW3JqyP2teFiRZSRx1` (`treasury:quote_fx`) |
| **Live Sponsored `x402` V1 Settlement Tx** | `c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1` (Block `51621583`, `0.1 CCD` / `100000` microCCD; sponsor paid `635 NRG`, buyer gas `0 CCD`) |
| **Accounts (`Owner/Sponsor` · `Buyer` · `PayTo`)** | Sponsor `4WKTmS9fv9saJph4QCAJdJDuaA2Uz172vfJDpASeHaRvL6Z89F` · Buyer `3CcqsHGej1ugytENSVQ5dVfmjxgavn97KjGwesdNg7S8Ci4hCC` · Merchant `3KXsCtx2BeDgox9toTqGZc46NZ5ks4nRc3Apmgp8nBZshPCqBw` |
| **Air-Gapped Live Proof Pack (`11/11 PASS`)** | `./assets/live-testnet-proof-pack.json` ([`https://concordium.did.is/assets/live-testnet-proof-pack.json`](https://concordium.did.is/assets/live-testnet-proof-pack.json)) · `bundleSha256`: `4c4b5f3fa3b7c4cfa1c9c341c4335f4039e6da1f1762c4be066d2f6372e05405` |
| **Pitch Deck (10-Slide PDF)** | [`./docs/pitch-deck.pdf`](./docs/pitch-deck.pdf) |

Verify the committed live Testnet Proof Pack completely offline (zero network calls):

```bash
npm run build
node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json
```

---

## What Problem Does This Solve?

Imagine your company's AI agent needs to pay another company's AI agent (for example, `5 USDR` or `0.1 CCD` via `x402`) to get an institutional FX quote or execute a financial action.

**Blockchain payment alone only proves that money moved—it does NOT prove:**
- **Who** owns the receiving agent (`DID` ↔ on-chain wallet spoofing),
- Whether the counterparty is a **real, active legal company** (`LEI` registration),
- Whether a **human actually approved** this specific action within a valid time window, or
- Whether the AI tool description was **secretly altered at the last millisecond** (prompt-injection / rug-pull).

**This gateway sits in front of both the buyer wallet and the tool server to enforce five plain rules:**

1. **Free Security Check Before Any Payment (`No Pay-to-Verify`)**
   All identity, company LEI, and permission checks run **before** any payment request is opened. If anything fails, the request stops immediately (`HTTP 403`) with **0 wallet signatures, 0 on-chain spend, and 0 tool runs**.
2. **Clear `PASS` / `FAIL` Answers — Never Fuzzy Scores**
   Financial compliance cannot rely on arbitrary "82/100 trust scores." Every check returns an exact categorical verdict (`PASS`, `FAIL`, `INDETERMINATE`, or `SKIP`) backed by a cryptographic receipt.
3. **Three Independent Trust Checks (`Planes C · L · G`)**
   - **On-Chain Agent (`Plane C`)**: Is the agent's Concordium `CIS-8004` token active, and does its Agent Card match the exact on-chain `SHA-256` hash?
   - **Real Company (`Plane L`)**: Does the caller hold a trusted X.509 certificate for an **ACTIVE** company Legal Entity Identifier (`LEI`) in the global GLEIF registry?
   - **Human Lease & Tool Lock (`Plane G`)**: Did a human operator grant a non-expired lease for this exact tool, and is the tool schema untouched right up to execution?
4. **Emergency Kill-Switch & Multi-Currency Wallet Caps (`CCD` / `USDR` / `EURR`)**
   - **Kill-Switch**: Operators (or automated `DID.is` watch alerts) can halt a compromised counterparty in real time via signed webhooks.
   - **Spend Guard**: Enforces per-transaction and rolling 24-hour limits across `CCD`, `USDR`, and `EURR` **before** the buyer agent signs a transaction.
   - **Mutual Binding**: Confirms the `DID.is` identity points to the Concordium account *and* the Concordium Agent Card points back to the same `DID`.
5. **Air-Gapped Offline Audit Proof Pack**
   Exports a single JSON bundle (`Proof Pack`) containing the receipt and snapshots. Any auditor or regulator can verify all 11 cryptographic hashes **completely offline (zero internet calls)**—and if even **1 byte** is edited, verification fails immediately.

---

## Try It Yourself in 1 Minute (Interactive Browser Demo)

You don't need a Concordium wallet, private keys, or external setup to see everything in action. The built-in **Verification Workbench** runs the real gateway, `@didis/client` guard, and `@concordium/web-sdk` Ed25519 sponsored-transaction signer inside a safe, per-tab sandbox.

<p align="center">
  <img src="./assets/workbench-demo-flow.svg" alt="Interactive Browser Demo: 4 Steps to Try in /workbench" width="100%" />
</p>

### 1. Start the Server

Requires **Node.js 22+**.

```bash
npm ci
npm run build
ALLOW_SANDBOX_FACILITATOR=1 npm start
```

Open **`http://127.0.0.1:8788/workbench`** in your browser.
*(If you run inside WSL2 and open the browser on Windows, run `HOST=0.0.0.0 ALLOW_SANDBOX_FACILITATOR=1 npm start` and open `http://localhost:8788/workbench`.)*

### 2. Click Through the 4-Step Demo

1. **Grant a 3-Minute Human Approval (`§01 · Step 1`)**
   - *(Optional)* Click **Invoke Protected Tool** first *without* approval—watch it get blocked (`HTTP 403`, `0` signatures, `0` runs).
   - Now click **Issue Fresh Human Approval** to grant a 3-minute `fx_quote` lease.
2. **Verify, Pay & Run the FX Tool (`§01 · Step 2 → Step 3`)**
   - Click **Invoke Protected Tool (`/v1/agent/invoke`)**.
   - All 3 security planes turn **`PASS`**, the buyer signs `1` sponsored Concordium transaction, settlement completes (`HTTP 200`), and the signed-hash audit receipt appears in `§04`.
3. **Try Breaking It: Attacks, Kill-Switch & Spend Caps (`§03` & `§05`)**
   - **Attack Presets (`§03`)**: Click **Run** on any of the 12 built-in fraud scenarios (`V01`–`V12`), such as a fake LEI string, an expired company registration, or a tampered Agent Card.
   - **Emergency Kill-Switch (`§05 · Card 1`)**: Click **Sign & Trip Kill-Switch**, then try invoking again → instant `HTTP 403` halt (`0` signatures). Click **Sign & Clear** to resume.
   - **Multi-Currency Spend Cap (`§05 · Card 2`)**: Switch asset to **`USDR`**, type `30` (over the `25 USDR` per-tx cap), click **Apply Policy**, and invoke → blocked **before wallet signing**. Change it to `5`, apply, and invoke → settles `5 USDR` and updates the **24h Budget Meter** (`5 / 50 USDR`).
   - **Mutual Identity Binding (`§05 · Card 3`)**: Switch presets to see what happens when a `DID` and Concordium wallet don't mutually claim each other across all 7 checks.
4. **Download & Tamper-Test the Offline Proof Pack (`§05 · Card 4`)**
   - Click **Build & Verify Offline Proof Pack** → passes all 11 integrity checks with **0 network calls** (`OFFLINE PASS`). Click **Download JSON** to inspect the bundle.
   - Click **Simulate Tamper Check** → flips 1 byte in a test copy and immediately catches the tampering (`TAMPER DETECTED · FAIL`).

---

## Run Automated Tests

All 38 automated tests (covering `V01`–`V12` fraud vectors, cross-session isolation, multi-asset `CCD`/`USDR`/`EURR` spend caps, webhooks, CLI tools, and offline proof packs) run locally in under a second:

```bash
npm run typecheck
npm test
```

*(Optional)* Run live read-only integration checks against public `https://did.is/api` and Concordium Testnet:

```bash
npm run test:live
```

---

## Technical Reference (For Developers & Judges)

### Project Structure

| File / Folder | Purpose |
| :--- | :--- |
| `assets/` | Self-contained SVG diagrams, project cover (`project-cover.png`), WOFF2 fonts, and verified `live-testnet-proof-pack.json` |
| `docs/pitch-deck.pdf` | 10-slide hackathon presentation deck (architecture, live Testnet proofs, and mainnet roadmap) |
| `docs/DESIGN_SPECIFICATION.md` | Full protocol specification, `V01`–`V12` anti-spoofing matrix, and `AuditReceipt` schema |
| `docs/SUBMISSION_AND_DEMO_GUIDE.md` | Judge verification checklist, 3-minute demo video script, and submission form ready-copy |
| `src/concordium-plane.ts` | **Plane C**: Concordium `CIS-8004` active status, raw Agent Card `SHA-256`, and `concordium-badge/v1` check |
| `src/organization-lei-plane.ts` | **Plane L**: `@didis/client` X.509 `x5c` company LEI anchor & active GLEIF status check |
| `src/execution-guard-plane.ts` | **Plane G**: `@didis/client` `createDidisGuard` JCS tool pin, post-await TOCTOU re-check, and finite lease deadline |
| `src/kill-switch.ts` | Signed `HMAC-SHA256` Counterparty Kill-Switch (`TRIP` / `CLEAR`) & `DID.is` watch-alert webhook handler |
| `src/spend-policy-guard.ts` | Atomic `BigInt` spend limits (`CCD`, `USDR`, `EURR` per-tx & 24h rolling window + allowlists) |
| `src/bidirectional-binding.ts` | Mutual verification between `DID.is` DID Documents and Concordium `CIS-8004` Agent Cards / `payTo` wallets |
| `src/audit-proof-pack.ts` | Self-contained `concordium-didis-proof-pack/v1` builder and zero-network offline verifier |
| `src/x402-gateway.ts` / `x402-buyer.ts` | `@x402/concordium` V2 sponsored-transaction gateway gate & pre-signature buyer client |
| `src/showcase-*.ts` | `DID.is / Concordium` service overview console & formatted evidence inspector (`GET /`) |
| `src/workbench-*.ts` | Interactive Security Lab (`GET /workbench`, session-isolated `/v1/workbench/*` routes) |
| `src/cli.ts` | Gateway server launcher and 12 CLI utilities (`parse-token`, `build-card`, `spend-check`, `verify-proof-pack`, etc.) |
| `scripts/deploy/vm-release.sh` | Clean-archive Linux `systemd` release & rollback helper (parameterized via `GATEWAY_*` env vars) |
| `test/` | 9 test suites / 38 deterministic & opt-in live tests |
| `LICENSE` | MIT License |

### Main HTTP Endpoints

- **Browser UI**:
  - `GET /` — `DID.is / Concordium` sub-service overview, 4-preset pre-payment gate console, and formatted evidence modals.
  - `GET /workbench` — Deep 12-vector (`V01`–`V12`) Security & Safeguard Workbench (`§01`–`§05`).
- **Trust & Execution**:
  - `POST /v1/trust/evaluate` — Free pre-execution check (`LIVE_CURRENT_TIME` or `HISTORICAL_REPLAY` with mandatory replay disclaimer).
  - `POST /v1/agent/invoke` — Protected tool execution (`LIVE_CURRENT_TIME` only; runs all trust & kill-switch gates before `x402` settlement).
  - `GET /.well-known/agent-card.json` — Byte-exact A2A Agent Card with `concordium-badge/v1`.
  - `GET /v1/vectors` — Canonical `V01`–`V12` fraud/spoofing test descriptors.
- **Safeguards & Offline Audit**:
  - `GET /v1/killswitch/status`, `POST /v1/killswitch/webhook`, `POST /v1/killswitch/watch` — Real-time emergency halt controls.
  - `POST /v1/audit/proof-pack`, `POST /v1/audit/verify-offline` — Build and verify air-gapped RFC 8785 JCS proof bundles.

### CLI Quick Examples

```bash
# Inspect the live Concordium Testnet CIS-8004 agent token address
node dist/cli.js parse-token JyP9VfJwtqNA1veCzAQ9N

# Dry-run a multi-asset spend policy check (CCD / USDR / EURR)
node dist/cli.js spend-check --network testnet --asset USDR --amount 25.50 --max-per-tx 100 --max-daily 500 --pay-to 3KXsCtx2BeDgox9toTqGZc46NZ5ks4nRc3Apmgp8nBZshPCqBw

# Verify the captured Live Testnet Proof Pack JSON completely offline (zero network access)
node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json
```

---

## Honest Scope & Boundaries

- **Pre-Execution & Settlement Scope**: Cryptographic checks and `x402` finality verify counterparty identity, active registration, human lease validity, and payment settlement *at execution time*; they do not guarantee off-chain business quality after a response is delivered.
- **Offline Proof Pack Scope**: `verifyAuditProofPackOffline` proves deterministic RFC 8785 JCS hash integrity and internal consistency of the captured snapshot without network access; it does not check post-capture key rotations or later on-chain state changes.

---

## License

Released under the [MIT License](./LICENSE).

