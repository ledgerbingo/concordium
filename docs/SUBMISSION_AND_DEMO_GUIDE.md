# Concordium Trusted Agents Hackathon — Judge Verification & Demo Video Guide

- **Project Name**: `Concordium × DID.is Trusted Agent Gateway`
- **Tagline**: *Verify first. Pay second. Prove everything offline.*
- **Live Service Home (`DID.is / Concordium`)**: `https://concordium.did.is/`
- **Live Deep Security Workbench**: `https://concordium.did.is/workbench`
- **Live A2A Agent Card**: `https://concordium.did.is/.well-known/agent-card.json`
- **Official Concordium Green Badge**: `https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet`
- **Presentation Deck (10-Slide PDF)**: [`./pitch-deck.pdf`](./pitch-deck.pdf)
- **Project Cover Image (`16:9`)**: [`../assets/project-cover.png`](../assets/project-cover.png)

---

## 1. 60-Second Judge Verification Checklist

### A. Live Public Endpoints & On-Chain Green Badge (Zero Local Setup)
1. **Verify Official Concordium Green Badge (`badge_valid: true`)**:
   ```bash
   curl -fsSL "https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet"
   ```
   - Confirms `token_id: 1630`, `token_address: "JyP9VfJwtqNA1veCzAQ9N"`, `on_chain.status: "Active"`, `hash_matches_on_chain: true` (`eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e`), and `issues: []`.
2. **Inspect Live Service Home & Deep Security Workbench**:
   - Open `https://concordium.did.is/` to test the 4 pre-payment presets (`Approved FX Settlement`, `No Human Lease`, `Unverified LEI Claim`, `Emergency Kill-Switch`) and inspect formatted badge/card/proof modals.
   - Open `https://concordium.did.is/workbench` and click **Inspect Green Badge** or **Inspect Live Proof Pack** in the top **Live Testnet Verified** strip.
3. **Inspect Finalized Concordium Testnet `x402` Sponsored V1 Settlement**:
   - Network CAIP-2: `ccd:4221332d34e1694168c2a0c0b3fd0f27`
   - Transaction Hash: `c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1`
   - Block Height / Block Hash: `51621583` / `eec425f8222152aa904a6d6a37232cbf3f15d9021ddf9e3a00f644353d2b789b`
   - Amount: `100000` microCCD (`0.1 CCD`) from Buyer `3CcqsHGej1ugytENSVQ5dVfmjxgavn97KjGwesdNg7S8Ci4hCC` to Merchant `3KXsCtx2BeDgox9toTqGZc46NZ5ks4nRc3Apmgp8nBZshPCqBw`
   - Fee Sponsor (`feePayer`): `4WKTmS9fv9saJph4QCAJdJDuaA2Uz172vfJDpASeHaRvL6Z89F` (`6191152` microCCD / `635 NRG`; buyer gas cost = `0 CCD`).

### B. Local Reproducibility & Offline Proof Verification (`< 60s`)
```bash
npm ci
npm run typecheck
npm test
node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json
```
Expected CLI output:
- `"status": "PASS"`, `"valid": true`
- `"bundleSha256": "4c4b5f3fa3b7c4cfa1c9c341c4335f4039e6da1f1762c4be066d2f6372e05405"`
- `"receiptSha256": "49db71f6e6ed0f62544d50cc1b5f7e915dc80944c640ed81298bedd515a73d8c"`
- All 11 cryptographic JCS and snapshot consistency checks `true` with **0 network calls**.

---

## 2. 3-Minute Demo Video Script & Recording Shot List

**Recommended Recording Setup**:
- Browser resolution: `1440 × 900` or `1920 × 1080` (100% zoom)
- Open Tab 1: `https://concordium.did.is/workbench`
- Open Tab 2: `https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet`
- Optional Terminal Split: repo directory ready to run `node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json`

### [0:00 – 0:30] The Problem & Live On-Chain Proof
- **Visual**: Show `https://concordium.did.is/workbench` hero + **Live Testnet Verified** strip, then briefly switch to Tab 2 (`check-badge` JSON showing `"badge_valid": true`).
- **Narration**:
  > "When an institutional AI agent pays another agent over x402 on Concordium, an on-chain transfer only proves money moved—it doesn't prove the counterparty is an active legal entity, that its Agent Card wasn't tampered with, or that a human approved this exact tool and budget.
  > We built the Concordium × DID.is Trusted Agent Gateway—a 100% standalone adapter with zero changes to DID.is core. Right at the top, you can verify our live Concordium Testnet CIS-8004 green badge (`tokenId 1630`) and our finalized sponsored V1 x402 transaction."

