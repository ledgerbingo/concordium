import type { DidisClient, EnrichedResolution } from "@didis/client";
import {
  evaluateBidirectionalBinding,
  type BidirectionalBindingResult,
} from "./bidirectional-binding.js";
import {
  evaluateConcordiumPlaneWithArtifacts,
  type ConcordiumPlaneFetchedArtifacts,
  type ConcordiumPlaneOptions,
} from "./concordium-plane.js";
import {
  prepareExecutionGuardPlane,
  type ExecutionGuardPlaneOptions,
  type PreparedExecutionTicket,
  type ToolDefinitionProvider,
} from "./execution-guard-plane.js";
import type {
  CounterpartyKillSwitch,
  KillSwitchSubjectState,
  SignedKillSwitchWebhook,
} from "./kill-switch.js";
import { evaluateOrganizationLeiPlane } from "./organization-lei-plane.js";
import { buildAuditReceipt, combinePlaneVerdicts } from "./receipt.js";
import type {
  AgentInvokeRequest,
  AuditReceipt,
  BidirectionalBindingTrustInput,
  CategoricalVerdict,
  ConcordiumPlaneResult,
  EvaluationMode,
  ExecutionGuardPlaneResult,
  OrganizationLeiPlaneResult,
  TrustEvaluateRequest,
} from "./types.js";

export type TrustDidisClient = Pick<DidisClient, "evaluatePolicy" | "verifyTool"> &
  Partial<Pick<DidisClient, "resolve">>;

export interface TrustGateRuntimeConfig {
  didisClient: TrustDidisClient;
  agentDid: string;
  operatorRootDid: string;
  operatorTrustedIssuerCertificates: readonly string[];
  allowPreviewTrustOverride?: boolean;
  toolPins: Record<string, string>;
  toolDefinitions: Record<string, ToolDefinitionProvider>;
  concordiumOptions?: ConcordiumPlaneOptions;
  /** Optional counterparty kill-switch controller enforced pre-payment on gateway evaluations/invocations. */
  killSwitch?: CounterpartyKillSwitch;
  /** When true (default when `killSwitch` is supplied), `/v1/agent/invoke` plane failures automatically trip the kill-switch. */
  autoTripKillSwitchOnPlaneFailure?: boolean;
  /** When true (default `false`), read-only `/v1/trust/evaluate` also auto-trips `killSwitch` on plane failure. */
  autoTripKillSwitchOnEvaluate?: boolean;
  /** When true, bidirectional `did:web` <-> `CIS-8004` / `payTo` binding is enforced even if omitted on request. */
  requireBidirectionalBinding?: boolean;
  /** Default x402 `payTo` recipient account verified during bidirectional binding when not overridden in request. */
  expectedPayToAccount?: string;
  nowMs?: () => number;
}

export interface TrustEvaluatedArtifacts {
  concordium: ConcordiumPlaneFetchedArtifacts;
  didDocument: Record<string, unknown> | null;
}

export interface TrustEvaluationOutcome {
  evaluationMode: EvaluationMode;
  verdict: CategoricalVerdict;
  planes: {
    concordium: ConcordiumPlaneResult;
    organizationLei: OrganizationLeiPlaneResult;
    executionGuard: ExecutionGuardPlaneResult;
    bidirectionalBinding?: BidirectionalBindingResult;
  };
  killSwitch?: KillSwitchSubjectState | null;
  emittedKillSwitchWebhook?: SignedKillSwitchWebhook | null;
  artifacts: TrustEvaluatedArtifacts;
  receipt: AuditReceipt;
}

export interface PreparedInvokeTrustOutcome {
  verdict: CategoricalVerdict;
  planes: {
    concordium: ConcordiumPlaneResult;
    organizationLei: OrganizationLeiPlaneResult;
    executionGuard: ExecutionGuardPlaneResult;
    bidirectionalBinding?: BidirectionalBindingResult;
  };
  killSwitch?: KillSwitchSubjectState | null;
  emittedKillSwitchWebhook?: SignedKillSwitchWebhook | null;
  artifacts: TrustEvaluatedArtifacts;
  guardTicket: PreparedExecutionTicket | null;
  denialCode?: string;
  denialDetail?: string;
}

