# Concordium × DID.is Trusted Agent Gateway — Design Specification

- **Repository**: Standalone adapter repository (`concordium-trusted-agent-gateway`; zero private `DID.is` core source code)
- **Upstream Isolation Invariant**: `DID.is` core (`https://did.is`) remains **100% unmodified** (`0` lines changed)
- **Target Event & Hard Deadline**: Concordium Trusted Agents Hackathon — **2026-12-09 (UTC)**
- **Specification Date**: `2026-11-24`
- **Normative Posture**: Fail-closed, Zero PII, Categorical Evidence Only (`PASS` / `FAIL` / `INDETERMINATE`), No Trust Scores, No Pay-to-Verify

---

## 1. Architectural Boundary & Core Invariants

### 1.1 Strict Separation from `DID.is` Core
To preserve the neutrality, standards discipline, and core invariants of `DID.is` (`DID.is Whitepaper v1.0`, `2026-09-28`, §02, §25, §29), all Concordium-specific orchestration and `x402` settlement gating live in an external, standalone repository:

1. **Zero Core Mutation**: `DID.is` is consumed strictly through its public, documented interfaces (`https://did.is/api/v1/*` and `@didis/client@0.2.8` root exports including `createDidisGuard` and `canonicalJson`).
2. **Decisions Belong to the Relying Party (§02)**: `DID.is` provides cryptographic resolution, X.509/GLEIF organization carrier verification, and delegation verification. This gateway acts as an explicit **relying-party enforcement adapter** for Concordium agent workflows.
3. **Categorical Verdicts — Never Scores**: Every check emits discrete, auditable states (`PASS`, `FAIL`, `INDETERMINATE`, `SKIP`). Arbitrary numerical reputation or composite trust scores are forbidden.
4. **Elimination of `Pay-to-Verify` (§25, §29)**:
   - Verification and audit receipt generation (`POST /v1/trust/evaluate`) are **never paywalled**.
   - Paying CCD or PLT tokens (`USDR`, `EURR`) via `@x402/concordium` **never** upgrades an `INDETERMINATE` or `FAIL` identity/policy verdict into `PASS`.
   - On protected execution routes (`POST /v1/agent/invoke`), the fail-closed trust, LEI `x5c`, Concordium `CIS-8004` Agent Card SHA-256, and `@didis/client` (`createDidisGuard`) pre-execution checks run **before** `x402` payment negotiation. Untrusted, spoofed, lapsed, drifted, or expired requests are rejected immediately (`HTTP 403`, `application/problem+json`) with **0 payment challenges** and **0 wrapped handler executions**.

### 1.2 Standards Maturity Classification (Honest Labeling)
In accordance with `DID.is` verification honesty rules, specifications are classified by their actual standardization status and never overstated:

| Artifact / Protocol | Classification | Role in Gateway |
| :--- | :--- | :--- |
| W3C DID Core 1.0, VC Data Model 2.0, EdDSA Data Integrity (`eddsa-jcs-2022`), RFC 8785 (JCS), RFC 9457 (Problem Details), ISO 17442-1 / ISO 17442-2 (LEI in X.509) | **Published International / IETF / W3C / ISO Standards** | DID resolution, JCS canonicalization (`rfc8785-binary64-v1`), X.509 LEI OID (`1.3.6.1.4.1.52266.1`) & ETSI `organizationIdentifier` (`2.5.4.97`) verification, error envelopes. |
| IETF SD-JWT / SD-JWT VC (`dc+sd-jwt`), MCP (`2025-11-25`), A2A Agent Card | **Active Draft / Open Industry Specifications** | Selective-disclosure organizational credentials (`x5c`), pinned tool definitions, Agent Card discovery. |
| Concordium `CIS-8004` (Agent Registry), `CIS-8` (External Key Registry), Concordium Badge A2A Extension `v1`, `did:ccd`, CAIP-2/10/19 (`ccd:*`), `@x402/core` & `@x402/concordium` (`v2.32.0`) | **Ecosystem / Draft Specifications** | On-chain agent NFT (`CIS-2`) ownership & `Active` state, raw Agent Card `metadata_hash` SHA-256 integrity, cross-chain key binding, sponsored V1 transaction settlement (`exact` scheme). |

