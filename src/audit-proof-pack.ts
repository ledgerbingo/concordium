import { createHash } from "node:crypto";
import { canonicalJson } from "@didis/client";
import type { BidirectionalBindingResult } from "./bidirectional-binding.js";
import {
  HISTORICAL_REPLAY_DISCLAIMER,
  JCS_PROFILE_ID,
  RECEIPT_SCHEMA_VERSION,
} from "./constants.js";
import type {
  KillSwitchSnapshot,
  KillSwitchSubjectState,
  SignedKillSwitchWebhook,
} from "./kill-switch.js";
import { combinePlaneVerdicts, verifyAuditReceiptIntegrity } from "./receipt.js";
import type { SpendDecision } from "./spend-policy-guard.js";
import type { AuditReceipt, CategoricalVerdict } from "./types.js";

export const AUDIT_PROOF_PACK_SCHEMA_VERSION = "concordium-didis-proof-pack/v1" as const;

export const OFFLINE_PROOF_PACK_DISCLAIMER =
  "Offline Audit Proof Pack verifies deterministic RFC 8785 JCS SHA-256 digests and embedded snapshot consistency at bundle creation time without network calls; it does not prove live post-capture DID rotation, GLEIF status transitions, or on-chain state mutations." as const;

export interface EmbeddedAgentCardArtifact {
  /** Exact UTF-8 JSON text served at evaluation time (preserves byte-exact SHA-256). */
  rawUtf8: string;
  /** Parsed Agent Card JSON object for offline inspection. */
  parsedJson: Record<string, unknown> | null;
  /** Hex SHA-256 over `Buffer.from(rawUtf8, "utf8")`. */
  rawSha256: string;
  /** Hex SHA-256 over RFC 8785 JCS canonicalization of `parsedJson` (when parseable). */
  jcsSha256: string | null;
}

export interface EmbeddedDidDocumentArtifact {
  subjectDid: string;
  didDocument: Record<string, unknown>;
  jcsSha256: string;
}

export interface EmbeddedToolDefinitionArtifact {
  tool: string;
  capability: string | null;
  definition: Record<string, unknown>;
  jcsSha256: string;
}

export interface EmbeddedChainRegistrySnapshot {
  networkCaip2: string;
  cis8004Contract: string;
  tokenAddress: string;
  ownerAccount: string | null;
  onChainStatus: string | null;
  onChainMetadataHashHex: string | null;
  rawCheckBadgeResponse?: Record<string, unknown> | null;
  jcsSha256: string;
}

export interface EmbeddedSettlementArtifact {
  settled: boolean;
  network: string;
  asset: string;
  amountAtomic: string;
  payer: string | null;
  payTo: string | null;
  feePayer: string | null;
  transactionHash: string | null;
}

export interface AuditProofPackArtifacts {
  agentCard: EmbeddedAgentCardArtifact | null;
  chainRegistrySnapshot: EmbeddedChainRegistrySnapshot | null;
  didDocument: EmbeddedDidDocumentArtifact | null;
  bidirectionalBinding: BidirectionalBindingResult | null;
  killSwitchState: KillSwitchSubjectState | null;
  killSwitchSnapshot: KillSwitchSnapshot | null;
  latestKillSwitchWebhook: SignedKillSwitchWebhook | null;
  spendDecision: SpendDecision | null;
  toolDefinition: EmbeddedToolDefinitionArtifact | null;
  settlement: EmbeddedSettlementArtifact | null;
}

export interface AuditProofPackBody {
  packVersion: typeof AUDIT_PROOF_PACK_SCHEMA_VERSION;
  createdAt: string;
  jcsProfile: typeof JCS_PROFILE_ID;
  offlineDisclaimer: string;
  historicalReplayDisclaimer: string;
  receipt: AuditReceipt;
  artifacts: AuditProofPackArtifacts;
}

export interface AuditProofPack extends AuditProofPackBody {
  bundleSha256: string;
}