### [0:30 – 1:15] Fail-Closed Pre-Payment Gate vs. Approved x402 Settlement (`§01`)
- **Visual**:
  1. Scroll to `§01`. Leave Step 1 unapproved and click **Invoke Protected Tool (`/v1/agent/invoke`)** → point to Step 3 showing `HTTP 403`, `0 executions`, `0` buyer signatures, `x402 Challenged: NO`.
  2. In Step 1, click **Issue Fresh Human Approval** (`+180s` finite lease for `treasury:quote_fx`).
  3. Click **Invoke Protected Tool (`/v1/agent/invoke`)** again → point to `HTTP 200`, `1 execution`, `1` buyer V1 signature, `SETTLED (CCD V1)`, and `VALID (RFC 8785 SHA-256)`.
- **Narration**:
  > "First, watch what happens without an active human lease: the gateway blocks the request pre-payment with HTTP 403—zero x402 challenges, zero wallet signatures, and zero tool runs.
  > Next, we issue a finite 3-minute human operator lease for `treasury:quote_fx` and invoke the exact same task. All three orthogonal planes—Concordium CIS-8004, ISO 17442-2 LEI X.509 certificate, and the JCS-pinned execution guard—evaluate to categorical PASS. Only then does the buyer verify the receipt, co-sign a sponsored Concordium V1 transaction, settle 0.1 CCD, and run the wrapped FX handler exactly once."

### [1:15 – 2:10] Anti-Spoofing Vectors (`§03`) & Institutional Safeguards (`§05`)
- **Visual**:
  1. Scroll to `§03` and click **Run V05** (`lei-claim-string-spoof`) or **Run V10** (`mcp-tool-rugpull-race`) → show categorical `INDETERMINATE` / `FAIL` and `0` executions in `§04`.
  2. Scroll to `§05 · Card 1 (Kill-Switch)` → click **Sign & Trip Kill-Switch** (`HMAC-SHA256 VERIFIED`).
  3. Scroll to `§05 · Card 2 (Multi-Asset Spend Guard)` → switch asset to **`USDR`**, enter `30` (above `0.5` / `25` cap), click **Apply Policy / Dry-Run Check** → show `DENY (PER_TX_LIMIT_EXCEEDED)`.
- **Narration**:
  > "We never use fuzzy numeric trust scores. Across 12 built-in fraud vectors—from plain-JSON LEI spoofing without an X.509 carrier to post-await MCP tool rug-pulls—any non-PASS plane halts execution before payment.
  > In Section 05, operators also get real-time HMAC-signed Kill-Switch webhooks, mutual DID-to-Concordium wallet binding checks, and atomic pre-signature spend caps across native CCD, USDR, and EURR."

### [2:10 – 2:55] Air-Gapped Offline Proof Pack & Tamper Detection (`§05 · Card 4` + CLI)
- **Visual**:
  1. In `§05 · Card 4`, click **Build & Verify Offline Proof Pack** → show `OFFLINE PASS` (`11/11` checks, zero network calls).
  2. Click **Simulate Tamper Check** → show `TAMPER DETECTED · FAIL` (`AGENT_CARD_RAW_HASH_MISMATCH`) while preserving the clean stored pack.
  3. Switch to terminal and run `node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json` → show `status: "PASS"`, `valid: true` on the real Testnet settlement bundle.
- **Narration**:
  > "Finally, every run exports a self-contained RFC 8785 JCS Proof Pack. Auditors can verify all 11 cryptographic digests completely air-gapped with zero network calls—and mutating even a single byte of the Agent Card or receipt triggers an immediate fail-closed error. Verify first, pay second, and prove everything offline."

---

## 3. Ready-to-Paste Hackathon Submission Summary

**Short Pitch (1–2 sentences)**:
Concordium × DID.is Trusted Agent Gateway enforces pre-payment counterparty verification—checking on-chain CIS-8004 Agent Cards, caller-anchored ISO 17442-2 LEI certificates, finite human delegation leases, kill-switches, and multi-asset (`CCD`/`USDR`/`EURR`) spend caps—before any `x402` sponsored Concordium transaction is signed, and exports air-gapped RFC 8785 Proof Packs.

**Key Highlights**:
1. **No Pay-to-Verify & Categorical Verdicts Only**: Trust planes (`CIS-8004`, `LEI x5c + GLEIF`, `createDidisGuard` JCS tool pin) run *before* `x402` challenges; spoofed or expired calls stop at `HTTP 403` with `0` wallet signatures and `0` handler runs.
2. **Verified Live on Concordium Testnet**: Minted `CIS-8004` agent (`JyP9VfJwtqNA1veCzAQ9N`, `tokenId: 1630`) with `badge_valid: true` (`issues: []`) and finalized sponsored V1 `x402` settlement (`c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1` at block `51621583`).
3. **Institutional Safeguards & Offline Auditability**: Includes signed `HMAC-SHA256` counterparty kill-switches, mutual `DID` ↔ Concordium account binding, atomic `CCD`/`USDR`/`EURR` spend caps, and zero-network `concordium-didis-proof-pack/v1` verification.
