import type { BidirectionalBindingResult } from "./bidirectional-binding.js";
import type { ConcordiumNetworkName } from "./constants.js";
import type { KillSwitchSubjectState } from "./kill-switch.js";
import type { SpendDecision } from "./spend-policy-guard.js";

export type CategoricalVerdict = "PASS" | "FAIL" | "INDETERMINATE";
export type PlaneVerdict = CategoricalVerdict | "SKIP";
export type EvaluationMode = "LIVE_CURRENT_TIME" | "HISTORICAL_REPLAY";

export interface ConcordiumIssue {
  severity: "error" | "warning";
  field: string;
  code: string;
  message: string;
  expected?: string;
  actual?: string;
}

export interface ConcordiumPlaneChecks {
  onChainAgentFound: boolean;
  statusActive: boolean;
  cardFetched: boolean;
  hashMatchesOnChain: boolean;
  badgeExtensionValid: boolean;
  ownerMatches: boolean;
  caipConsistent: boolean;
}

export interface ConcordiumPlaneResult {
  status: CategoricalVerdict;
  networkCaip2: string;
  cis8004Contract: string;
  tokenAddress: string;
  tokenId: number | null;
  onChainStatus: string | null;
  ownerAccount: string | null;
  agentUri: string | null;
  onChainMetadataHashHex: string | null;
  servedCardSha256Hex: string | null;
  badgeExtensionConformant: boolean;
  legacyEmbeddingWarning: boolean;
  checks: ConcordiumPlaneChecks;
  issues: ConcordiumIssue[];
}

export interface OrganizationLeiPlaneResult {
  status: CategoricalVerdict;
  subjectDid: string;
  expectedLei: string;
  policyStatus: string;
  issuerAnchor: string;
  issuerTrustResult: string;
  carrier: string | null;
  organizationStatus: string | null;
  gleifSnapshotStatus: string | null;
  entityStatus: string | null;
  registrationStatus: string | null;
  sourceAsOf: string | null;
  leafCertSha256: string | null;
  detail: string;
}

export interface ExecutionGuardPlaneResult {
  status: PlaneVerdict;
  operatorRootDid: string;
  tool: string | null;
  capability: string | null;
  pinnedDefinitionSha256: string | null;
  observedDefinitionSha256: string | null;
  approvalDeadline: string | null;
  delegationDecision: "ALLOW" | "DENY" | "NOT_EVALUATED";
  errorCode?: string;
  detail: string;
}

export interface PaymentGateSummary {
  payToVerifyEnforced: false;
  x402Challenged: boolean;
  paymentFlow: "authorization";
  scheme: "exact";
  network: string;
  asset: string;
  amount: string;
  feePayer: string;
  settled: boolean;
  payer: string | null;
  transactionHash: string | null;
  errorReason?: string;
}

export interface ExecutionSummary {
  attempted: boolean;
  completed: boolean;
  handlerExecutions: number;
}

export interface AuditReceiptBody {
  receiptVersion: "concordium-didis-receipt/v1";
  evaluationMode: EvaluationMode;
  evaluatedAt: string;
  capturedAt: string | null;
  replayDisclaimer: string | null;
  verdict: CategoricalVerdict;
  planes: {
    concordium: ConcordiumPlaneResult;
    organizationLei: OrganizationLeiPlaneResult;
    executionGuard: ExecutionGuardPlaneResult;
    bidirectionalBinding?: BidirectionalBindingResult;
  };
  killSwitch?: KillSwitchSubjectState | null;
  spendDecision?: SpendDecision | null;
  paymentGate: PaymentGateSummary | null;
  execution: ExecutionSummary;
  limitations: string[];
  jcsProfile: "rfc8785-binary64-v1";
}

export interface AuditReceipt extends AuditReceiptBody {
  receiptSha256: string;
}

export interface ConcordiumTrustInput {
  network: ConcordiumNetworkName;
  tokenAddress: string;
  expectedOwnerAccount?: string;
  didCcd?: string;
}

export interface IdentityTrustInput {
  subjectDid: string;
  expectedOrganizationLei: string;
  credential: unknown;
  /**
   * Allowed ONLY on unpaid `/v1/trust/evaluate` when explicitly enabled for sandbox inspection
   * (e.g., testing unanchored certificates by passing `[]`). Ignored on `/v1/agent/invoke`.
   */
  overrideTrustedIssuerCertificatesForPreview?: string[];
}

export interface ToolCallInput {
  tool: string;
  capability?: string;
  approvalDeadline: string;
  arguments?: Record<string, unknown>;
}

export interface BidirectionalBindingTrustInput {
  enabled?: boolean;
  expectedPayToAccount?: string;
  didDocument?: Record<string, unknown>;
  agentCard?: Record<string, unknown>;
}

export interface TrustEvaluateRequest {
  evaluationMode?: EvaluationMode;
  capturedAt?: string | null;
  concordium: ConcordiumTrustInput;
  identity: IdentityTrustInput;
  toolCall?: ToolCallInput;
  bidirectionalBinding?: BidirectionalBindingTrustInput;
}

export interface AgentInvokeRequest {
  evaluationMode?: EvaluationMode;
  capturedAt?: string | null;
  concordium: ConcordiumTrustInput;
  identity: Omit<IdentityTrustInput, "overrideTrustedIssuerCertificatesForPreview">;
  toolCall: ToolCallInput;
  bidirectionalBinding?: BidirectionalBindingTrustInput;
}

export interface ProblemDetailsResponse {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  handlerExecutions: number;
  x402Challenged: boolean;
  receipt?: AuditReceipt;
}

export interface ScenarioVectorDescriptor {
  id: string;
  name: string;
  category:
    | "baseline"
    | "lei-anti-spoofing"
    | "concordium-card-integrity"
    | "execution-guard"
    | "x402-settlement";
  description: string;
  expectedPlanes: {
    concordium: PlaneVerdict;
    organizationLei: PlaneVerdict;
    executionGuard: PlaneVerdict;
  };
  expectedVerdict: CategoricalVerdict;
  expectedInvokeHttpStatus: 200 | 402 | 403;
  expectedHandlerExecutions: 0 | 1;
  expectedX402Challenged: boolean;
  expectedSettled: boolean;
}