---

## 2. System Pipeline & Two-Stage Gate Architecture

```text
Caller / Counterparty Agent
   │
   ├─► [Stage A: Unpaid Verification Endpoint] POST /v1/trust/evaluate
   │      ├── Gate 1: Concordium CIS-8004 / Badge / Raw Agent Card SHA-256 Verifier
   │      ├── Gate 2: DID.is Organization LEI x5c + GLEIF Active Policy Gate (@didis/client)
   │      └── Gate 3: Optional Tool Pin (RFC 8785 JCS) + Delegation / Finite Lease Check
   │      └──► Returns Categorical Verdict (PASS | FAIL | INDETERMINATE) + Signed/Hashed Audit Receipt
   │           (0 CCD charged; payment cannot influence verdict)
   │
   └─► [Stage B: Protected Execution Endpoint] POST /v1/agent/invoke
          ├── Step 1 (Pre-Payment Hook): Runs Gate 1 + Gate 2 + Gate 3 (createDidisGuard)
          │      └── If FAIL or INDETERMINATE ──► HTTP 403 Problem Details
          │                                       (handlerExecutions = 0, x402 challenged = false)
          ├── Step 2 (x402 V2 Payment Gate): x402HTTPResourceServer + ExactConcordiumScheme
          │      ├── No PAYMENT-SIGNATURE header ──► HTTP 402 + PAYMENT-REQUIRED header (Cache-Control: no-store)
          │      │                                   (handlerExecutions = 0)
          │      └── Valid V2 Concordium Sponsored V1 Tx ──► Facilitator verify()
          │             └── Verification fails ──► HTTP 402 VerifyError (handlerExecutions = 0)
          └── Step 3 (Guarded Dispatch & Settlement):
                 ├── Synchronous final pin canonical byte re-check + finite deadline re-check (no intermediate await)
                 ├── Execute inert/domain wrapped handler (increments observed handlerExecutions += 1)
                 └── Facilitator settle() (sponsor co-sign + submit + waitForFinalization)
                        └── Returns HTTP 200 + PAYMENT-RESPONSE header + Execution Audit Receipt
```

### 2.1 Time Model & Historical Replay Separation
Per `signed-permission-demos` discipline, the gateway enforces an explicit dual-mode time contract and **never disables expiry validation**:

- **`evaluationMode: "LIVE_CURRENT_TIME"` (Required for `POST /v1/agent/invoke`)**:
  - Evaluates X.509 `notBefore`/`notAfter`, delegation `expires`, local approval `approvalDeadline` (ISO-8601 UTC), and Concordium sponsored transaction `header.expiry` (`nowSeconds < expiry <= nowSeconds + min(600, maxTimeoutSeconds)`) against the live system clock.
  - Protected tool execution **rejects** any request attempting `HISTORICAL_REPLAY`.
- **`evaluationMode: "HISTORICAL_REPLAY"` (Permitted only on read-only `POST /v1/trust/evaluate`)**:
  - Evaluates archived fixtures against an explicit `capturedAt` timestamp and static archived snapshot evidence.
  - Every response and audit receipt carries `replayDisclaimer`: *"Historical replay verifies archived cryptographic bytes at capturedAt only; it does not establish current live DID control, current GLEIF registration status, current on-chain CIS-8004 status, or execution authorization."*

---

## 3. Normative Concordium & x402 Wire Constants