function skipGuardPlane(operatorRootDid: string, reason: string): ExecutionGuardPlaneResult {
  return {
    status: "SKIP",
    operatorRootDid,
    tool: null,
    capability: null,
    pinnedDefinitionSha256: null,
    observedDefinitionSha256: null,
    approvalDeadline: null,
    delegationDecision: "NOT_EVALUATED",
    detail: reason,
  };
}

function shouldRunBidirectionalBinding(
  input: BidirectionalBindingTrustInput | undefined,
  config: TrustGateRuntimeConfig,
): boolean {
  if (input?.enabled === false) {
    return config.requireBidirectionalBinding === true;
  }
  if (config.requireBidirectionalBinding === true) {
    return true;
  }
  if (!input) {
    return false;
  }
  return (
    input.enabled === true ||
    input.didDocument !== undefined ||
    input.agentCard !== undefined ||
    input.expectedPayToAccount !== undefined
  );
}

async function maybeEvaluateBidirectionalBinding(params: {
  bindingInput: BidirectionalBindingTrustInput | undefined;
  subjectDid: string;
  network: "mainnet" | "testnet";
  tokenAddress: string;
  onChainOwnerAccount: string | null;
  fetchedAgentCardJson: Record<string, unknown> | null;
  evaluatedAt: string;
  config: TrustGateRuntimeConfig;
}): Promise<{
  result?: BidirectionalBindingResult;
  resolvedDidDocument: Record<string, unknown> | null;
}> {
  if (!shouldRunBidirectionalBinding(params.bindingInput, params.config)) {
    return {
      resolvedDidDocument: params.bindingInput?.didDocument ?? null,
    };
  }

  let didDocument: Record<string, unknown> | null = params.bindingInput?.didDocument ?? null;
  let enrichedResolution: EnrichedResolution | null = null;

  if (!didDocument && typeof params.config.didisClient.resolve === "function") {
    try {
      enrichedResolution = await params.config.didisClient.resolve(params.subjectDid);
      didDocument = enrichedResolution.didDocument;
    } catch (err) {
      const failedResult = await evaluateBidirectionalBinding({
        subjectDid: params.subjectDid,
        network: params.network,
        expectedTokenAddress: params.tokenAddress,
        onChainOwnerAccount: params.onChainOwnerAccount,
        expectedPayToAccount:
          params.bindingInput?.expectedPayToAccount ??
          params.config.expectedPayToAccount ??
          null,
        didisClient: {
          resolve: async () => {
            throw err;
          },
        },
        agentCard: params.bindingInput?.agentCard ?? params.fetchedAgentCardJson,
        evaluatedAt: params.evaluatedAt,
      });
      return {
        result: failedResult,
        resolvedDidDocument: null,
      };
    }
  }

  const result = await evaluateBidirectionalBinding({
    subjectDid: params.subjectDid,
    network: params.network,
    expectedTokenAddress: params.tokenAddress,
    onChainOwnerAccount: params.onChainOwnerAccount,
    expectedPayToAccount:
      params.bindingInput?.expectedPayToAccount ??
      params.config.expectedPayToAccount ??
      null,
    didDocument,
    enrichedResolution,
    agentCard: params.bindingInput?.agentCard ?? params.fetchedAgentCardJson,
    evaluatedAt: params.evaluatedAt,
  });

  return {
    result,
    resolvedDidDocument: didDocument,
  };
}

/**
 * Stage A: Unpaid read-only trust & policy evaluation (`POST /v1/trust/evaluate`).
 *
 * Supports both `LIVE_CURRENT_TIME` and labeled `HISTORICAL_REPLAY` (with mandatory
 * `replayDisclaimer`). Never invokes domain handlers and never triggers `x402` payment.
 */
