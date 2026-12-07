import { createHash } from "node:crypto";
import { canonicalJson } from "@didis/client";
import type { BidirectionalBindingResult } from "./bidirectional-binding.js";
import {
  HISTORICAL_REPLAY_DISCLAIMER,
  JCS_PROFILE_ID,
  RECEIPT_SCHEMA_VERSION,
  STANDARD_LIMITATIONS,
} from "./constants.js";
import type { KillSwitchSubjectState } from "./kill-switch.js";
import type { SpendDecision } from "./spend-policy-guard.js";
import type {
  AuditReceipt,
  AuditReceiptBody,
  CategoricalVerdict,
  ConcordiumPlaneResult,
  EvaluationMode,
  ExecutionGuardPlaneResult,
  ExecutionSummary,
  OrganizationLeiPlaneResult,
  PaymentGateSummary,
  PlaneVerdict,
} from "./types.js";

/**
 * Combines orthogonal plane verdicts fail-closed:
 *  - If counterparty kill-switch is tripped -> `FAIL`
 *  - Every evaluated (non-`SKIP`) plane is `PASS` -> `PASS`
 *  - Any plane is `FAIL` -> `FAIL`
 *  - Otherwise -> `INDETERMINATE`
 */
export function combinePlaneVerdicts(planes: {
  concordium: PlaneVerdict;
  organizationLei: PlaneVerdict;
  executionGuard: PlaneVerdict;
  bidirectionalBinding?: PlaneVerdict;
  killSwitchTripped?: boolean;
}): CategoricalVerdict {
  if (planes.killSwitchTripped === true) {
    return "FAIL";
  }
  const states: PlaneVerdict[] = [
    planes.concordium,
    planes.organizationLei,
    planes.executionGuard,
  ];
  if (planes.bidirectionalBinding !== undefined) {
    states.push(planes.bidirectionalBinding);
  }
  const active = states.filter((s): s is CategoricalVerdict => s !== "SKIP");
  if (active.length === 0) {
    return "INDETERMINATE";
  }
  if (active.every((s) => s === "PASS")) {
    return "PASS";
  }
  if (active.some((s) => s === "FAIL")) {
    return "FAIL";
  }
  return "INDETERMINATE";
}

export function computeReceiptBodySha256(body: AuditReceiptBody): string {
  const canonical = canonicalJson(body);
  return createHash("sha256").update(Buffer.from(canonical, "utf8")).digest("hex");
}

export function verifyAuditReceiptIntegrity(receipt: AuditReceipt): boolean {
  const { receiptSha256, ...body } = receipt;
  if (typeof receiptSha256 !== "string" || !/^[0-9a-f]{64}$/.test(receiptSha256)) {
    return false;
  }
  return computeReceiptBodySha256(body) === receiptSha256;
}

export interface BuildAuditReceiptInput {
  evaluationMode: EvaluationMode;
  evaluatedAt?: string;
  capturedAt?: string | null;
  planes: {
    concordium: ConcordiumPlaneResult;
    organizationLei: OrganizationLeiPlaneResult;
    executionGuard: ExecutionGuardPlaneResult;
    bidirectionalBinding?: BidirectionalBindingResult;
  };
  killSwitch?: KillSwitchSubjectState | null;
  spendDecision?: SpendDecision | null;
  paymentGate?: PaymentGateSummary | null;
  execution?: ExecutionSummary;
  extraLimitations?: readonly string[];
}

export function buildAuditReceipt(input: BuildAuditReceiptInput): AuditReceipt {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const isReplay = input.evaluationMode === "HISTORICAL_REPLAY";
  const verdict = combinePlaneVerdicts({
    concordium: input.planes.concordium.status,
    organizationLei: input.planes.organizationLei.status,
    executionGuard: input.planes.executionGuard.status,
    ...(input.planes.bidirectionalBinding !== undefined
      ? { bidirectionalBinding: input.planes.bidirectionalBinding.status }
      : {}),
    ...(input.killSwitch?.tripped === true ? { killSwitchTripped: true } : {}),
  });

  const limitations = [
    ...STANDARD_LIMITATIONS,
    ...(input.extraLimitations ?? []),
  ];

  const planesBody: AuditReceiptBody["planes"] = {
    concordium: input.planes.concordium,
    organizationLei: input.planes.organizationLei,
    executionGuard: input.planes.executionGuard,
    ...(input.planes.bidirectionalBinding !== undefined
      ? { bidirectionalBinding: input.planes.bidirectionalBinding }
      : {}),
  };

  const body: AuditReceiptBody = {
    receiptVersion: RECEIPT_SCHEMA_VERSION,
    evaluationMode: input.evaluationMode,
    evaluatedAt,
    capturedAt: isReplay ? (input.capturedAt ?? evaluatedAt) : null,
    replayDisclaimer: isReplay ? HISTORICAL_REPLAY_DISCLAIMER : null,
    verdict,
    planes: planesBody,
    ...(input.killSwitch !== undefined ? { killSwitch: input.killSwitch } : {}),
    ...(input.spendDecision !== undefined ? { spendDecision: input.spendDecision } : {}),
    paymentGate: input.paymentGate ?? null,
    execution: input.execution ?? {
      attempted: false,
      completed: false,
      handlerExecutions: 0,
    },
    limitations,
    jcsProfile: JCS_PROFILE_ID,
  };

  const receiptSha256 = computeReceiptBodySha256(body);
  return {
    ...body,
    receiptSha256,
  };
}