| Parameter | Mainnet Value | Testnet Value |
| :--- | :--- | :--- |
| **CAIP-2 Network ID** | `ccd:9dd9ca4d19e9393877d2c44b70f89acb` | `ccd:4221332d34e1694168c2a0c0b3fd0f27` |
| **`CIS-8004` Agent Registry Contract** | `<10082,0>` (`ccd:9dd9ca4d19e9393877d2c44b70f89acb:10082.0`) | `<12802,0>` (`ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0`) |
| **`CIS-8` External Key Registry** | `<10081,0>` (`ccd:9dd9ca4d19e9393877d2c44b70f89acb:10081.0`) | `<12801,0>` (`ccd:4221332d34e1694168c2a0c0b3fd0f27:12801.0`) |
| **gRPC v2 Endpoint** | `grpc.mainnet.concordium.software:20000` | `grpc.testnet.concordium.com:20000` |
| **Agent Registry MCP / REST** | `https://agent-registry-mcp.concordium.com` | `https://agent-registry-mcp.concordium.com` (`?network=testnet`) |
| **A2A Badge Extension URI** | `https://docs.concordium.com/a2a-extensions/concordium-badge/v1` | Same |
| **x402 Scheme & Default Assets** | `scheme: "exact"`, `CCD` (6 decimals) or PLT `USDR` / `EURR` (6 decimals, chain-verified) | Same |
| **x402 Sponsored Tx Rules** | Concordium Tx `version === 1`, `header.sponsor === extra.feePayer`, `MAX_EXPIRY_OFFSET_SECONDS = 600`, `requireFinalization = true` (`60000 ms`) | Same |

---

## 4. Anti-Spoofing Scenario Vector Matrix (`V01`–`V12`)

Every request to the gateway is evaluated across **three orthogonal evidence planes**:
1. **Plane C (Concordium Registry & Card Integrity)**: On-chain `CIS-8004` registration, `Active` status, `owner_account`, CAIP-2/10/19 consistency, A2A `concordium-badge/v1` extension conformance, and raw served Agent Card SHA-256 (`card_sha256 === on_chain.metadata_hash_hex`).
2. **Plane L (`DID.is` Organization LEI & DID Policy)**: Subject DID resolution (`didResolution: "required"`) and `organizationLei` verified strictly via **operator-configured** `trustedIssuerCertificates` (`CALLER_ANCHORED` X.509 `ISO_17442_2_EXTENSION` or `ETSI_ORG_IDENTIFIER` + `ACTIVE`/`ISSUED` GLEIF snapshot match). Caller-supplied trust roots in request payloads are ignored/rejected.
3. **Plane G (Pre-Execution Guard & Bounded Lease)**: `@didis/client` (`createDidisGuard`) pinned tool RFC 8785 JCS `definitionSha256`, exact capability delegation (`verifyTool` `ALLOW` bound to operator `root`), synchronous post-await definition re-comparison, and finite `approvalDeadline` under `LIVE_CURRENT_TIME`.

**Fail-Closed Combination Rule**:
- Overall Trust Verdict is `PASS` **if and only if** every applicable plane evaluates to `PASS`.
- Otherwise: if any plane evaluates to `FAIL`, overall verdict is `FAIL`; else `INDETERMINATE`.
- Both `FAIL` and `INDETERMINATE` **block execution** (`HTTP 403`) prior to `x402` payment processing (`x402Challenged = false`, `settlementAttempts = 0`, `handlerExecutions = 0`).