export async function evaluateTrustRequest(
  request: TrustEvaluateRequest,
  config: TrustGateRuntimeConfig,
): Promise<TrustEvaluationOutcome> {
  const evaluationMode: EvaluationMode = request.evaluationMode ?? "LIVE_CURRENT_TIME";
  const now = config.nowMs ?? (() => Date.now());
  const evaluatedAt = new Date(now()).toISOString();

  const preKillCheck = config.killSwitch?.assertAllowed({
    subjectDid: request.identity.subjectDid,
    tokenAddress: request.concordium.tokenAddress,
  });

  const [concordiumDetail, organizationLeiPlane] = await Promise.all([
    evaluateConcordiumPlaneWithArtifacts(request.concordium, config.concordiumOptions),
    evaluateOrganizationLeiPlane(request.identity, {
      client: config.didisClient,
      operatorTrustedIssuerCertificates: config.operatorTrustedIssuerCertificates,
      allowPreviewTrustOverride: config.allowPreviewTrustOverride === true,
    }),
  ]);
  const concordiumPlane = concordiumDetail.plane;

  const bindingOutcome = await maybeEvaluateBidirectionalBinding({
    bindingInput: request.bidirectionalBinding,
    subjectDid: request.identity.subjectDid,
    network: request.concordium.network,
    tokenAddress: request.concordium.tokenAddress,
    onChainOwnerAccount: concordiumPlane.ownerAccount,
    fetchedAgentCardJson: concordiumDetail.artifacts.agentCardJson,
    evaluatedAt,
    config,
  });

  let killSwitchState: KillSwitchSubjectState | null | undefined;
  let emittedKillSwitchWebhook: SignedKillSwitchWebhook | null = null;

  if (config.killSwitch) {
    if (preKillCheck && !preKillCheck.allowed) {
      killSwitchState = preKillCheck.blockedBy;
    } else if (
      evaluationMode === "LIVE_CURRENT_TIME" &&
      config.autoTripKillSwitchOnEvaluate === true
    ) {
      const inspected = config.killSwitch.inspectAndAutoTrip(
        {
          subjectDid: request.identity.subjectDid,
          tokenAddress: request.concordium.tokenAddress,
          expectedLei: request.identity.expectedOrganizationLei,
        },
        {
          concordium: concordiumPlane,
          organizationLei: organizationLeiPlane,
          ...(bindingOutcome.result ? { bidirectionalBinding: bindingOutcome.result } : {}),
        },
      );
      killSwitchState = inspected.state;
      emittedKillSwitchWebhook = inspected.signedWebhook;
    } else {
      killSwitchState = null;
    }
  }

  const upstreamFailed =
    concordiumPlane.status !== "PASS" ||
    organizationLeiPlane.status !== "PASS" ||
    (bindingOutcome.result !== undefined && bindingOutcome.result.status !== "PASS") ||
    killSwitchState?.tripped === true;

  let executionGuardPlane: ExecutionGuardPlaneResult;
  if (!request.toolCall) {
    executionGuardPlane = skipGuardPlane(
      config.operatorRootDid,
      "No toolCall supplied; execution guard plane skipped for read-only evaluation.",
    );
  } else if (upstreamFailed) {
    executionGuardPlane = skipGuardPlane(
      config.operatorRootDid,
      killSwitchState?.tripped
        ? `Skipped pre-execution guard check because counterparty kill-switch is tripped (${killSwitchState.reasonCode ?? "MANUAL_EMERGENCY_TRIP"}).`
        : "Skipped pre-execution guard check because upstream Concordium, Organization LEI, or Bidirectional Binding plane did not PASS.",
    );
  } else {
    const guardOpts: ExecutionGuardPlaneOptions = {
      client: config.didisClient,
      agentDid: config.agentDid,
      operatorRootDid: config.operatorRootDid,
      pins: config.toolPins,
      definitions: config.toolDefinitions,
      nowMs: config.nowMs,
    };
    const ticket = await prepareExecutionGuardPlane(
      request.toolCall,
      evaluationMode,
      guardOpts,
    );
    executionGuardPlane = ticket.planeResult;
  }

  const planes = {
    concordium: concordiumPlane,
    organizationLei: organizationLeiPlane,
    executionGuard: executionGuardPlane,
    ...(bindingOutcome.result !== undefined
      ? { bidirectionalBinding: bindingOutcome.result }
      : {}),
  };

  const receipt = buildAuditReceipt({
    evaluationMode,
    evaluatedAt,
    capturedAt: request.capturedAt ?? null,
    planes,
    ...(killSwitchState !== undefined ? { killSwitch: killSwitchState } : {}),
    paymentGate: null,
    execution: {
      attempted: false,
      completed: false,
      handlerExecutions: 0,
    },
  });

  return {
    evaluationMode,
    verdict: receipt.verdict,
    planes,
    ...(killSwitchState !== undefined ? { killSwitch: killSwitchState } : {}),
    emittedKillSwitchWebhook,
    artifacts: {
      concordium: concordiumDetail.artifacts,
      didDocument: bindingOutcome.resolvedDidDocument,
    },
    receipt,
  };
}