export interface BuildAuditProofPackInput {
  createdAt?: string;
  receipt: AuditReceipt;
  agentCardRawUtf8?: string | Uint8Array | null;
  agentCardJson?: Record<string, unknown> | null;
  chainRegistryRawResponse?: Record<string, unknown> | null;
  didDocument?: Record<string, unknown> | null;
  subjectDid?: string | null;
  bidirectionalBinding?: BidirectionalBindingResult | null;
  killSwitchState?: KillSwitchSubjectState | null;
  killSwitchSnapshot?: KillSwitchSnapshot | null;
  latestKillSwitchWebhook?: SignedKillSwitchWebhook | null;
  spendDecision?: SpendDecision | null;
  toolDefinition?: {
    tool: string;
    capability?: string | null;
    definition: Record<string, unknown>;
  } | null;
  settlement?: Partial<EmbeddedSettlementArtifact> | null;
}

export type ProofPackVerificationIssueCode =
  | "INVALID_PACK_SCHEMA"
  | "BUNDLE_HASH_MISMATCH"
  | "RECEIPT_VERSION_INVALID"
  | "RECEIPT_HASH_MISMATCH"
  | "RECEIPT_VERDICT_INCONSISTENT"
  | "AGENT_CARD_RAW_HASH_MISMATCH"
  | "AGENT_CARD_JSON_PARSE_MISMATCH"
  | "AGENT_CARD_RECEIPT_HASH_MISMATCH"
  | "CHAIN_SNAPSHOT_HASH_MISMATCH"
  | "DID_DOCUMENT_HASH_MISMATCH"
  | "DID_DOCUMENT_SUBJECT_MISMATCH"
  | "TOOL_DEFINITION_HASH_MISMATCH"
  | "TOOL_PIN_RECEIPT_MISMATCH"
  | "BIDIRECTIONAL_BINDING_SUBJECT_MISMATCH"
  | "BIDIRECTIONAL_BINDING_FAIL_UNREFLECTED"
  | "KILL_SWITCH_TRIPPED_DURING_PASS"
  | "SPEND_POLICY_DENIED_DURING_SETTLEMENT"
  | "SETTLEMENT_RECEIPT_MISMATCH";

export interface ProofPackVerificationIssue {
  code: ProofPackVerificationIssueCode;
  field: string;
  message: string;
  expected?: string;
  actual?: string;
}

export interface ProofPackOfflineVerificationChecks {
  schemaValid: boolean;
  bundleHashValid: boolean;
  receiptHashValid: boolean;
  receiptVerdictConsistent: boolean;
  agentCardArtifactValid: boolean;
  chainSnapshotArtifactValid: boolean;
  didDocumentArtifactValid: boolean;
  toolDefinitionArtifactValid: boolean;
  bidirectionalBindingConsistent: boolean;
  killSwitchConsistent: boolean;
  spendAndSettlementConsistent: boolean;
}

export interface VerifyAuditProofPackResult {
  status: Extract<CategoricalVerdict, "PASS" | "FAIL">;
  valid: boolean;
  packVersion: string | null;
  bundleSha256: string | null;
  computedBundleSha256: string | null;
  receiptSha256: string | null;
  receiptVerdict: CategoricalVerdict | null;
  checks: ProofPackOfflineVerificationChecks;
  issues: ProofPackVerificationIssue[];
}