| Vector ID | Scenario Name | Concordium `CIS-8004` / Agent Card Input | `DID.is` Credential / LEI Input | Guard / Time / Payment Input | Plane Outcomes (`C` / `L` / `G`) | Overall Verdict | Execution & x402 Outcome |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`V01`** | `trusted-baseline-unpaid` | `Active` token, HTTP 200 Agent Card, raw SHA-256 matches `metadata_hash_hex`, valid `concordium-badge/v1` CAIP-19/10 | `lei-confirmed`: `SD-JWT VC` (`x5c` `ISO_17442_2_EXTENSION`, `506700GE1G29325QX363`, `ACTIVE`/`ISSUED`, operator root CA) | Pin matches JCS SHA-256, `ALLOW` delegation, live finite deadline, **no** `PAYMENT-SIGNATURE` | `PASS` / `PASS` / `PASS` | **`PASS`** | `HTTP 402` + `PAYMENT-REQUIRED` (`no-store`), `handlerExecutions = 0` |
| **`V02`** | `trusted-baseline-settled` | Same as `V01` | Same as `V01` (`lei-confirmed`) | Valid V2 Concordium sponsored V1 tx (`exact`, `feePayer` match, finalized) | `PASS` / `PASS` / `PASS` | **`PASS`** | `HTTP 200` + `PAYMENT-RESPONSE`, `handlerExecutions = 1` |
| **`V03`** | `lei-unanchored-x5c` | Valid `Active` badge & matching card SHA-256 | `lei-unanchored`: valid leaf signature on `x5c`, but issuer root CA **not** in operator trust store (`UNANCHORED`) | Even if caller attaches valid `PAYMENT-SIGNATURE` | `PASS` / `INDETERMINATE` / `SKIP` | **`INDETERMINATE`** | `HTTP 403` (`x402Challenged = false`, `settlementAttempts = 0`, `handlerExecutions = 0`) |
| **`V04`** | `lei-lapsed-gleif` | Valid `Active` badge & matching card SHA-256 | `lei-lapsed`: anchored `ETSI_ORG_IDENTIFIER` (`2.5.4.97`) cert for `004L5FPTUREIWK9T2N63`, GLEIF `registrationStatus = LAPSED` (`INACTIVE`) | Even if caller attaches valid `PAYMENT-SIGNATURE` | `PASS` / `FAIL` / `SKIP` | **`FAIL`** | `HTTP 403` (`settlementAttempts = 0`, `handlerExecutions = 0`) |
| **`V05`** | `lei-claim-string-spoof` | Valid `Active` badge & matching card SHA-256 | `claim-spoof`: valid `did:key` `eddsa-jcs-2022` VC asserting plain JSON `credentialSubject.lei` with **no** X.509 carrier | Live clock, unpaid or pre-signed payment | `PASS` / `INDETERMINATE` / `SKIP` | **`INDETERMINATE`** | `HTTP 403` (`settlementAttempts = 0`, `handlerExecutions = 0`) |
| **`V06`** | `w3c-unbound-issuer` | Valid `Active` badge & matching card SHA-256 | `w3c-unbound`: valid `eddsa-jcs-2022` proof by `did:key`, but `issuer: "https://vc.example"` is unbound & lacks X.509 LEI carrier | Live clock | `PASS` / `INDETERMINATE` / `SKIP` | **`INDETERMINATE`** | `HTTP 403` (`handlerExecutions = 0`) |
| **`V07`** | `card-sha256-tampered` | `Active` on-chain token, HTTP 200 Agent Card modified by 1 byte after on-chain `metadata_hash` pin (`card_sha256 !== metadata_hash_hex`) | `lei-confirmed` (`PASS`) | Live clock | `FAIL` / `PASS` / `SKIP` | **`FAIL`** | `HTTP 403` (`CARD_HASH_MISMATCH`, `handlerExecutions = 0`) |
| **`V08`** | `card-404-unminted-or-offline` | On-chain `Active` token (`JyP9TtQC3HCNrTYR3sc2T` pattern), `agent_uri` returns HTTP 404 JSON error body | `lei-confirmed` (`PASS`) | Live clock | `FAIL` / `PASS` / `SKIP` | **`FAIL`** | `HTTP 403` (`CARD_FETCH_FAILED`, `handlerExecutions = 0`) |
| **`V09`** | `cis8004-revoked-or-owner-spoof` | On-chain `CIS-8004` `status = "Revoked"` **or** Agent Card `owner.account` CAIP-10 mismatches `on_chain.owner_account` / wrong CAIP-2 chain | `lei-confirmed` (`PASS`) | Live clock | `FAIL` / `PASS` / `SKIP` | **`FAIL`** | `HTTP 403` (`BADGE_INVALID`, `handlerExecutions = 0`) |
| **`V10`** | `mcp-tool-rugpull-race` | Valid `Active` badge & matching card SHA-256 | `lei-confirmed` (`PASS`) | Tool definition mutates asynchronously between initial pin check and final post-await synchronous JCS re-check | `PASS` / `PASS` / `FAIL` | **`FAIL`** | `HTTP 403` (`TOOL_DRIFT`, `handlerExecutions = 0`) |
| **`V11`** | `approval-deadline-expired` | Valid `Active` badge & matching card SHA-256 | `lei-confirmed` (`PASS`) | Finite `approvalDeadline` or delegation `expires` crossed during authorization await; **or** `HISTORICAL_REPLAY` sent to `/v1/agent/invoke` | `PASS` / `PASS` / `FAIL` | **`FAIL`** | `HTTP 403` (`APPROVAL_EXPIRED` / `REPLAY_NOT_ALLOWED_FOR_EXECUTION`, `handlerExecutions = 0`) |
| **`V12`** | `x402-invalid-sponsored-tx` | Valid `Active` badge & matching card SHA-256 | `lei-confirmed` (`PASS`) | Trust + Guard `PASS`, but `PAYMENT-SIGNATURE` carries expired tx / wrong `feePayer` / wrong `payTo` / V0 non-sponsored tx | `PASS` / `PASS` / `PASS` | **`PASS`** (Trust) / **Payment Reject** | `HTTP 402` (`VerifyError`, `handlerExecutions = 0`, `settled = false`) |

