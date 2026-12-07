import type { ScenarioVectorDescriptor } from "./types.js";

/**
 * Deterministic Anti-Spoofing Scenario Vector Catalog (`V01`–`V12`)
 * matching Section 4 of `docs/DESIGN_SPECIFICATION.md`.
 */
export const SCENARIO_VECTORS: readonly ScenarioVectorDescriptor[] = [
  {
    id: "V01",
    name: "trusted-baseline-unpaid",
    category: "baseline",
    description:
      "Active CIS-8004 badge + matching raw Agent Card SHA-256 + anchored ISO 17442-2 LEI x5c + pinned JCS tool + ALLOW delegation, sent without PAYMENT-SIGNATURE.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "PASS",
      executionGuard: "PASS",
    },
    expectedVerdict: "PASS",
    expectedInvokeHttpStatus: 402,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: true,
    expectedSettled: false,
  },
  {
    id: "V02",
    name: "trusted-baseline-settled",
    category: "baseline",
    description:
      "All three trust planes PASS plus valid x402 V2 Concordium sponsored V1 transaction co-signed by facilitator and finalized.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "PASS",
      executionGuard: "PASS",
    },
    expectedVerdict: "PASS",
    expectedInvokeHttpStatus: 200,
    expectedHandlerExecutions: 1,
    expectedX402Challenged: true,
    expectedSettled: true,
  },
  {
    id: "V03",
    name: "lei-unanchored-x5c",
    category: "lei-anti-spoofing",
    description:
      "Valid leaf signature on SD-JWT VC x5c, but root CA is not in operator trustedIssuerCertificates (UNANCHORED). Blocked pre-payment even if PAYMENT-SIGNATURE is attached.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "INDETERMINATE",
      executionGuard: "SKIP",
    },
    expectedVerdict: "INDETERMINATE",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V04",
    name: "lei-lapsed-gleif",
    category: "lei-anti-spoofing",
    description:
      "Caller-anchored ETSI organizationIdentifier (2.5.4.97) certificate for 004L5FPTUREIWK9T2N63 whose GLEIF registrationStatus is LAPSED (INACTIVE). Blocked pre-payment.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "FAIL",
      executionGuard: "SKIP",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V05",
    name: "lei-claim-string-spoof",
    category: "lei-anti-spoofing",
    description:
      "Valid Ed25519 DataIntegrityProof (eddsa-jcs-2022) VC asserting plain JSON credentialSubject.lei without an X.509 certificate carrier. Blocked pre-payment.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "INDETERMINATE",
      executionGuard: "SKIP",
    },
    expectedVerdict: "INDETERMINATE",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V06",
    name: "w3c-unbound-issuer",
    category: "lei-anti-spoofing",
    description:
      "Valid W3C VC v2 proof signed by did:key, but issuer URL https://vc.example/issuers/5678 is unbound and carries no X.509 LEI extension.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "INDETERMINATE",
      executionGuard: "SKIP",
    },
    expectedVerdict: "INDETERMINATE",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V07",
    name: "card-sha256-tampered",
    category: "concordium-card-integrity",
    description:
      "Active CIS-8004 token whose served Agent Card JSON was modified by 1 byte after on-chain metadata_hash pinning (CARD_HASH_MISMATCH).",
    expectedPlanes: {
      concordium: "FAIL",
      organizationLei: "PASS",
      executionGuard: "SKIP",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V08",
    name: "card-404-unminted-or-offline",
    category: "concordium-card-integrity",
    description:
      "On-chain Active CIS-8004 token whose agent_uri endpoint returns HTTP 404 JSON error body (live JyP9TtQC3HCNrTYR3sc2T failure mode).",
    expectedPlanes: {
      concordium: "FAIL",
      organizationLei: "PASS",
      executionGuard: "SKIP",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V09",
    name: "cis8004-revoked-or-owner-spoof",
    category: "concordium-card-integrity",
    description:
      "CIS-8004 on-chain status is Revoked or Agent Card concordium-badge/v1 owner CAIP-10 mismatches on_chain.owner_account.",
    expectedPlanes: {
      concordium: "FAIL",
      organizationLei: "PASS",
      executionGuard: "SKIP",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V10",
    name: "mcp-tool-rugpull-race",
    category: "execution-guard",
    description:
      "Tool schema mutates between initial check and synchronous post-await RFC 8785 JCS re-verification inside createDidisGuard (TOOL_DRIFT).",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "PASS",
      executionGuard: "FAIL",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V11",
    name: "approval-deadline-expired",
    category: "execution-guard",
    description:
      "Finite approvalDeadline has expired under LIVE_CURRENT_TIME or caller attempts HISTORICAL_REPLAY against protected /v1/agent/invoke.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "PASS",
      executionGuard: "FAIL",
    },
    expectedVerdict: "FAIL",
    expectedInvokeHttpStatus: 403,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: false,
    expectedSettled: false,
  },
  {
    id: "V12",
    name: "x402-invalid-sponsored-tx",
    category: "x402-settlement",
    description:
      "All trust planes PASS, but x402 PAYMENT-SIGNATURE carries an expired V1 transaction, wrong sponsor feePayer, or wrong recipient payTo.",
    expectedPlanes: {
      concordium: "PASS",
      organizationLei: "PASS",
      executionGuard: "PASS",
    },
    expectedVerdict: "PASS",
    expectedInvokeHttpStatus: 402,
    expectedHandlerExecutions: 0,
    expectedX402Challenged: true,
    expectedSettled: false,
  },
] as const;