function sha256Utf8(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function sha256Jcs(value: unknown): string {
  return sha256Utf8(canonicalJson(value));
}

export function computeProofPackBodySha256(body: AuditProofPackBody): string {
  return sha256Jcs(body);
}

/**
 * Builds a deterministic, self-contained `concordium-didis-proof-pack/v1` bundle
 * anchored by RFC 8785 JCS (`canonicalJson`) SHA-256 over the entire bundle body.
 */
export function buildAuditProofPack(input: BuildAuditProofPackInput): AuditProofPack {
  const createdAt = input.createdAt ?? input.receipt.evaluatedAt ?? new Date().toISOString();

  let agentCardArtifact: EmbeddedAgentCardArtifact | null = null;
  if (input.agentCardRawUtf8 !== undefined && input.agentCardRawUtf8 !== null) {
    const rawUtf8 =
      typeof input.agentCardRawUtf8 === "string"
        ? input.agentCardRawUtf8
        : Buffer.from(input.agentCardRawUtf8).toString("utf8");
    let parsedJson: Record<string, unknown> | null = input.agentCardJson ?? null;
    if (!parsedJson) {
      try {
        const parsed = JSON.parse(rawUtf8) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedJson = parsed as Record<string, unknown>;
        }
      } catch {
        parsedJson = null;
      }
    }
    agentCardArtifact = {
      rawUtf8,
      parsedJson,
      rawSha256: sha256Utf8(rawUtf8),
      jcsSha256: parsedJson ? sha256Jcs(parsedJson) : null,
    };
  } else if (input.agentCardJson) {
    const rawUtf8 = JSON.stringify(input.agentCardJson, null, 2);
    agentCardArtifact = {
      rawUtf8,
      parsedJson: input.agentCardJson,
      rawSha256: sha256Utf8(rawUtf8),
      jcsSha256: sha256Jcs(input.agentCardJson),
    };
  }

  const concordiumPlane = input.receipt.planes.concordium;
  const chainSnapshotCore = {
    networkCaip2: concordiumPlane.networkCaip2,
    cis8004Contract: concordiumPlane.cis8004Contract,
    tokenAddress: concordiumPlane.tokenAddress,
    ownerAccount: concordiumPlane.ownerAccount,
    onChainStatus: concordiumPlane.onChainStatus,
    onChainMetadataHashHex: concordiumPlane.onChainMetadataHashHex,
    rawCheckBadgeResponse: input.chainRegistryRawResponse ?? null,
  };
  const chainRegistrySnapshot: EmbeddedChainRegistrySnapshot = {
    ...chainSnapshotCore,
    jcsSha256: sha256Jcs(chainSnapshotCore),
  };

  let didDocumentArtifact: EmbeddedDidDocumentArtifact | null = null;
  if (input.didDocument) {
    const resolvedSubjectDid =
      input.subjectDid ??
      (typeof input.didDocument.id === "string" ? input.didDocument.id : null) ??
      input.receipt.planes.organizationLei.subjectDid;
    didDocumentArtifact = {
      subjectDid: resolvedSubjectDid,
      didDocument: input.didDocument,
      jcsSha256: sha256Jcs(input.didDocument),
    };
  }

  let toolDefinitionArtifact: EmbeddedToolDefinitionArtifact | null = null;
  if (input.toolDefinition) {
    toolDefinitionArtifact = {
      tool: input.toolDefinition.tool,
      capability:
        input.toolDefinition.capability ??
        input.receipt.planes.executionGuard.capability ??
        null,
      definition: input.toolDefinition.definition,
      jcsSha256: sha256Jcs(input.toolDefinition.definition),
    };
  }

  let settlementArtifact: EmbeddedSettlementArtifact | null = null;
  if (input.settlement || input.receipt.paymentGate) {
    const pg = input.receipt.paymentGate;
    settlementArtifact = {
      settled: input.settlement?.settled ?? pg?.settled ?? false,
      network: input.settlement?.network ?? pg?.network ?? concordiumPlane.networkCaip2,
      asset: input.settlement?.asset ?? pg?.asset ?? "CCD",
      amountAtomic: input.settlement?.amountAtomic ?? pg?.amount ?? "0",
      payer: input.settlement?.payer ?? pg?.payer ?? null,
      payTo: input.settlement?.payTo ?? input.spendDecision?.payTo ?? null,
      feePayer: input.settlement?.feePayer ?? pg?.feePayer ?? null,
      transactionHash: input.settlement?.transactionHash ?? pg?.transactionHash ?? null,
    };
  }

  const body: AuditProofPackBody = {
    packVersion: AUDIT_PROOF_PACK_SCHEMA_VERSION,
    createdAt,
    jcsProfile: JCS_PROFILE_ID,
    offlineDisclaimer: OFFLINE_PROOF_PACK_DISCLAIMER,
    historicalReplayDisclaimer: HISTORICAL_REPLAY_DISCLAIMER,
    receipt: input.receipt,
    artifacts: {
      agentCard: agentCardArtifact,
      chainRegistrySnapshot,
      didDocument: didDocumentArtifact,
      bidirectionalBinding:
        input.bidirectionalBinding ??
        input.receipt.planes.bidirectionalBinding ??
        null,
      killSwitchState:
        input.killSwitchState ??
        input.receipt.killSwitch ??
        null,
      killSwitchSnapshot: input.killSwitchSnapshot ?? null,
      latestKillSwitchWebhook: input.latestKillSwitchWebhook ?? null,
      spendDecision:
        input.spendDecision ??
        input.receipt.spendDecision ??
        null,
      toolDefinition: toolDefinitionArtifact,
      settlement: settlementArtifact,
    },
  };

  return {
    ...body,
    bundleSha256: computeProofPackBodySha256(body),
  };
}