---

## 5. Gateway API & Deterministic Audit Receipt Schemas

### 5.1 Endpoints Overview

| Method & Path | Payment Required | Purpose |
| :--- | :--- | :--- |
| `GET /healthz` | None (`200`) | Liveness, configured Concordium CAIP-2 network, operator DID root, and upstream `DID.is` base URL. Zero secrets exposed. |
| `GET /v1/vectors` | None (`200`) | Lists deterministic anti-spoofing scenario vector metadata (`V01`–`V12`) for reproducible verification and hackathon judges. |
| `POST /v1/trust/evaluate` | **Never (`200` / `400`)** | Evaluates Plane C + Plane L (+ optional Plane G preview) in `LIVE_CURRENT_TIME` or `HISTORICAL_REPLAY` mode. Emits categorical verdict and JCS-hashed `AuditReceipt`. |
| `POST /v1/agent/invoke` | **Post-Trust `x402` (`exact`)** | Enforces Plane C + Plane L + Plane G in `LIVE_CURRENT_TIME` first (`403` on non-`PASS`), then enforces `@x402/concordium` V2 payment (`402` if unpaid/invalid), invokes guard-wrapped handler, settles sponsored V1 tx, and returns `200` + `PAYMENT-RESPONSE` + execution `AuditReceipt`. |

### 5.2 Request & Response Wire Contracts

#### `POST /v1/trust/evaluate` — Request Body
```json
{
  "evaluationMode": "LIVE_CURRENT_TIME",
  "capturedAt": null,
  "concordium": {
    "network": "testnet",
    "tokenAddress": "JyP9TtQC3HCNrTYR3sc2T",
    "expectedOwnerAccount": "3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB",
    "didCcd": "did:ccd:testnet:acc:3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB"
  },
  "identity": {
    "subjectDid": "did:key:z6MktF3QBJd2CAyqYVs1nHD8aZTW9BCW3JqyP2teFiRZSRx1",
    "expectedOrganizationLei": "506700GE1G29325QX363",
    "credential": "<dc+sd-jwt or W3C VC v2 JSON>"
  },
  "toolCall": {
    "tool": "treasury_quote_fx",
    "capability": "treasury:quote_fx",
    "approvalDeadline": "2026-12-01T12:00:00Z"
  }
}
```
> **Security Rule**: `trustedIssuerCertificates` and `operatorRootDid` are **never** accepted from external callers on `/v1/agent/invoke`; they are pinned in gateway server configuration so an attacker cannot self-anchor a spoofed X.509 root CA or delegation root.