/**
 * Stage B (Step 1): Pre-payment trust & guard enforcement for `POST /v1/agent/invoke`.
 *
 * Strictly enforces:
 *  1. Counterparty Kill-Switch pre-flight check (if configured and already tripped, immediately
 *     blocks pre-payment with `KILL_SWITCH_TRIPPED` before issuing any HTTP `402` challenge).
 *  2. `LIVE_CURRENT_TIME` only (`HISTORICAL_REPLAY` is immediately rejected as `FAIL`).
 *  3. Operator-pinned `trustedIssuerCertificates` (caller overrides are impossible).
 *  4. Plane C (`CIS-8004` + raw Agent Card SHA-256), Plane L (`x5c` LEI + GLEIF), and optional
 *     Bidirectional Binding (`did:web` <-> `CIS-8004` / `payTo`); if any is non-`PASS`, Plane G
 *     is marked `SKIP`, optional kill-switch auto-trips, and execution is denied pre-payment.
 *  5. Plane G (`createDidisGuard` RFC 8785 JCS pin + delegation + finite `approvalDeadline`).
 */
export async function evaluatePrePaymentInvokeGate(
  request: AgentInvokeRequest,
  config: TrustGateRuntimeConfig,
): Promise<PreparedInvokeTrustOutcome> {
  const requestedMode: EvaluationMode = request.evaluationMode ?? "LIVE_CURRENT_TIME";
  const now = config.nowMs ?? (() => Date.now());
  const evaluatedAt = new Date(now()).toISOString();

  const preKillCheck = config.killSwitch?.assertAllowed({
    subjectDid: request.identity.subjectDid,
    tokenAddress: request.concordium.tokenAddress,
  });

  const [concordiumDetail, organizationLeiPlane] = await Promise.all([
    evaluateConcordiumPlaneWithArtifacts(request.concordium, config.concordiumOptions),
    evaluateOrganizationLeiPlane(
      {
        subjectDid: request.identity.subjectDid,
        expectedOrganizationLei: request.identity.expectedOrganizationLei,
        credential: request.identity.credential,
      },
      {
        client: config.didisClient,
        operatorTrustedIssuerCertificates: config.operatorTrustedIssuerCertificates,
        allowPreviewTrustOverride: false,
      },
    ),
  ]);
  const concordiumPlane = concordiumDetail.plane;

  // On protected `/v1/agent/invoke`, never trust caller-supplied `didDocument` or `agentCard`
  // overrides, and enforce operator/gateway `expectedPayToAccount` when configured.
  const sanitizedInvokeBindingInput: BidirectionalBindingTrustInput | undefined =
    request.bidirectionalBinding
      ? {
          ...(request.bidirectionalBinding.enabled !== undefined
            ? { enabled: request.bidirectionalBinding.enabled }
            : {}),
          ...(config.expectedPayToAccount
            ? { expectedPayToAccount: config.expectedPayToAccount }
            : request.bidirectionalBinding.expectedPayToAccount !== undefined
              ? { expectedPayToAccount: request.bidirectionalBinding.expectedPayToAccount }
              : {}),
        }
      : undefined;

  const callerRequestedMismatchedPayTo =
    Boolean(config.expectedPayToAccount) &&
    typeof request.bidirectionalBinding?.expectedPayToAccount === "string" &&
    request.bidirectionalBinding.expectedPayToAccount.trim().length > 0 &&
    request.bidirectionalBinding.expectedPayToAccount.trim() !==
      config.expectedPayToAccount!.trim();

  const bindingOutcome = await maybeEvaluateBidirectionalBinding({
    bindingInput: sanitizedInvokeBindingInput,
    subjectDid: request.identity.subjectDid,
    network: request.concordium.network,
    tokenAddress: request.concordium.tokenAddress,
    onChainOwnerAccount: concordiumPlane.ownerAccount,
    fetchedAgentCardJson: concordiumDetail.artifacts.agentCardJson,
    evaluatedAt,
    config,
  });

  if (callerRequestedMismatchedPayTo && bindingOutcome.result) {
    bindingOutcome.result = {
      ...bindingOutcome.result,
      status: "FAIL",
      errorCode: "PAYTO_ACCOUNT_UNBOUND",
      checks: {
        ...bindingOutcome.result.checks,
        payToAccountBound: false,
      },
      detail: `Requested expectedPayToAccount '${request.bidirectionalBinding!.expectedPayToAccount}' disagrees with gateway x402 payTo '${config.expectedPayToAccount}'.`,
    };
  }

  const artifacts: TrustEvaluatedArtifacts = {
    concordium: concordiumDetail.artifacts,
    didDocument: bindingOutcome.resolvedDidDocument,
  };

  // Pre-existing kill-switch trip blocks immediately regardless of current plane outcomes.
  if (preKillCheck && !preKillCheck.allowed) {
    const blockedState = preKillCheck.blockedBy;
    const executionGuardPlane = skipGuardPlane(
      config.operatorRootDid,
      `Pre-execution guard skipped because counterparty kill-switch is tripped for '${blockedState.targetKey}'.`,
    );
    const planes = {
      concordium: concordiumPlane,
      organizationLei: organizationLeiPlane,
      executionGuard: executionGuardPlane,
      ...(bindingOutcome.result !== undefined
        ? { bidirectionalBinding: bindingOutcome.result }
        : {}),
    };
    return {
      verdict: "FAIL",
      planes,
      killSwitch: blockedState,
      emittedKillSwitchWebhook: null,
      artifacts,
      guardTicket: null,
      denialCode: "KILL_SWITCH_TRIPPED",
      denialDetail: `Counterparty kill-switch is active for '${blockedState.targetKey}' (${blockedState.reasonCode ?? "MANUAL_EMERGENCY_TRIP"}): ${blockedState.detail}`,
    };
  }

  // If caller attempted HISTORICAL_REPLAY on protected invoke, fail Plane G explicitly even if C & L passed.
  if (requestedMode !== "LIVE_CURRENT_TIME") {
    const ticket = await prepareExecutionGuardPlane(request.toolCall, requestedMode, {
      client: config.didisClient,
      agentDid: config.agentDid,
      operatorRootDid: config.operatorRootDid,
      pins: config.toolPins,
      definitions: config.toolDefinitions,
      nowMs: config.nowMs,
    });
    const planes = {
      concordium: concordiumPlane,
      organizationLei: organizationLeiPlane,
      executionGuard: ticket.planeResult,
      ...(bindingOutcome.result !== undefined
        ? { bidirectionalBinding: bindingOutcome.result }
        : {}),
    };
    return {
      verdict: combinePlaneVerdicts({
        concordium: planes.concordium.status,
        organizationLei: planes.organizationLei.status,
        executionGuard: planes.executionGuard.status,
        ...(bindingOutcome.result !== undefined
          ? { bidirectionalBinding: bindingOutcome.result.status }
          : {}),
      }),
      planes,
      ...(config.killSwitch ? { killSwitch: null } : {}),
      emittedKillSwitchWebhook: null,
      artifacts,
      guardTicket: null,
      denialCode: ticket.planeResult.errorCode ?? "REPLAY_NOT_ALLOWED_FOR_EXECUTION",
      denialDetail: ticket.planeResult.detail,
    };
  }

  let killSwitchState: KillSwitchSubjectState | null | undefined = config.killSwitch
    ? null
    : undefined;
  let emittedKillSwitchWebhook: SignedKillSwitchWebhook | null = null;

  if (config.killSwitch && config.autoTripKillSwitchOnPlaneFailure !== false) {
    const inspected = config.killSwitch.inspectAndAutoTrip(
      {
        subjectDid: request.identity.subjectDid,
        tokenAddress: request.concordium.tokenAddress,
        expectedLei: request.identity.expectedOrganizationLei,
      },
      {
        concordium: concordiumPlane,
        organizationLei: organizationLeiPlane,
        ...(bindingOutcome.result ? { bidirectionalBinding: bindingOutcome.result } : {}),
      },
    );
    killSwitchState = inspected.state;
    emittedKillSwitchWebhook = inspected.signedWebhook;
  }

  if (
    concordiumPlane.status !== "PASS" ||
    organizationLeiPlane.status !== "PASS" ||
    (bindingOutcome.result !== undefined && bindingOutcome.result.status !== "PASS")
  ) {
    const executionGuardPlane = skipGuardPlane(
      config.operatorRootDid,
      "Pre-execution guard skipped because upstream Concordium, Organization LEI, or Bidirectional Binding plane did not PASS.",
    );
    const planes = {
      concordium: concordiumPlane,
      organizationLei: organizationLeiPlane,
      executionGuard: executionGuardPlane,
      ...(bindingOutcome.result !== undefined
        ? { bidirectionalBinding: bindingOutcome.result }
        : {}),
    };
    const verdict = combinePlaneVerdicts({
      concordium: planes.concordium.status,
      organizationLei: planes.organizationLei.status,
      executionGuard: planes.executionGuard.status,
      ...(bindingOutcome.result !== undefined
        ? { bidirectionalBinding: bindingOutcome.result.status }
        : {}),
      ...(killSwitchState?.tripped === true ? { killSwitchTripped: true } : {}),
    });

    const firstConcordiumError = concordiumPlane.issues.find((i) => i.severity === "error");
    let denialCode: string;
    let denialDetail: string;

    if (concordiumPlane.status !== "PASS") {
      denialCode = firstConcordiumError?.code ?? "CONCORDIUM_BADGE_GATE_FAILED";
      denialDetail =
        firstConcordiumError?.message ??
        "Concordium CIS-8004 / Agent Card integrity gate failed.";
    } else if (organizationLeiPlane.status !== "PASS") {
      denialCode = "POLICY_NOT_SATISFIED";
      denialDetail = `Organization LEI verdict is ${organizationLeiPlane.status}: ${organizationLeiPlane.detail}`;
    } else {
      denialCode =
        bindingOutcome.result?.errorCode ?? "BIDIRECTIONAL_BINDING_FAILED";
      denialDetail =
        bindingOutcome.result?.detail ??
        "DID <-> Concordium bidirectional binding verification failed.";
    }

    return {
      verdict,
      planes,
      ...(killSwitchState !== undefined ? { killSwitch: killSwitchState } : {}),
      emittedKillSwitchWebhook,
      artifacts,
      guardTicket: null,
      denialCode,
      denialDetail,
    };
  }

  const guardTicket = await prepareExecutionGuardPlane(request.toolCall, "LIVE_CURRENT_TIME", {
    client: config.didisClient,
    agentDid: config.agentDid,
    operatorRootDid: config.operatorRootDid,
    pins: config.toolPins,
    definitions: config.toolDefinitions,
    nowMs: config.nowMs,
  });

  const planes = {
    concordium: concordiumPlane,
    organizationLei: organizationLeiPlane,
    executionGuard: guardTicket.planeResult,
    ...(bindingOutcome.result !== undefined
      ? { bidirectionalBinding: bindingOutcome.result }
      : {}),
  };
  const verdict = combinePlaneVerdicts({
    concordium: planes.concordium.status,
    organizationLei: planes.organizationLei.status,
    executionGuard: planes.executionGuard.status,
    ...(bindingOutcome.result !== undefined
      ? { bidirectionalBinding: bindingOutcome.result.status }
      : {}),
    ...(killSwitchState?.tripped === true ? { killSwitchTripped: true } : {}),
  });

  if (verdict !== "PASS") {
    return {
      verdict,
      planes,
      ...(killSwitchState !== undefined ? { killSwitch: killSwitchState } : {}),
      emittedKillSwitchWebhook,
      artifacts,
      guardTicket: null,
      denialCode: guardTicket.planeResult.errorCode ?? "EXECUTION_GUARD_DENIED",
      denialDetail: guardTicket.planeResult.detail,
    };
  }

  return {
    verdict: "PASS",
    planes,
    ...(killSwitchState !== undefined ? { killSwitch: killSwitchState } : {}),
    emittedKillSwitchWebhook,
    artifacts,
    guardTicket,
  };
}