/**
 * Synchronously verifies an `AuditProofPack` 100% offline with zero network I/O.
 * Detects any byte mutation across the outer bundle, inner `AuditReceipt`, Agent Card,
 * chain registry snapshot, DID Document, pinned MCP/agent tool definition, bidirectional
 * binding verdict, kill-switch state, or x402 spend/settlement summary.
 */
export function verifyAuditProofPackOffline(
  candidate: unknown,
): VerifyAuditProofPackResult {
  const issues: ProofPackVerificationIssue[] = [];
  const checks: ProofPackOfflineVerificationChecks = {
    schemaValid: false,
    bundleHashValid: false,
    receiptHashValid: false,
    receiptVerdictConsistent: false,
    agentCardArtifactValid: true,
    chainSnapshotArtifactValid: true,
    didDocumentArtifactValid: true,
    toolDefinitionArtifactValid: true,
    bidirectionalBindingConsistent: true,
    killSwitchConsistent: true,
    spendAndSettlementConsistent: true,
  };

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    issues.push({
      code: "INVALID_PACK_SCHEMA",
      field: "root",
      message: "AuditProofPack must be a non-null JSON object.",
    });
    return {
      status: "FAIL",
      valid: false,
      packVersion: null,
      bundleSha256: null,
      computedBundleSha256: null,
      receiptSha256: null,
      receiptVerdict: null,
      checks,
      issues,
    };
  }

  const pack = candidate as Partial<AuditProofPack> & Record<string, unknown>;
  const packVersion = typeof pack.packVersion === "string" ? pack.packVersion : null;
  const bundleSha256 = typeof pack.bundleSha256 === "string" ? pack.bundleSha256 : null;

  if (
    packVersion !== AUDIT_PROOF_PACK_SCHEMA_VERSION ||
    pack.jcsProfile !== JCS_PROFILE_ID ||
    !pack.receipt ||
    typeof pack.receipt !== "object" ||
    !pack.artifacts ||
    typeof pack.artifacts !== "object"
  ) {
    issues.push({
      code: "INVALID_PACK_SCHEMA",
      field: "packVersion",
      message: `Expected packVersion='${AUDIT_PROOF_PACK_SCHEMA_VERSION}', jcsProfile='${JCS_PROFILE_ID}', receipt, and artifacts.`,
      expected: AUDIT_PROOF_PACK_SCHEMA_VERSION,
      actual: String(packVersion),
    });
    return {
      status: "FAIL",
      valid: false,
      packVersion,
      bundleSha256,
      computedBundleSha256: null,
      receiptSha256: null,
      receiptVerdict: null,
      checks,
      issues,
    };
  }
  checks.schemaValid = true;

  const { bundleSha256: _ignoredHash, ...bodyRest } = pack;
  let computedBundleSha256: string | null = null;
  try {
    computedBundleSha256 = computeProofPackBodySha256(
      bodyRest as unknown as AuditProofPackBody,
    );
  } catch {
    computedBundleSha256 = null;
  }

  if (
    !bundleSha256 ||
    !/^[0-9a-f]{64}$/.test(bundleSha256) ||
    computedBundleSha256 !== bundleSha256
  ) {
    issues.push({
      code: "BUNDLE_HASH_MISMATCH",
      field: "bundleSha256",
      message: "Outer RFC 8785 JCS bundleSha256 does not match canonical pack body.",
      expected: bundleSha256 ?? undefined,
      actual: computedBundleSha256 ?? undefined,
    });
  } else {
    checks.bundleHashValid = true;
  }

  const receipt = pack.receipt as AuditReceipt;
  const receiptSha256 =
    typeof receipt.receiptSha256 === "string" ? receipt.receiptSha256 : null;
  const receiptVerdict = receipt.verdict ?? null;

  if (receipt.receiptVersion !== RECEIPT_SCHEMA_VERSION) {
    issues.push({
      code: "RECEIPT_VERSION_INVALID",
      field: "receipt.receiptVersion",
      message: `Unsupported receiptVersion '${String(receipt.receiptVersion)}'.`,
      expected: RECEIPT_SCHEMA_VERSION,
      actual: String(receipt.receiptVersion),
    });
  } else if (!verifyAuditReceiptIntegrity(receipt)) {
    issues.push({
      code: "RECEIPT_HASH_MISMATCH",
      field: "receipt.receiptSha256",
      message: "Embedded AuditReceipt JCS SHA-256 integrity verification failed.",
    });
  } else {
    checks.receiptHashValid = true;
  }

  if (receipt.planes?.concordium && receipt.planes?.organizationLei && receipt.planes?.executionGuard) {
    const expectedCombined = combinePlaneVerdicts({
      concordium: receipt.planes.concordium.status,
      organizationLei: receipt.planes.organizationLei.status,
      executionGuard: receipt.planes.executionGuard.status,
      ...(receipt.planes.bidirectionalBinding !== undefined
        ? { bidirectionalBinding: receipt.planes.bidirectionalBinding.status }
        : {}),
      ...(receipt.killSwitch?.tripped === true ? { killSwitchTripped: true } : {}),
    });
    if (receipt.verdict === expectedCombined) {
      checks.receiptVerdictConsistent = true;
    } else {
      issues.push({
        code: "RECEIPT_VERDICT_INCONSISTENT",
        field: "receipt.verdict",
        message: `Receipt verdict '${receipt.verdict}' disagrees with fail-closed combination '${expectedCombined}'.`,
        expected: expectedCombined,
        actual: receipt.verdict,
      });
    }
  } else {
    issues.push({
      code: "RECEIPT_VERDICT_INCONSISTENT",
      field: "receipt.planes",
      message: "Embedded AuditReceipt is missing one or more verification planes.",
    });
  }

  const artifacts = pack.artifacts as AuditProofPackArtifacts;

  // 1. Agent Card artifact integrity & cross-check with Plane C receipt
  if (artifacts.agentCard !== null && artifacts.agentCard !== undefined) {
    const card = artifacts.agentCard;
    const actualRawSha =
      typeof card.rawUtf8 === "string" ? sha256Utf8(card.rawUtf8) : null;
    if (!actualRawSha || actualRawSha !== card.rawSha256) {
      checks.agentCardArtifactValid = false;
      issues.push({
        code: "AGENT_CARD_RAW_HASH_MISMATCH",
        field: "artifacts.agentCard.rawSha256",
        message: "Embedded Agent Card rawUtf8 bytes do not match rawSha256.",
        expected: card.rawSha256,
        actual: actualRawSha ?? "null",
      });
    }

    if (typeof card.rawUtf8 === "string") {
      try {
        const reparsed = JSON.parse(card.rawUtf8) as unknown;
        if (!reparsed || typeof reparsed !== "object" || Array.isArray(reparsed)) {
          checks.agentCardArtifactValid = false;
          issues.push({
            code: "AGENT_CARD_JSON_PARSE_MISMATCH",
            field: "artifacts.agentCard.rawUtf8",
            message: "Embedded Agent Card rawUtf8 does not parse to a JSON object.",
          });
        } else {
          const reparsedJcsSha = sha256Jcs(reparsed);
          const embeddedParsedJcsSha = card.parsedJson ? sha256Jcs(card.parsedJson) : null;
          if (
            (card.jcsSha256 !== null && card.jcsSha256 !== reparsedJcsSha) ||
            (embeddedParsedJcsSha !== null && embeddedParsedJcsSha !== reparsedJcsSha)
          ) {
            checks.agentCardArtifactValid = false;
            issues.push({
              code: "AGENT_CARD_JSON_PARSE_MISMATCH",
              field: "artifacts.agentCard.parsedJson",
              message: "Embedded Agent Card parsedJson/jcsSha256 diverges from rawUtf8 JSON.",
              expected: reparsedJcsSha,
              actual: embeddedParsedJcsSha ?? String(card.jcsSha256),
            });
          }
        }
      } catch {
        if (card.parsedJson !== null || card.jcsSha256 !== null) {
          checks.agentCardArtifactValid = false;
          issues.push({
            code: "AGENT_CARD_JSON_PARSE_MISMATCH",
            field: "artifacts.agentCard.rawUtf8",
            message: "Embedded Agent Card rawUtf8 is invalid JSON despite non-null parsedJson.",
          });
        }
      }
    }

    const servedSha = receipt.planes?.concordium?.servedCardSha256Hex;
    if (servedSha && actualRawSha && servedSha.toLowerCase() !== actualRawSha.toLowerCase()) {
      checks.agentCardArtifactValid = false;
      issues.push({
        code: "AGENT_CARD_RECEIPT_HASH_MISMATCH",
        field: "artifacts.agentCard.rawSha256",
        message: "Embedded Agent Card SHA-256 disagrees with receipt.planes.concordium.servedCardSha256Hex.",
        expected: servedSha,
        actual: actualRawSha,
      });
    }
  }

  // 2. Chain Registry Snapshot integrity
  if (artifacts.chainRegistrySnapshot !== null && artifacts.chainRegistrySnapshot !== undefined) {
    const snap = artifacts.chainRegistrySnapshot;
    const { jcsSha256: snapDeclaredHash, ...snapCore } = snap;
    const computedSnapHash = sha256Jcs(snapCore);
    if (computedSnapHash !== snapDeclaredHash) {
      checks.chainSnapshotArtifactValid = false;
      issues.push({
        code: "CHAIN_SNAPSHOT_HASH_MISMATCH",
        field: "artifacts.chainRegistrySnapshot.jcsSha256",
        message: "Chain registry snapshot JCS SHA-256 does not match snapshot content.",
        expected: snapDeclaredHash,
        actual: computedSnapHash,
      });
    }
    if (
      snap.tokenAddress !== receipt.planes?.concordium?.tokenAddress ||
      snap.networkCaip2 !== receipt.planes?.concordium?.networkCaip2
    ) {
      checks.chainSnapshotArtifactValid = false;
      issues.push({
        code: "CHAIN_SNAPSHOT_HASH_MISMATCH",
        field: "artifacts.chainRegistrySnapshot.tokenAddress",
        message: "Chain registry snapshot tokenAddress/networkCaip2 disagrees with receipt Plane C.",
      });
    }
  }

  // 3. DID Document snapshot integrity
  if (artifacts.didDocument !== null && artifacts.didDocument !== undefined) {
    const docArt = artifacts.didDocument;
    const computedDocHash =
      docArt.didDocument && typeof docArt.didDocument === "object"
        ? sha256Jcs(docArt.didDocument)
        : null;
    if (!computedDocHash || computedDocHash !== docArt.jcsSha256) {
      checks.didDocumentArtifactValid = false;
      issues.push({
        code: "DID_DOCUMENT_HASH_MISMATCH",
        field: "artifacts.didDocument.jcsSha256",
        message: "Embedded DID Document JCS SHA-256 does not match didDocument object.",
        expected: docArt.jcsSha256,
        actual: computedDocHash ?? "null",
      });
    }
    const receiptDid = receipt.planes?.organizationLei?.subjectDid;
    if (
      (typeof docArt.didDocument?.id === "string" &&
        docArt.didDocument.id !== docArt.subjectDid) ||
      (receiptDid && docArt.subjectDid !== receiptDid)
    ) {
      checks.didDocumentArtifactValid = false;
      issues.push({
        code: "DID_DOCUMENT_SUBJECT_MISMATCH",
        field: "artifacts.didDocument.subjectDid",
        message: "Embedded DID Document subjectDid disagrees with didDocument.id or receipt Plane O.",
        expected: receiptDid,
        actual: docArt.subjectDid,
      });
    }
  }

  // 4. Pinned Tool Definition integrity & cross-check with Plane G
  if (artifacts.toolDefinition !== null && artifacts.toolDefinition !== undefined) {
    const toolArt = artifacts.toolDefinition;
    const computedToolSha =
      toolArt.definition && typeof toolArt.definition === "object"
        ? sha256Jcs(toolArt.definition)
        : null;
    if (!computedToolSha || computedToolSha !== toolArt.jcsSha256) {
      checks.toolDefinitionArtifactValid = false;
      issues.push({
        code: "TOOL_DEFINITION_HASH_MISMATCH",
        field: "artifacts.toolDefinition.jcsSha256",
        message: "Embedded toolDefinition JCS SHA-256 does not match canonical tool schema.",
        expected: toolArt.jcsSha256,
        actual: computedToolSha ?? "null",
      });
    }
    const guardPlane = receipt.planes?.executionGuard;
    if (guardPlane && guardPlane.status !== "SKIP") {
      if (
        (guardPlane.observedDefinitionSha256 &&
          computedToolSha !== guardPlane.observedDefinitionSha256) ||
        (guardPlane.status === "PASS" &&
          guardPlane.pinnedDefinitionSha256 &&
          computedToolSha !== guardPlane.pinnedDefinitionSha256)
      ) {
        checks.toolDefinitionArtifactValid = false;
        issues.push({
          code: "TOOL_PIN_RECEIPT_MISMATCH",
          field: "artifacts.toolDefinition.jcsSha256",
          message: "Embedded toolDefinition hash does not match Plane G pinned/observed SHA-256.",
          expected: guardPlane.pinnedDefinitionSha256 ?? guardPlane.observedDefinitionSha256 ?? undefined,
          actual: computedToolSha ?? undefined,
        });
      }
    }
  }

  // 5. Bidirectional Binding consistency
  if (artifacts.bidirectionalBinding !== null && artifacts.bidirectionalBinding !== undefined) {
    const binding = artifacts.bidirectionalBinding;
    const receiptDid = receipt.planes?.organizationLei?.subjectDid;
    if (receiptDid && binding.subjectDid !== receiptDid) {
      checks.bidirectionalBindingConsistent = false;
      issues.push({
        code: "BIDIRECTIONAL_BINDING_SUBJECT_MISMATCH",
        field: "artifacts.bidirectionalBinding.subjectDid",
        message: "Bidirectional binding subjectDid disagrees with receipt Plane O subjectDid.",
        expected: receiptDid,
        actual: binding.subjectDid,
      });
    }
    if (binding.status !== "PASS" && receipt.verdict === "PASS") {
      checks.bidirectionalBindingConsistent = false;
      issues.push({
        code: "BIDIRECTIONAL_BINDING_FAIL_UNREFLECTED",
        field: "artifacts.bidirectionalBinding.status",
        message: `Receipt claims PASS while embedded bidirectionalBinding status is '${binding.status}'.`,
      });
    }
  }

  // 6. Kill-Switch consistency
  if (artifacts.killSwitchState?.tripped === true && receipt.verdict === "PASS" && receipt.execution?.completed === true) {
    checks.killSwitchConsistent = false;
    issues.push({
      code: "KILL_SWITCH_TRIPPED_DURING_PASS",
      field: "artifacts.killSwitchState.tripped",
      message: "Proof pack shows completed PASS execution while counterparty kill-switch was tripped.",
    });
  }

  // 7. Spend Policy & Settlement consistency
  if (artifacts.settlement !== null && artifacts.settlement !== undefined) {
    const pg = receipt.paymentGate;
    if (pg && (pg.settled !== artifacts.settlement.settled || pg.transactionHash !== artifacts.settlement.transactionHash)) {
      checks.spendAndSettlementConsistent = false;
      issues.push({
        code: "SETTLEMENT_RECEIPT_MISMATCH",
        field: "artifacts.settlement",
        message: "Settlement artifact disagrees with receipt.paymentGate settled/transactionHash.",
      });
    }
    if (artifacts.settlement.settled && artifacts.spendDecision && !artifacts.spendDecision.allowed) {
      checks.spendAndSettlementConsistent = false;
      issues.push({
        code: "SPEND_POLICY_DENIED_DURING_SETTLEMENT",
        field: "artifacts.spendDecision.allowed",
        message: "Settlement occurred despite SpendPolicyGuard decision allowed=false.",
      });
    }
  }

  const valid = issues.length === 0;
  return {
    status: valid ? "PASS" : "FAIL",
    valid,
    packVersion,
    bundleSha256,
    computedBundleSha256,
    receiptSha256,
    receiptVerdict,
    checks,
    issues,
  };
}