#### Deterministic `AuditReceipt` Schema (`receiptVersion: "concordium-didis-receipt/v1"`)
All receipts are canonicalized with RFC 8785 JCS (`rfc8785-binary64-v1` via `@didis/client` `canonicalJson`) over the receipt body (excluding `receiptSha256`) to compute `receiptSha256`:

```json
{
  "receiptVersion": "concordium-didis-receipt/v1",
  "evaluationMode": "LIVE_CURRENT_TIME",
  "evaluatedAt": "2026-11-24T07:50:00.000Z",
  "capturedAt": null,
  "replayDisclaimer": null,
  "verdict": "PASS",
  "planes": {
    "concordium": {
      "status": "PASS",
      "networkCaip2": "ccd:4221332d34e1694168c2a0c0b3fd0f27",
      "cis8004Contract": "ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0",
      "tokenAddress": "JyP9TtQC3HCNrTYR3sc2T",
      "tokenId": 0,
      "onChainStatus": "Active",
      "ownerAccount": "3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB",
      "agentUri": "https://concordium.did.is/fixtures/agent-card.json",
      "onChainMetadataHashHex": "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
      "servedCardSha256Hex": "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
      "badgeExtensionConformant": true,
      "legacyEmbeddingWarning": false,
      "checks": {
        "onChainAgentFound": true,
        "statusActive": true,
        "cardFetched": true,
        "hashMatchesOnChain": true,
        "badgeExtensionValid": true,
        "ownerMatches": true,
        "caipConsistent": true
      },
      "issues": []
    },
    "organizationLei": {
      "status": "PASS",
      "subjectDid": "did:key:z6MktF3QBJd2CAyqYVs1nHD8aZTW9BCW3JqyP2teFiRZSRx1",
      "expectedLei": "506700GE1G29325QX363",
      "issuerAnchor": "X509_CERTIFICATE",
      "issuerTrustResult": "CALLER_ANCHORED",
      "carrier": "ISO_17442_2_EXTENSION",
      "organizationStatus": "CONFIRMED",
      "gleifSnapshotStatus": "MATCHED",
      "entityStatus": "ACTIVE",
      "registrationStatus": "ISSUED",
      "sourceAsOf": "2026-11-16T16:00:00Z",
      "leafCertSha256": "7444e78673567210eef16bb0a6e0dddf4571532c1c3b029989ddce3cd8200473",
      "detail": "LEI 506700GE1G29325QX363 verified via caller-anchored X.509 certificate"
    },
    "executionGuard": {
      "status": "PASS",
      "operatorRootDid": "did:web:did.is",
      "tool": "treasury_quote_fx",
      "capability": "treasury:quote_fx",
      "pinnedDefinitionSha256": "4b9c2f0e0d3d5a7e9e4c1b8a7f6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b",
      "approvalDeadline": "2026-12-01T12:00:00.000Z",
      "delegationDecision": "ALLOW"
    }
  },
  "paymentGate": {
    "payToVerifyEnforced": false,
    "x402Challenged": true,
    "paymentFlow": "authorization",
    "scheme": "exact",
    "network": "ccd:4221332d34e1694168c2a0c0b3fd0f27",
    "asset": "CCD",
    "amount": "100000",
    "feePayer": "3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB",
    "settled": true,
    "payer": "4DDvjwdcLmTy1Ar9FCKKPMiABrS261TvyXJGr4n4ypuuogXeFF",
    "transactionHash": "9a7f3e2c1b0d8f6a4e2c0b9a8f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c"
  },
  "execution": {
    "attempted": true,
    "completed": true,
    "handlerExecutions": 1
  },
  "limitations": [
    "Pre-execution check and x402 settlement do not verify off-chain business performance after response delivery.",
    "Organization LEI validation relies on operator-configured X.509 roots and the dated GLEIF Golden Copy snapshot; EU QTSP trusted lists are not checked.",
    "CIS-8004, CIS-8, did:ccd, and x402 are ecosystem/draft specifications, not published ISO/W3C recommendations."
  ],
  "jcsProfile": "rfc8785-binary64-v1",
  "receiptSha256": "<64-char lowercase hex SHA-256 over RFC 8785 JCS canonical receipt>"
}
```

### 5.3 Error Contract (RFC 9457 `application/problem+json`)
Non-`PASS` trust evaluations on `/v1/agent/invoke` return `HTTP 403` with `application/problem+json` and include the deterministic `receipt` and `handlerExecutions: 0` so callers and auditors can verify why execution was denied without triggering payment:

```json
{
  "type": "https://concordium.did.is/problems/trust-gate-denied",
  "title": "Pre- execution trust or policy gate not satisfied",
  "status": 403,
  "code": "POLICY_NOT_SATISFIED",
  "detail": "Organization LEI verdict is INDETERMINATE: unverified string claims without an anchored X.509 carrier are never accepted.",
  "handlerExecutions": 0,
  "x402Challenged": false,
  "receipt": { "...": "AuditReceipt" }
}
```

---

## 6. Live Deployment & On-Chain Testnet Evidence (`2026-12-03`)

The standalone gateway is deployed on an isolated Linux VM (`ufw` restricted to SSH only, zero public inbound `80`/`443` ports) behind a dedicated Cloudflare Tunnel at `https://concordium.did.is`, with `0` lines changed on production `https://did.is`.

- **Official Concordium Green Badge (`badge_valid: true`, `issues: []`)**:
  - `GET https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VfJwtqNA1veCzAQ9N?network=testnet`
  - `CIS-8004` Contract: `ccd:4221332d34e1694168c2a0c0b3fd0f27:12802.0` (`tokenId: 1630`, token `JyP9VfJwtqNA1veCzAQ9N`, status `Active`)
  - Served Agent Card (`https://concordium.did.is/.well-known/agent-card.json`) raw SHA-256 == on-chain `metadata_hash_hex`: `eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e`
- **Live Sponsored `x402` V1 Settlement & Pre-Payment Blocking**:
  - Operator Root DID: `did:key:z6Mkh7PwXqSxBFr9DMjGSu2M1865f7HDCMoio61DTRhQhrkr` → Agent Leaf DID: `did:key:z6MktF3QBJd2CAyqYVs1nHD8aZTW9BCW3JqyP2teFiRZSRx1` (`treasury:quote_fx`)
  - Lapsed LEI (`004L5FPTUREIWK9T2N63`) invocation blocked pre-payment (`HTTP 403`, `0` buyer signatures, `0` handler runs).
  - Valid invocation co-signed via `@concordium/web-sdk` V1 sponsored transaction and finalized on Concordium Testnet Block `51621583` (`eec425f8222152aa904a6d6a37232cbf3f15d9021ddf9e3a00f644353d2b789b`), Tx `c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1` (`100000` microCCD = `0.1 CCD`, sponsor paid `6191152` microCCD / `635 NRG`, buyer cost `0 CCD`).
- **Air-Gapped Offline Proof Pack (`assets/live-testnet-proof-pack.json`)**:
  - `packVersion`: `concordium-didis-proof-pack/v1`
  - `receiptSha256`: `49db71f6e6ed0f62544d50cc1b5f7e915dc80944c640ed81298bedd515a73d8c`
  - `bundleSha256`: `4c4b5f3fa3b7c4cfa1c9c341c4335f4039e6da1f1762c4be066d2f6372e05405`
  - Offline verification (`node dist/cli.js verify-proof-pack --file ./assets/live-testnet-proof-pack.json`): `status: "PASS"`, `valid: true` (`11/11` checks).

### Staging Isolation & Security Controls
- **Compute**: Dedicated small VM (physically isolated from production `https://did.is`).
- **Zero Inbound Web Ports**: Security group and host firewall expose **no** inbound `80` or `443`.
- **Ingress**: Dedicated `cloudflared` tunnel routing `https://concordium.did.is` → `http://127.0.0.1:8788`.
- **Secrets Isolation**: Concordium testnet/mainnet facilitator sponsor key (`CCD_SPONSOR_PRIVATE_KEY`) and optional `DIDIS_API_KEY` stored in a root-owned `0600` host environment file (`<env-dir>/gateway.env`), never committed to Git.
- **CI Policy**: GitHub Actions workflows are **omitted / disabled** to preserve Action minute quotas; clean-tree local archive verification (`git archive` + `npm ci` + `typecheck` + `test` + `build`) is the mandatory pre-release gate.

---

## 7. Reverse-Engineered Milestone Schedule to Submission (`2026-12-09`)

| Milestone | Target Window (UTC) | Concrete Deliverables | Exit Criteria / Verification Gate |
| :--- | :--- | :--- | :--- |
| **M0 — Spec & Standalone Repo Foundation** | **2026-11-24 (Day 1)** | `docs/DESIGN_SPECIFICATION.md`, standalone repository initialization, core TypeScript gateway (`CIS-8004` + `@didis/client` LEI `x5c` + `guard` + `@x402/concordium` V2), deterministic `V01`–`V12` test suite. | `0` diffs in `DID.is` core; 100% pass on isolated `git archive` build/typecheck/tests. |
| **M1 — Live Testnet Agent Registration & Sponsor Harness** | **2026-11-25 – 2026-11-28** | Mint dedicated Concordium Testnet `CIS-8004` (`<12802,0>`) agent NFT, host static conformant `concordium-badge/v1` Agent Card JSON, pin exact served SHA-256 via `set_agent_uri`, wire testnet facilitator sponsor account (`grpc.testnet.concordium.com:20000`). | Live `GET /v1/check-badge/<token>` returns `badge_valid: true`, `issues: []`; live testnet sponsored `CCD`/`USDR` `x402` E2E settlement finalized on `ccd:4221332d34e1694168c2a0c0b3fd0f27`. |
| **M2 — Guided Verification Workbench & Counterparty Agent CLI** | **2026-11-29 – 2026-12-02** | Interactive read/invoke workbench (`LIVE_CURRENT_TIME` vs labeled `HISTORICAL_REPLAY`), visual actor/dispatch boundary separation, real-time `handlerExecutions` & `AuditReceipt` inspector, reproducible CLI agent buyer demo. | Desktop/mobile light/dark browser verification (`signed-permission-demos` steps 4–6); contradictory/pending fixture tests pass; zero false-success states. |
| **M3 — Isolated Staging Deployment (`concordium.did.is`)** | **2026-12-03 – 2026-12-05** | Provision isolated Linux VM + `systemd` unit + Cloudflare Tunnel for `concordium.did.is`, runbook & rollback script, rate-limit & body-size hardening. | `https://concordium.did.is/healthz` & `/v1/vectors` live via Tunnel; `https://did.is` latency/services unaffected; zero inbound 80/443. |
| **M4 — Hackathon Packaging, Public Audit & Submission Buffer** | **2026-12-06 – 2026-12-08** *(24h buffer before **2026-12-09** deadline)* | Secret/history hygiene audit before any repository visibility change (if required by judges), architecture diagram, recorded live walkthrough (showing `claim-spoof` & `lei-lapsed` blocked at `0` executions vs `lei-confirmed` + `CIS-8004` settled via `x402`), final submission packet. | Clean fresh-clone reproduction from `README.md` in `< 3 minutes`; all links, tx hashes on CCDExplorer Testnet, and `receiptSha256` digests independently verifiable before **2026-12-09**. |
