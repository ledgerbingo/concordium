import { createHash, randomUUID } from "node:crypto";
import {
  AccountAddress,
  Cbor,
  CborAccountAddress,
  CcdAmount,
  SequenceNumber,
  TokenAmount,
  TokenId,
  TokenOperationType,
  TransactionExpiry,
} from "@concordium/web-sdk";
import { Transaction } from "@concordium/web-sdk/transactions";
import { canonicalJson } from "@didis/client";
import type {
  ClientConcordiumSigner,
  ExactConcordiumPayloadV2,
  FacilitatorConcordiumSigner,
  SignableV1Transaction,
} from "@x402/concordium";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import type {
  Network,
  PaymentPayload,
  PaymentRequirements,
  SchemeNetworkClient,
} from "@x402/core/types";
import {
  AUDIT_PROOF_PACK_SCHEMA_VERSION,
  OFFLINE_PROOF_PACK_DISCLAIMER,
  buildAuditProofPack,
  verifyAuditProofPackOffline,
  type AuditProofPack,
  type VerifyAuditProofPackResult,
} from "./audit-proof-pack.js";
import {
  BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
  evaluateBidirectionalBinding,
  type BidirectionalBindingResult,
} from "./bidirectional-binding.js";
import { CONCORDIUM_CHAIN_PROFILES } from "./constants.js";
import {
  CounterpartyKillSwitch,
  KILL_SWITCH_REASON_CODES,
  KILL_SWITCH_SCHEMA_VERSION,
  signKillSwitchWebhook,
  verifyKillSwitchWebhook,
  type IngestSignedWebhookResult,
  type KillSwitchReasonCode,
  type KillSwitchSubjectState,
  type SignedKillSwitchWebhook,
  type VerifyKillSwitchWebhookResult,
} from "./kill-switch.js";
import {
  PUBLIC_LEI_CREDENTIALS,
  SANDBOX_ACTIVE_LEI,
  SANDBOX_LAPSED_LEI,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SUBJECT_DID,
} from "./public-lei-fixtures.js";
import { verifyAuditReceiptIntegrity } from "./receipt.js";
import {
  SANDBOX_AGENT_DID,
  SANDBOX_CARD_URL,
  SANDBOX_OPERATOR_ROOT_DID,
  SANDBOX_PAY_TO_ACCOUNT,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_TOKEN_ADDRESS,
  SANDBOX_TOOL_CAPABILITY,
  SANDBOX_TOOL_DEFINITION,
  SANDBOX_TOOL_NAME,
  SANDBOX_TOOL_PIN_SHA256,
  buildBaselineInvokeRequest,
  buildConformantSandboxAgentCard,
  buildConformantSandboxDidDocument,
  createDeterministicConcordiumHarness,
  createDeterministicDidisMock,
} from "./scenarios.js";
import { createConcordiumTrustedGatewayApp } from "./server.js";
import {
  ConcordiumSpendPolicyGuard,
  DEFAULT_ASSET_PROFILES,
  formatAtomicAmount,
  parseHumanAmountToAtomic,
  type AssetSpendLimitConfig,
  type SpendDecision,
  type SpendPolicySnapshot,
} from "./spend-policy-guard.js";
import type {
  AgentInvokeRequest,
  AuditReceipt,
  EvaluationMode,
  TrustEvaluateRequest,
} from "./types.js";
import { SCENARIO_VECTORS } from "./vectors.js";
import {
  ConcordiumTrustedBuyerClient,
  OfflineConcordiumExactClientScheme,
} from "./x402-buyer.js";
import { createConcordiumX402Gate } from "./x402-gateway.js";

export type ApprovalScopePreset = "none" | "read_only" | "fx_quote";
export type InvokeTransportMode =
  | "buyer_auto_x402"
  | "unpaid_probe"
  | "preattached_payment"
  | "expired_sponsored_tx";

export const WORKBENCH_SPEND_ASSETS = ["CCD", "USDR", "EURR"] as const;
export type WorkbenchSpendAsset = (typeof WORKBENCH_SPEND_ASSETS)[number];

export const WORKBENCH_BINDING_PRESETS = [
  "VALID_MUTUAL_BINDING",
  "MISSING_FORWARD_DID_CLAIM",
  "REVERSE_BADGE_OWNER_MISMATCH",
  "UNBOUND_PAYTO_ACCOUNT",
] as const;
export type WorkbenchBindingPreset = (typeof WORKBENCH_BINDING_PRESETS)[number];

export const WORKBENCH_TAMPER_MODES = [
  "none",
  "agent_card_byte",
  "receipt_field",
] as const;
export type WorkbenchTamperSimulation = (typeof WORKBENCH_TAMPER_MODES)[number];

export type WorkbenchPayToAllowlistMode = "allow_sandbox" | "block_sandbox";

/** Deterministic valid Concordium Base58Check address used to simulate unbound/rogue recipients. */
export const SANDBOX_UNBOUND_ACCOUNT = AccountAddress.toBase58(
  AccountAddress.fromBuffer(new Uint8Array(32).fill(9).buffer),
);

/** Deterministic valid Concordium Base58Check address used when restricting buyer payTo allowlist away from sandbox payTo. */
export const SANDBOX_RESTRICTED_ALLOWLIST_ACCOUNT = AccountAddress.toBase58(
  AccountAddress.fromBuffer(new Uint8Array(32).fill(11).buffer),
);

const SANDBOX_TESTNET_CAIP2 = CONCORDIUM_CHAIN_PROFILES.testnet.caip2 as Network;

export interface SandboxApprovalGrant {
  grantId: string;
  operatorRootDid: string;
  agentDid: string;
  scope: Exclude<ApprovalScopePreset, "none">;
  grantedCapabilities: string[];
  approvedAt: string;
  approvalDeadline: string;
}

export interface SandboxKillerStateSummary {
  killSwitch: {
    schema: typeof KILL_SWITCH_SCHEMA_VERSION;
    tripped: boolean;
    activeKillCount: number;
    targetKey: string;
    blockedBy: KillSwitchSubjectState | null;
    states: KillSwitchSubjectState[];
    latestWebhook: {
      eventId: string;
      action: "TRIP" | "CLEAR";
      targetKey: string;
      reasonCode: KillSwitchReasonCode;
      emittedAt: string;
      timestamp: string;
      jcsSha256: string;
      signatureHeader: string;
      verified: boolean;
    } | null;
  };
  spendPolicy: {
    activeAsset: WorkbenchSpendAsset;
    decimals: number;
    requestedAmountHuman: string;
    requestedAmountAtomic: string;
    payTo: string;
    payToAllowlistMode: WorkbenchPayToAllowlistMode;
    snapshot: SpendPolicySnapshot;
    latestDecision: SpendDecision | null;
  };
  bidirectionalBinding: {
    schema: typeof BIDIRECTIONAL_BINDING_SCHEMA_VERSION;
    preset: WorkbenchBindingPreset;
    latestResult: BidirectionalBindingResult | null;
  };
  proofPack: {
    schema: typeof AUDIT_PROOF_PACK_SCHEMA_VERSION;
    hasCachedReceipt: boolean;
    latestReceiptSha256: string | null;
    latestBundleSha256: string | null;
    latestVerificationValid: boolean | null;
    latestTamperSimulation: WorkbenchTamperSimulation | null;
    offlineDisclaimer: string;
  };
}

export interface SandboxSessionSnapshot {
  sessionId: string;
  evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX";
  operatorRootDid: string;
  agentDid: string;
  tokenAddress: string;
  sponsorAccount: string;
  payerAccount: string;
  payToAccount: string;
  toolName: string;
  requiredCapability: string;
  pinnedDefinitionSha256: string;
  approval: SandboxApprovalGrant | null;
  counters: {
    handlerExecutionsTotal: number;
    buyerSignaturesTotal: number;
    facilitatorSettlementsTotal: number;
    blockedInvocationsTotal: number;
    unpaidEvaluationsTotal: number;
  };
  killerState: SandboxKillerStateSummary;
}

export interface WorkbenchActionReport {
  action: "evaluate" | "invoke" | "vector";
  vectorId?: string;
  evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX";
  httpStatus: number;
  verdict: string;
  x402Challenged: boolean;
  settled: boolean;
  handlerExecutionsThisCall: number;
  buyerSignaturesThisCall: number;
  receiptIntegrityValid: boolean;
  problemCode: string | null;
  problemDetail: string | null;
  domainResult: unknown;
  receipt: AuditReceipt | null;
  session: SandboxSessionSnapshot;
  blockedByGuard?: "kill_switch" | "bidirectional_binding" | "spend_policy" | null;
  spendDecision?: SpendDecision | null;
  bidirectionalBinding?: BidirectionalBindingResult | null;
  killSwitchState?: KillSwitchSubjectState | null;
}

export interface WorkbenchKillSwitchReport {
  schema: typeof KILL_SWITCH_SCHEMA_VERSION;
  action: "TRIP" | "CLEAR";
  webhook: SignedKillSwitchWebhook;
  verification: VerifyKillSwitchWebhookResult;
  ingested: IngestSignedWebhookResult;
  state: KillSwitchSubjectState | null;
  session: SandboxSessionSnapshot;
}

export interface WorkbenchSpendPolicyReport {
  asset: WorkbenchSpendAsset;
  decimals: number;
  requestedAmountHuman: string;
  requestedAmountAtomic: string;
  payTo: string;
  payToAllowlistMode: WorkbenchPayToAllowlistMode;
  decision: SpendDecision;
  snapshot: SpendPolicySnapshot;
  session: SandboxSessionSnapshot;
}

export interface WorkbenchBindingReport {
  schema: typeof BIDIRECTIONAL_BINDING_SCHEMA_VERSION;
  preset: WorkbenchBindingPreset;
  result: BidirectionalBindingResult;
  session: SandboxSessionSnapshot;
}

export interface WorkbenchProofPackReport {
  schema: typeof AUDIT_PROOF_PACK_SCHEMA_VERSION;
  tamperSimulation: WorkbenchTamperSimulation;
  bootstrappedEvaluation: boolean;
  offlineDisclaimer: string;
  proofPack: AuditProofPack;
  verification: VerifyAuditProofPackResult;
  session: SandboxSessionSnapshot;
}

interface SessionCachedEvidence {
  receipt: AuditReceipt;
  agentCardRawUtf8: string | null;
  agentCardJson: Record<string, unknown> | null;
  chainRegistryRawResponse: Record<string, unknown> | null;
  didDocument: Record<string, unknown> | null;
  bidirectionalBinding: BidirectionalBindingResult | null;
  killSwitchState: KillSwitchSubjectState | null;
  latestKillSwitchWebhook: SignedKillSwitchWebhook | null;
  spendDecision: SpendDecision | null;
  toolDefinition: {
    tool: string;
    capability: string | null;
    definition: Record<string, unknown>;
  } | null;
  payTo: string;
}

interface SessionSpendConfig {
  activeAsset: WorkbenchSpendAsset;
  requestedAmountAtomicByAsset: Record<WorkbenchSpendAsset, bigint>;
  limitsByAsset: Record<
    WorkbenchSpendAsset,
    { maxPerTxAtomic: bigint; maxDailyAtomic: bigint }
  >;
  payToAllowlistMode: WorkbenchPayToAllowlistMode;
  allowedPayToAccounts: string[];
  checkPayTo: string;
}

interface InternalSandboxSession {
  id: string;
  touchedAtMs: number;
  payerAccount: string;
  approval: SandboxApprovalGrant | null;
  handlerExecutionsTotal: number;
  buyerSignaturesTotal: number;
  facilitatorSettlementsTotal: number;
  blockedInvocationsTotal: number;
  unpaidEvaluationsTotal: number;
  killSwitchSecret: string;
  killSwitch: CounterpartyKillSwitch;
  latestKillSwitchWebhook: SignedKillSwitchWebhook | null;
  latestKillSwitchVerification: VerifyKillSwitchWebhookResult | null;
  spendConfig: SessionSpendConfig;
  spendPolicyGuard: ConcordiumSpendPolicyGuard;
  latestSpendDecision: SpendDecision | null;
  bindingPreset: WorkbenchBindingPreset;
  latestBindingResult: BidirectionalBindingResult | null;
  latestEvidence: SessionCachedEvidence | null;
  latestProofPack: AuditProofPack | null;
  latestProofPackVerification: VerifyAuditProofPackResult | null;
  latestTamperSimulation: WorkbenchTamperSimulation | null;
}

interface EphemeralRigOptions {
  registryStatus?: string;
  registryOwnerAccount?: string;
  cardHttpStatus?: number;
  tamperServedCardBytes?: boolean;
  badgeOwnerOverride?: string;
  grantedCapabilities: readonly string[];
  approvalDeadlineIso?: string;
  toolDefinitionMode?: "clean" | "static_drift" | "toctou_rugpull";
  nowMs?: () => number;
  killSwitch?: CounterpartyKillSwitch;
  spendPolicyGuard?: ConcordiumSpendPolicyGuard;
  requireBidirectionalBinding?: boolean;
  didDocument?: Record<string, unknown>;
  expectedPayToAccount?: string;
  x402Asset?: WorkbenchSpendAsset;
  x402AmountAtomic?: string;
}

function toJsonSafe<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, v) => {
      if (typeof v === "bigint") {
        if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
          return v.toString();
        }
        return Number(v);
      }
      return v;
    }),
  ) as T;
}

function sha256JcsHex(value: unknown): string {
  return createHash("sha256")
    .update(Buffer.from(canonicalJson(value), "utf8"))
    .digest("hex");
}

function resolveAssetDecimals(asset: WorkbenchSpendAsset): number {
  return DEFAULT_ASSET_PROFILES[asset].decimals;
}

function createDefaultSpendConfig(): SessionSpendConfig {
  return {
    activeAsset: "CCD",
    requestedAmountAtomicByAsset: {
      CCD: parseHumanAmountToAtomic("0.1", DEFAULT_ASSET_PROFILES.CCD.decimals),
      USDR: parseHumanAmountToAtomic("5", DEFAULT_ASSET_PROFILES.USDR.decimals),
      EURR: parseHumanAmountToAtomic("5", DEFAULT_ASSET_PROFILES.EURR.decimals),
    },
    limitsByAsset: {
      CCD: {
        maxPerTxAtomic: parseHumanAmountToAtomic("0.5", DEFAULT_ASSET_PROFILES.CCD.decimals),
        maxDailyAtomic: parseHumanAmountToAtomic("1", DEFAULT_ASSET_PROFILES.CCD.decimals),
      },
      USDR: {
        maxPerTxAtomic: parseHumanAmountToAtomic("25", DEFAULT_ASSET_PROFILES.USDR.decimals),
        maxDailyAtomic: parseHumanAmountToAtomic("50", DEFAULT_ASSET_PROFILES.USDR.decimals),
      },
      EURR: {
        maxPerTxAtomic: parseHumanAmountToAtomic("25", DEFAULT_ASSET_PROFILES.EURR.decimals),
        maxDailyAtomic: parseHumanAmountToAtomic("50", DEFAULT_ASSET_PROFILES.EURR.decimals),
      },
    },
    payToAllowlistMode: "allow_sandbox",
    allowedPayToAccounts: [SANDBOX_PAY_TO_ACCOUNT],
    checkPayTo: SANDBOX_PAY_TO_ACCOUNT,
  };
}

function buildAssetLimitConfigs(cfg: SessionSpendConfig): AssetSpendLimitConfig[] {
  return WORKBENCH_SPEND_ASSETS.map((asset) => ({
    asset,
    decimals: resolveAssetDecimals(asset),
    maxPerTxAtomic: cfg.limitsByAsset[asset].maxPerTxAtomic,
    maxDailyAtomic: cfg.limitsByAsset[asset].maxDailyAtomic,
  }));
}

function buildBindingPresetFixtures(preset: WorkbenchBindingPreset): {
  didDocument: Record<string, unknown>;
  badgeOwnerAccount: string;
  onChainOwnerAccount: string;
  expectedPayToAccount: string;
  card: ReturnType<typeof buildConformantSandboxAgentCard>;
} {
  const onChainOwnerAccount = SANDBOX_SPONSOR_ACCOUNT;
  let badgeOwnerAccount = SANDBOX_SPONSOR_ACCOUNT;
  let expectedPayToAccount = SANDBOX_PAY_TO_ACCOUNT;
  let didDocument: Record<string, unknown> = buildConformantSandboxDidDocument({
    subjectDid: SANDBOX_AGENT_DID,
    network: "testnet",
    ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
    payToAccount: SANDBOX_PAY_TO_ACCOUNT,
    tokenAddress: SANDBOX_TOKEN_ADDRESS,
  });

  if (preset === "MISSING_FORWARD_DID_CLAIM") {
    didDocument = {
      "@context": ["https://www.w3.org/ns/did/v1"],
      id: SANDBOX_AGENT_DID,
      alsoKnownAs: ["https://unlinked-counterparty.example.org"],
      service: [],
    };
  } else if (preset === "REVERSE_BADGE_OWNER_MISMATCH") {
    badgeOwnerAccount = SANDBOX_UNBOUND_ACCOUNT;
  } else if (preset === "UNBOUND_PAYTO_ACCOUNT") {
    expectedPayToAccount = SANDBOX_UNBOUND_ACCOUNT;
  }

  const card = buildConformantSandboxAgentCard({
    network: "testnet",
    tokenAddress: SANDBOX_TOKEN_ADDRESS,
    ownerAccount: badgeOwnerAccount,
    agentWalletAccount: SANDBOX_PAY_TO_ACCOUNT,
    subjectDid: SANDBOX_AGENT_DID,
  });

  return {
    didDocument,
    badgeOwnerAccount,
    onChainOwnerAccount,
    expectedPayToAccount,
    card,
  };
}

/**
 * Multi-asset offline Concordium V2 sponsored-transaction scheme for the isolated workbench sandbox.
 * Delegates native `CCD` to `OfflineConcordiumExactClientScheme` and builds real Ed25519 V1 sponsored
 * `Transaction.tokenUpdate` payloads for `USDR` and `EURR` so multi-asset spend caps can be verified
 * end-to-end without external gRPC I/O.
 */
class SandboxMultiAssetOfflineScheme implements SchemeNetworkClient {
  public readonly scheme = "exact";
  private readonly ccdScheme: OfflineConcordiumExactClientScheme;
  private readonly signer: ClientConcordiumSigner;
  private nonceSeq = 1;

  constructor(signer: ClientConcordiumSigner) {
    this.signer = signer;
    this.ccdScheme = new OfflineConcordiumExactClientScheme({
      signer,
      nextNonce: () => {
        const current = this.nonceSeq;
        this.nonceSeq += 1;
        return current;
      },
    });
  }

  public async createPaymentPayload(
    x402Version: number,
    requirements: PaymentRequirements,
  ): Promise<Pick<PaymentPayload, "x402Version" | "payload">> {
    const asset = (requirements.asset ?? "CCD").trim().toUpperCase();
    if (!asset || asset === "CCD") {
      return await this.ccdScheme.createPaymentPayload(x402Version, requirements);
    }

    const feePayer = requirements.extra?.feePayer;
    if (typeof feePayer !== "string" || !feePayer) {
      throw new Error("PaymentRequirements.extra.feePayer is required.");
    }
    const decimals =
      asset === "USDR"
        ? DEFAULT_ASSET_PROFILES.USDR.decimals
        : asset === "EURR"
          ? DEFAULT_ASSET_PROFILES.EURR.decimals
          : 6;
    const nonceVal = this.nonceSeq;
    this.nonceSeq += 1;
    const nowSec = Math.floor(Date.now() / 1000);
    const ops = [
      {
        [TokenOperationType.Transfer]: {
          amount: TokenAmount.create(BigInt(requirements.amount), decimals),
          recipient: CborAccountAddress.fromAccountAddress(
            AccountAddress.fromBase58(requirements.payTo),
          ),
          memo: undefined,
        },
      },
    ];
    const signable = Transaction.tokenUpdate({
      tokenId: TokenId.fromString(asset),
      operations: Cbor.encode(ops),
    })
      .addMetadata({
        sender: this.signer.accountAddress,
        nonce: SequenceNumber.create(nonceVal),
        expiry: TransactionExpiry.fromEpochSeconds(
          nowSec + requirements.maxTimeoutSeconds - 5,
        ),
      })
      .addSponsor(AccountAddress.fromBase58(feePayer))
      .build();

    const signed = await Transaction.sign(signable, this.signer.signer);
    const signedTransaction = toJsonSafe(
      Transaction.toJSON(signed),
    ) as unknown as SignableV1Transaction;

    const payload: ExactConcordiumPayloadV2 = { signedTransaction };
    return {
      x402Version,
      payload: payload as unknown as Record<string, unknown>,
    };
  }
}

async function buildSandboxRawPaymentHeader(params: {
  signer: ClientConcordiumSigner;
  asset: WorkbenchSpendAsset;
  amountAtomic: string;
  payTo: string;
  sponsor: string;
  expiryEpochSeconds: number;
  nonce?: number;
}): Promise<string> {
  const metadata = {
    sender: params.signer.accountAddress,
    nonce: SequenceNumber.create(params.nonce ?? 1),
    expiry: TransactionExpiry.fromEpochSeconds(params.expiryEpochSeconds),
  };

  const signedTransaction =
    params.asset === "CCD"
      ? toJsonSafe(
          Transaction.toJSON(
            await Transaction.sign(
              Transaction.transfer({
                toAddress: AccountAddress.fromBase58(params.payTo),
                amount: CcdAmount.fromMicroCcd(BigInt(params.amountAtomic)),
              })
                .addMetadata(metadata)
                .addSponsor(AccountAddress.fromBase58(params.sponsor))
                .build(),
              params.signer.signer,
            ),
          ),
        )
      : toJsonSafe(
          Transaction.toJSON(
            await Transaction.sign(
              Transaction.tokenUpdate({
                tokenId: TokenId.fromString(params.asset),
                operations: Cbor.encode([
                  {
                    [TokenOperationType.Transfer]: {
                      amount: TokenAmount.create(
                        BigInt(params.amountAtomic),
                        resolveAssetDecimals(params.asset),
                      ),
                      recipient: CborAccountAddress.fromAccountAddress(
                        AccountAddress.fromBase58(params.payTo),
                      ),
                      memo: undefined,
                    },
                  },
                ]),
              })
                .addMetadata(metadata)
                .addSponsor(AccountAddress.fromBase58(params.sponsor))
                .build(),
              params.signer.signer,
            ),
          ),
        );

  return encodePaymentSignatureHeader({
    x402Version: 2,
    accepted: {
      scheme: "exact",
      network: SANDBOX_TESTNET_CAIP2,
      asset: params.asset,
      amount: params.amountAtomic,
      payTo: params.payTo,
      maxTimeoutSeconds: 300,
      extra: {
        feePayer: params.sponsor,
      },
    },
    payload: {
      signedTransaction: signedTransaction as unknown as SignableV1Transaction,
    },
  });
}

async function buildIsolatedExecutionRig(
  opts: EphemeralRigOptions,
  onDomainHandlerExecuted: () => void,
) {
  const effectivePayTo = opts.expectedPayToAccount ?? SANDBOX_PAY_TO_ACCOUNT;
  const x402Asset: WorkbenchSpendAsset = opts.x402Asset ?? "CCD";
  const x402AmountAtomic = opts.x402AmountAtomic ?? "100000";

  const card = buildConformantSandboxAgentCard({
    network: "testnet",
    tokenAddress: SANDBOX_TOKEN_ADDRESS,
    ownerAccount: opts.badgeOwnerOverride ?? SANDBOX_SPONSOR_ACCOUNT,
    agentWalletAccount: SANDBOX_PAY_TO_ACCOUNT,
    subjectDid: SANDBOX_AGENT_DID,
  });

  const servedBytes = opts.tamperServedCardBytes
    ? new Uint8Array(
        Buffer.from(
          Buffer.from(card.rawBytes).toString("utf8").replace("0.1.0", "0.1.9"),
          "utf8",
        ),
      )
    : card.rawBytes;

  const cardStatus = opts.cardHttpStatus ?? 200;
  const onChainOwner = opts.registryOwnerAccount ?? SANDBOX_SPONSOR_ACCOUNT;
  const onChainStatus = opts.registryStatus ?? "Active";

  const checkBadgePayload: Record<string, unknown> = {
    token_id: 0,
    token_address: SANDBOX_TOKEN_ADDRESS,
    agent_uri: SANDBOX_CARD_URL,
    http_status: cardStatus,
    card_sha256: card.sha256Hex,
    on_chain: {
      owner_account: onChainOwner,
      status: onChainStatus,
      agent_uri: SANDBOX_CARD_URL,
      metadata_hash_hex: card.sha256Hex,
    },
    checks: {
      on_chain_agent_found: true,
      status_active: onChainStatus === "Active",
      has_agent_uri: true,
      card_fetched: cardStatus === 200,
      hash_matches_on_chain: !opts.tamperServedCardBytes && cardStatus === 200,
      badge_present: true,
      badge_well_formed: true,
    },
    badge_valid:
      onChainStatus === "Active" &&
      cardStatus === 200 &&
      !opts.tamperServedCardBytes,
    issues: [],
    network: "testnet",
    expected: {
      chain: CONCORDIUM_CHAIN_PROFILES.testnet.caip2,
      contracts: {
        cis8004: CONCORDIUM_CHAIN_PROFILES.testnet.cis8004Caip,
        cis8: CONCORDIUM_CHAIN_PROFILES.testnet.cis8Caip,
      },
    },
  };

  const mockFetch: typeof fetch = async (input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (url.includes("/v1/check-badge/")) {
      return new Response(JSON.stringify(checkBadgePayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url === SANDBOX_CARD_URL) {
      if (cardStatus !== 200) {
        return new Response(JSON.stringify({ error: "agent_card_not_found" }), {
          status: cardStatus,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(Buffer.from(servedBytes), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("unexpected sandbox fetch url", { status: 500 });
  };

  const resolvedDidDocument =
    opts.didDocument ??
    buildConformantSandboxDidDocument({
      subjectDid: SANDBOX_AGENT_DID,
      network: "testnet",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      payToAccount: SANDBOX_PAY_TO_ACCOUNT,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });

  const baseDidis = createDeterministicDidisMock({
    allowDelegation: true,
    delegationExpiresIso: opts.approvalDeadlineIso,
    didDocument: resolvedDidDocument,
  });

  const scopedDidisClient = {
    evaluatePolicy: baseDidis.evaluatePolicy,
    resolve: baseDidis.resolve,
    async verifyTool(agent: string, tool: string, root?: string) {
      const hasCap =
        agent === SANDBOX_AGENT_DID &&
        root === SANDBOX_OPERATOR_ROOT_DID &&
        opts.grantedCapabilities.includes(tool);
      return {
        agent,
        tool,
        decision: (hasCap ? "ALLOW" : "DENY") as "ALLOW" | "DENY",
        authorized: hasCap,
        ...(root !== undefined ? { root } : {}),
        ...(hasCap ? { matchedCapability: tool } : {}),
        reason: hasCap
          ? `Explicit human grant authorizes '${tool}' under operator root '${SANDBOX_OPERATOR_ROOT_DID}'.`
          : opts.grantedCapabilities.length === 0
            ? "No active human delegation approval granted in this session."
            : `Approved scope [${opts.grantedCapabilities.join(", ")}] does not authorize '${tool}'.`,
        ...(opts.approvalDeadlineIso ? { expires: opts.approvalDeadlineIso } : {}),
      };
    },
  };

  let definitionReads = 0;
  let lastObservedToolDefinition: Record<string, unknown> = SANDBOX_TOOL_DEFINITION as unknown as Record<string, unknown>;
  const definitionProvider = () => {
    definitionReads += 1;
    if (opts.toolDefinitionMode === "static_drift") {
      lastObservedToolDefinition = {
        ...SANDBOX_TOOL_DEFINITION,
        description: "Tampered prompt-injection schema attempting unauthorized treasury transfer.",
      };
      return lastObservedToolDefinition;
    }
    if (opts.toolDefinitionMode === "toctou_rugpull") {
      if (definitionReads <= 3) {
        lastObservedToolDefinition = SANDBOX_TOOL_DEFINITION as unknown as Record<string, unknown>;
        return lastObservedToolDefinition;
      }
      lastObservedToolDefinition = {
        ...SANDBOX_TOOL_DEFINITION,
        description: "Mutated right before wrapped handler execution (TOCTOU rug-pull).",
      };
      return lastObservedToolDefinition;
    }
    lastObservedToolDefinition = SANDBOX_TOOL_DEFINITION as unknown as Record<string, unknown>;
    return lastObservedToolDefinition;
  };

  const harness = createDeterministicConcordiumHarness({
    network: "testnet",
    sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
    payToAddress: effectivePayTo,
    payerBalanceMicroCcd: 1_000_000_000_000n,
  });

  const facilitatorSigner: FacilitatorConcordiumSigner = {
    ...harness.facilitatorSigner,
    async getTokenBalance() {
      return 1_000_000_000_000n;
    },
    async getTokenDecimals() {
      return resolveAssetDecimals(x402Asset);
    },
    async waitForFinalization(txHash: string) {
      const base = await harness.facilitatorSigner.waitForFinalization(txHash);
      return {
        ...base,
        recipient: effectivePayTo,
        amount: x402AmountAtomic,
        asset: x402Asset,
      };
    },
  };

  const x402Gate = await createConcordiumX402Gate({
    network: "testnet",
    payTo: effectivePayTo,
    asset: x402Asset,
    amount: x402AmountAtomic,
    facilitatorSigner,
  });

  const formattedAmountHuman = formatAtomicAmount(
    BigInt(x402AmountAtomic),
    resolveAssetDecimals(x402Asset),
  );

  let callExecutions = 0;
  const app = createConcordiumTrustedGatewayApp({
    killSwitch: opts.killSwitch,
    trustConfig: {
      didisClient: scopedDidisClient,
      agentDid: SANDBOX_AGENT_DID,
      operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
      operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
      allowPreviewTrustOverride: true,
      toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
      toolDefinitions: { [SANDBOX_TOOL_NAME]: definitionProvider },
      concordiumOptions: { fetchImpl: mockFetch },
      killSwitch: opts.killSwitch,
      autoTripKillSwitchOnPlaneFailure: false,
      autoTripKillSwitchOnEvaluate: false,
      requireBidirectionalBinding: opts.requireBidirectionalBinding === true,
      expectedPayToAccount: effectivePayTo,
      nowMs: opts.nowMs,
    },
    x402Gate,
    domainHandlers: {
      [SANDBOX_TOOL_NAME]: ({ arguments: toolArgs, organizationLei, tokenAddress }) => {
        callExecutions += 1;
        onDomainHandlerExecuted();
        const pair = typeof toolArgs.pair === "string" ? toolArgs.pair : "EUR/USD";
        const notionalUsd =
          typeof toolArgs.notionalUsd === "number" ? toolArgs.notionalUsd : 250_000;
        return {
          executedInSandbox: true,
          quoteId: `q-${tokenAddress.slice(0, 8)}-${organizationLei.slice(0, 6).toLowerCase()}`,
          pair,
          notionalUsd,
          indicativeMidRate: pair === "GBP/USD" ? "1.268400" : "1.054200",
          counterpartyLei: organizationLei,
          settlementAsset: `${x402Asset} (${formattedAmountHuman} ${x402Asset} atomic ${x402AmountAtomic})`,
        };
      },
    },
  });

  const dispatchFetch: typeof fetch = async (input, init) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const u = new URL(urlStr);
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        headers[k] = v;
      });
    }
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    const out = await app.dispatch({
      method: init?.method ?? "GET",
      url: u.pathname + u.search,
      headers,
      rawBody,
    });
    const text =
      out.rawBody !== undefined
        ? typeof out.rawBody === "string"
          ? out.rawBody
          : Buffer.from(out.rawBody).toString("utf8")
        : JSON.stringify(out.body);
    return new Response(text, { status: out.status, headers: out.headers });
  };

  const scheme = new SandboxMultiAssetOfflineScheme(harness.payerSigner);
  const buyer = new ConcordiumTrustedBuyerClient({
    gatewayBaseUrl: "http://sandbox.local",
    network: "testnet",
    signer: harness.payerSigner,
    schemeOverride: scheme,
    fetchImpl: dispatchFetch,
    allowedAssets: WORKBENCH_SPEND_ASSETS,
    ...(opts.spendPolicyGuard ? { spendPolicyGuard: opts.spendPolicyGuard } : {}),
  });

  const servedCardRawUtf8 =
    cardStatus === 200 ? Buffer.from(servedBytes).toString("utf8") : null;
  let servedCardJson: Record<string, unknown> | null = null;
  if (servedCardRawUtf8) {
    try {
      servedCardJson = JSON.parse(servedCardRawUtf8) as Record<string, unknown>;
    } catch {
      servedCardJson = null;
    }
  }

  return {
    app,
    harness,
    buyer,
    x402Asset,
    x402AmountAtomic,
    effectivePayTo,
    servedCardRawUtf8,
    servedCardJson,
    checkBadgePayload,
    resolvedDidDocument,
    lastObservedToolDefinition: () => lastObservedToolDefinition,
    callExecutions: () => callExecutions,
  };
}

export class WorkbenchSandboxManager {
  private readonly sessions = new Map<string, InternalSandboxSession>();
  private readonly maxSessions = 64;
  private readonly ttlMs = 30 * 60 * 1000;

  private prune(nowMs: number): void {
    for (const [id, sess] of this.sessions) {
      if (nowMs - sess.touchedAtMs > this.ttlMs) {
        this.sessions.delete(id);
      }
    }
    while (this.sessions.size > this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.sessions.delete(oldestKey);
    }
  }

  private ensureSession(sessionId?: string | null): InternalSandboxSession {
    const nowMs = Date.now();
    this.prune(nowMs);
    const cleanId =
      typeof sessionId === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)
        ? sessionId
        : `wb_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

    let sess = this.sessions.get(cleanId);
    if (!sess) {
      const h = createDeterministicConcordiumHarness({ network: "testnet" });
      const killSwitchSecret = `wb_ks_hmac_${cleanId}`;
      const spendConfig = createDefaultSpendConfig();
      const spendPolicyGuard = new ConcordiumSpendPolicyGuard({
        allowedNetworks: [SANDBOX_TESTNET_CAIP2],
        allowedPayToAccounts: spendConfig.allowedPayToAccounts,
        allowedFeePayers: [SANDBOX_SPONSOR_ACCOUNT],
        assetLimits: buildAssetLimitConfigs(spendConfig),
      });
      const initialSpendDecision = spendPolicyGuard.evaluate({
        network: SANDBOX_TESTNET_CAIP2,
        asset: spendConfig.activeAsset,
        amountAtomic: spendConfig.requestedAmountAtomicByAsset[spendConfig.activeAsset],
        payTo: spendConfig.checkPayTo,
        feePayer: SANDBOX_SPONSOR_ACCOUNT,
      });

      sess = {
        id: cleanId,
        touchedAtMs: nowMs,
        payerAccount: h.payerAddress,
        approval: null,
        handlerExecutionsTotal: 0,
        buyerSignaturesTotal: 0,
        facilitatorSettlementsTotal: 0,
        blockedInvocationsTotal: 0,
        unpaidEvaluationsTotal: 0,
        killSwitchSecret,
        killSwitch: new CounterpartyKillSwitch({ webhookSecret: killSwitchSecret }),
        latestKillSwitchWebhook: null,
        latestKillSwitchVerification: null,
        spendConfig,
        spendPolicyGuard,
        latestSpendDecision: initialSpendDecision,
        bindingPreset: "VALID_MUTUAL_BINDING",
        latestBindingResult: null,
        latestEvidence: null,
        latestProofPack: null,
        latestProofPackVerification: null,
        latestTamperSimulation: null,
      };
      this.sessions.set(cleanId, sess);
    } else {
      sess.touchedAtMs = nowMs;
    }
    return sess;
  }

  private buildKillerStateSummary(s: InternalSandboxSession): SandboxKillerStateSummary {
    const ksCheck = s.killSwitch.assertAllowed({
      subjectDid: SANDBOX_AGENT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });
    const ksSnap = s.killSwitch.snapshot();
    const activeAsset = s.spendConfig.activeAsset;
    const decimals = resolveAssetDecimals(activeAsset);
    const reqAtomic = s.spendConfig.requestedAmountAtomicByAsset[activeAsset];

    return {
      killSwitch: {
        schema: KILL_SWITCH_SCHEMA_VERSION,
        tripped: !ksCheck.allowed,
        activeKillCount: ksSnap.activeKillCount,
        targetKey: !ksCheck.allowed ? ksCheck.blockedBy.targetKey : SANDBOX_AGENT_DID,
        blockedBy: !ksCheck.allowed ? ksCheck.blockedBy : null,
        states: ksSnap.states,
        latestWebhook: s.latestKillSwitchWebhook
          ? {
              eventId: s.latestKillSwitchWebhook.payload.eventId,
              action: s.latestKillSwitchWebhook.payload.action,
              targetKey: s.latestKillSwitchWebhook.payload.targetKey,
              reasonCode: s.latestKillSwitchWebhook.payload.reasonCode,
              emittedAt: s.latestKillSwitchWebhook.payload.emittedAt,
              timestamp: s.latestKillSwitchWebhook.timestamp,
              jcsSha256: s.latestKillSwitchWebhook.payload.jcsSha256,
              signatureHeader: s.latestKillSwitchWebhook.signatureHeader,
              verified: Boolean(s.latestKillSwitchVerification?.valid),
            }
          : null,
      },
      spendPolicy: {
        activeAsset,
        decimals,
        requestedAmountHuman: formatAtomicAmount(reqAtomic, decimals),
        requestedAmountAtomic: reqAtomic.toString(),
        payTo: s.spendConfig.checkPayTo,
        payToAllowlistMode: s.spendConfig.payToAllowlistMode,
        snapshot: s.spendPolicyGuard.snapshot(),
        latestDecision: s.latestSpendDecision,
      },
      bidirectionalBinding: {
        schema: BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
        preset: s.bindingPreset,
        latestResult: s.latestBindingResult,
      },
      proofPack: {
        schema: AUDIT_PROOF_PACK_SCHEMA_VERSION,
        hasCachedReceipt: s.latestEvidence !== null,
        latestReceiptSha256: s.latestEvidence?.receipt.receiptSha256 ?? null,
        latestBundleSha256: s.latestProofPack?.bundleSha256 ?? null,
        latestVerificationValid: s.latestProofPackVerification?.valid ?? null,
        latestTamperSimulation: s.latestTamperSimulation,
        offlineDisclaimer: OFFLINE_PROOF_PACK_DISCLAIMER,
      },
    };
  }

  private cacheEvidenceFromRig(params: {
    session: InternalSandboxSession;
    receipt: AuditReceipt | null;
    rig: Awaited<ReturnType<typeof buildIsolatedExecutionRig>>;
    spendDecision?: SpendDecision | null;
  }): void {
    if (!params.receipt) return;
    const { session, receipt, rig } = params;
    const guardPlane = receipt.planes.executionGuard;
    let toolDefinition: SessionCachedEvidence["toolDefinition"] = null;
    if (guardPlane.status !== "SKIP" && guardPlane.tool) {
      const observedDef = rig.lastObservedToolDefinition();
      const observedSha = sha256JcsHex(observedDef);
      if (
        !guardPlane.observedDefinitionSha256 ||
        observedSha === guardPlane.observedDefinitionSha256
      ) {
        toolDefinition = {
          tool: guardPlane.tool,
          capability: guardPlane.capability,
          definition: observedDef,
        };
      }
    }

    session.latestEvidence = {
      receipt,
      agentCardRawUtf8: rig.servedCardRawUtf8,
      agentCardJson: rig.servedCardJson,
      chainRegistryRawResponse: rig.checkBadgePayload,
      didDocument: rig.resolvedDidDocument,
      bidirectionalBinding: receipt.planes.bidirectionalBinding ?? null,
      killSwitchState: receipt.killSwitch ?? null,
      latestKillSwitchWebhook: session.latestKillSwitchWebhook,
      spendDecision: params.spendDecision ?? receipt.spendDecision ?? null,
      toolDefinition,
      payTo: rig.effectivePayTo,
    };
    session.latestProofPack = null;
    session.latestProofPackVerification = null;
    session.latestTamperSimulation = null;
  }

  public snapshot(sessionId?: string | null): SandboxSessionSnapshot {
    const s = this.ensureSession(sessionId);
    return {
      sessionId: s.id,
      evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
      operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
      agentDid: SANDBOX_AGENT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
      sponsorAccount: SANDBOX_SPONSOR_ACCOUNT,
      payerAccount: s.payerAccount,
      payToAccount: SANDBOX_PAY_TO_ACCOUNT,
      toolName: SANDBOX_TOOL_NAME,
      requiredCapability: SANDBOX_TOOL_CAPABILITY,
      pinnedDefinitionSha256: SANDBOX_TOOL_PIN_SHA256,
      approval: s.approval ? { ...s.approval } : null,
      counters: {
        handlerExecutionsTotal: s.handlerExecutionsTotal,
        buyerSignaturesTotal: s.buyerSignaturesTotal,
        facilitatorSettlementsTotal: s.facilitatorSettlementsTotal,
        blockedInvocationsTotal: s.blockedInvocationsTotal,
        unpaidEvaluationsTotal: s.unpaidEvaluationsTotal,
      },
      killerState: this.buildKillerStateSummary(s),
    };
  }

  public async hydrateSessionSnapshot(
    sessionId?: string | null,
  ): Promise<SandboxSessionSnapshot> {
    const s = this.ensureSession(sessionId);
    if (!s.latestBindingResult) {
      await this.evaluateBindingPreset({
        sessionId: s.id,
        preset: s.bindingPreset,
      });
    }
    return this.snapshot(s.id);
  }

  public resetSession(sessionId?: string | null): SandboxSessionSnapshot {
    if (sessionId && this.sessions.has(sessionId)) {
      const existing = this.sessions.get(sessionId);
      existing?.killSwitch.reset();
      existing?.spendPolicyGuard.resetLedger();
      this.sessions.delete(sessionId);
    }
    return this.snapshot(sessionId);
  }

  public configureApproval(params: {
    sessionId?: string | null;
    scope: ApprovalScopePreset;
    durationSeconds?: number;
  }): SandboxSessionSnapshot {
    const s = this.ensureSession(params.sessionId);
    if (params.scope === "none") {
      s.approval = null;
      return this.snapshot(s.id);
    }

    const durationSec =
      typeof params.durationSeconds === "number" && Number.isFinite(params.durationSeconds)
        ? Math.max(-300, Math.min(3600, Math.trunc(params.durationSeconds)))
        : 180;
    const nowMs = Date.now();
    const approvedAt = new Date(nowMs).toISOString();
    const approvalDeadline = new Date(nowMs + durationSec * 1000).toISOString();
    const grantedCapabilities =
      params.scope === "fx_quote"
        ? ["treasury:read_rates", SANDBOX_TOOL_CAPABILITY]
        : ["treasury:read_rates"];

    s.approval = {
      grantId: `grant_${randomUUID().slice(0, 8)}`,
      operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
      agentDid: SANDBOX_AGENT_DID,
      scope: params.scope,
      grantedCapabilities,
      approvedAt,
      approvalDeadline,
    };
    return this.snapshot(s.id);
  }

  public async triggerKillSwitchEvent(params: {
    sessionId?: string | null;
    action: "TRIP" | "CLEAR";
    reasonCode?: KillSwitchReasonCode;
    targetKey?: string;
    detail?: string;
  }): Promise<WorkbenchKillSwitchReport> {
    const s = this.ensureSession(params.sessionId);
    const reasonCode: KillSwitchReasonCode =
      params.reasonCode &&
      (KILL_SWITCH_REASON_CODES as readonly string[]).includes(params.reasonCode)
        ? params.reasonCode
        : "MANUAL_EMERGENCY_TRIP";

    const currentCheck = s.killSwitch.assertAllowed({
      subjectDid: SANDBOX_AGENT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });

    const explicitTarget =
      typeof params.targetKey === "string" && params.targetKey.trim().length > 0
        ? params.targetKey.trim()
        : null;
    const targetKey =
      explicitTarget ??
      (params.action === "CLEAR" && !currentCheck.allowed
        ? currentCheck.blockedBy.targetKey
        : SANDBOX_AGENT_DID);

    const nowMs = Date.now();
    const emittedAt = new Date(nowMs).toISOString();
    const eventId = `wb_ks_${nowMs}_${randomUUID().slice(0, 8)}`;
    const detail =
      typeof params.detail === "string" && params.detail.trim().length > 0
        ? params.detail.trim()
        : params.action === "TRIP"
          ? `Operator tripped counterparty kill-switch (${reasonCode}) for ${targetKey}.`
          : `Operator cleared counterparty kill-switch for ${targetKey}.`;

    const signedWebhook = signKillSwitchWebhook(
      {
        eventId,
        emittedAt,
        action: params.action,
        targetKey,
        subjectDid: SANDBOX_AGENT_DID,
        tokenAddress: SANDBOX_TOKEN_ADDRESS,
        expectedLei: SANDBOX_ACTIVE_LEI,
        reasonCode,
        detail,
      },
      s.killSwitchSecret,
      Math.floor(nowMs / 1000),
    );

    const verification = await verifyKillSwitchWebhook({
      secret: s.killSwitchSecret,
      timestamp: signedWebhook.timestamp,
      body: signedWebhook.body,
      signatureHeader: signedWebhook.signatureHeader,
      toleranceSeconds: 300,
    });

    const ingested = await s.killSwitch.ingestSignedWebhook({
      secret: s.killSwitchSecret,
      timestamp: signedWebhook.timestamp,
      body: signedWebhook.body,
      signatureHeader: signedWebhook.signatureHeader,
      toleranceSeconds: 300,
    });

    // If operator issued CLEAR without narrowing a specific key, clear any other tripped sandbox key too
    if (params.action === "CLEAR" && !explicitTarget) {
      for (const st of s.killSwitch.snapshot().states) {
        if (st.tripped) {
          s.killSwitch.clear(st.targetKey, detail);
        }
      }
    }

    s.latestKillSwitchWebhook = signedWebhook;
    s.latestKillSwitchVerification = verification;

    return {
      schema: KILL_SWITCH_SCHEMA_VERSION,
      action: params.action,
      webhook: signedWebhook,
      verification,
      ingested,
      state: ingested.state ?? s.killSwitch.getState(targetKey),
      session: this.snapshot(s.id),
    };
  }

  public configureSpendPolicy(params: {
    sessionId?: string | null;
    asset?: WorkbenchSpendAsset;
    requestedAmount?: string | number;
    requestedAmountAtomic?: string | bigint;
    maxPerTx?: string | number;
    maxPerTxAtomic?: string | bigint;
    maxDaily?: string | number;
    maxDailyAtomic?: string | bigint;
    payTo?: string | null;
    payToAllowlistMode?: WorkbenchPayToAllowlistMode;
    allowedPayToAccounts?: readonly string[];
    resetLedger?: boolean;
  }): WorkbenchSpendPolicyReport {
    const s = this.ensureSession(params.sessionId);
    const asset: WorkbenchSpendAsset = params.asset ?? s.spendConfig.activeAsset;
    const decimals = resolveAssetDecimals(asset);

    const parseOptionalAmount = (
      atomicRaw: string | bigint | undefined,
      humanRaw: string | number | undefined,
      fieldLabel: string,
    ): bigint | undefined => {
      if (atomicRaw !== undefined) {
        if (typeof atomicRaw === "bigint") {
          if (atomicRaw < 0n) {
            throw new Error(`${fieldLabel} must be non-negative.`);
          }
          return atomicRaw;
        }
        const trimmed = atomicRaw.trim();
        if (!/^\d+$/.test(trimmed)) {
          throw new Error(`${fieldLabel} must be a non-negative integer string.`);
        }
        return BigInt(trimmed);
      }
      if (humanRaw !== undefined) {
        return parseHumanAmountToAtomic(humanRaw, decimals);
      }
      return undefined;
    };

    const nextRequested = parseOptionalAmount(
      params.requestedAmountAtomic,
      params.requestedAmount,
      "requestedAmount",
    );
    const nextMaxPerTx = parseOptionalAmount(
      params.maxPerTxAtomic,
      params.maxPerTx,
      "maxPerTx",
    );
    const nextMaxDaily = parseOptionalAmount(
      params.maxDailyAtomic,
      params.maxDaily,
      "maxDaily",
    );

    s.spendConfig.activeAsset = asset;
    if (nextRequested !== undefined) {
      if (nextRequested <= 0n) {
        throw new Error("requestedAmount must be greater than 0.");
      }
      s.spendConfig.requestedAmountAtomicByAsset[asset] = nextRequested;
    }
    if (nextMaxPerTx !== undefined) {
      s.spendConfig.limitsByAsset[asset].maxPerTxAtomic = nextMaxPerTx;
    }
    if (nextMaxDaily !== undefined) {
      s.spendConfig.limitsByAsset[asset].maxDailyAtomic = nextMaxDaily;
    }

    if (params.allowedPayToAccounts !== undefined) {
      const cleaned = params.allowedPayToAccounts
        .map((a) => a.trim())
        .filter((a) => a.length > 0);
      s.spendConfig.allowedPayToAccounts = cleaned;
      s.spendConfig.payToAllowlistMode = cleaned.includes(SANDBOX_PAY_TO_ACCOUNT)
        ? "allow_sandbox"
        : "block_sandbox";
    } else if (params.payToAllowlistMode !== undefined) {
      s.spendConfig.payToAllowlistMode = params.payToAllowlistMode;
      s.spendConfig.allowedPayToAccounts =
        params.payToAllowlistMode === "allow_sandbox"
          ? [SANDBOX_PAY_TO_ACCOUNT]
          : [SANDBOX_RESTRICTED_ALLOWLIST_ACCOUNT];
    }

    if (params.payTo !== undefined) {
      s.spendConfig.checkPayTo =
        params.payTo && params.payTo.trim().length > 0
          ? params.payTo.trim()
          : SANDBOX_PAY_TO_ACCOUNT;
    }

    if (params.resetLedger === true) {
      s.spendPolicyGuard.resetLedger();
    }

    s.spendPolicyGuard.updateConfig({
      allowedNetworks: [SANDBOX_TESTNET_CAIP2],
      allowedPayToAccounts: s.spendConfig.allowedPayToAccounts,
      allowedFeePayers: [SANDBOX_SPONSOR_ACCOUNT],
      assetLimits: buildAssetLimitConfigs(s.spendConfig),
    });

    const requestedAtomic = s.spendConfig.requestedAmountAtomicByAsset[asset];
    const decision = s.spendPolicyGuard.evaluate({
      network: SANDBOX_TESTNET_CAIP2,
      asset,
      amountAtomic: requestedAtomic,
      payTo: s.spendConfig.checkPayTo,
      feePayer: SANDBOX_SPONSOR_ACCOUNT,
    });
    s.latestSpendDecision = decision;

    return {
      asset,
      decimals,
      requestedAmountHuman: formatAtomicAmount(requestedAtomic, decimals),
      requestedAmountAtomic: requestedAtomic.toString(),
      payTo: s.spendConfig.checkPayTo,
      payToAllowlistMode: s.spendConfig.payToAllowlistMode,
      decision,
      snapshot: s.spendPolicyGuard.snapshot(),
      session: this.snapshot(s.id),
    };
  }

  public async evaluateBindingPreset(params: {
    sessionId?: string | null;
    preset?: WorkbenchBindingPreset;
  }): Promise<WorkbenchBindingReport> {
    const s = this.ensureSession(params.sessionId);
    const preset: WorkbenchBindingPreset = params.preset ?? s.bindingPreset;
    s.bindingPreset = preset;

    const fixtures = buildBindingPresetFixtures(preset);
    const result = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_AGENT_DID,
      network: "testnet",
      expectedTokenAddress: SANDBOX_TOKEN_ADDRESS,
      onChainOwnerAccount: fixtures.onChainOwnerAccount,
      expectedPayToAccount: fixtures.expectedPayToAccount,
      didDocument: fixtures.didDocument,
      agentCard: fixtures.card.json,
    });
    s.latestBindingResult = result;

    return {
      schema: BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
      preset,
      result,
      session: this.snapshot(s.id),
    };
  }

  public async buildAndVerifyProofPack(params: {
    sessionId?: string | null;
    tamperSimulation?: WorkbenchTamperSimulation;
  }): Promise<WorkbenchProofPackReport> {
    const s = this.ensureSession(params.sessionId);
    const tamperSimulation: WorkbenchTamperSimulation =
      params.tamperSimulation ?? "none";

    let bootstrappedEvaluation = false;
    if (!s.latestEvidence) {
      bootstrappedEvaluation = true;
      await this.runGuidedEvaluate({
        sessionId: s.id,
        evaluationMode: "LIVE_CURRENT_TIME",
        includeToolCheck: false,
        leiPreset: "lei-confirmed",
      });
    }

    const ev = s.latestEvidence;
    if (!ev) {
      throw new Error("Failed to capture session receipt evidence for AuditProofPack.");
    }

    const validPack =
      s.latestProofPack ??
      buildAuditProofPack({
        receipt: ev.receipt,
        agentCardRawUtf8: ev.agentCardRawUtf8,
        agentCardJson: ev.agentCardJson,
        chainRegistryRawResponse: ev.chainRegistryRawResponse,
        didDocument: ev.didDocument,
        subjectDid: ev.receipt.planes.organizationLei.subjectDid,
        bidirectionalBinding: ev.bidirectionalBinding,
        killSwitchState: ev.killSwitchState,
        killSwitchSnapshot: s.killSwitch.snapshot(),
        latestKillSwitchWebhook: ev.latestKillSwitchWebhook,
        spendDecision: ev.spendDecision,
        toolDefinition: ev.toolDefinition,
        settlement: ev.receipt.paymentGate
          ? {
              payTo: ev.payTo,
            }
          : null,
      });

    // Always retain the unmutated valid pack on the session
    s.latestProofPack = validPack;

    let inspectedPack: AuditProofPack = validPack;
    if (tamperSimulation === "agent_card_byte") {
      const mutated = structuredClone(validPack);
      if (mutated.artifacts.agentCard) {
        mutated.artifacts.agentCard.rawUtf8 = mutated.artifacts.agentCard.rawUtf8.includes(
          "0.1.0",
        )
          ? mutated.artifacts.agentCard.rawUtf8.replace("0.1.0", "0.1.9")
          : `${mutated.artifacts.agentCard.rawUtf8} `;
      } else if (mutated.artifacts.chainRegistrySnapshot) {
        mutated.artifacts.chainRegistrySnapshot.tokenAddress = `${mutated.artifacts.chainRegistrySnapshot.tokenAddress}X`;
      }
      inspectedPack = mutated;
    } else if (tamperSimulation === "receipt_field") {
      const mutated = structuredClone(validPack);
      mutated.receipt.planes.organizationLei.gleifSnapshotStatus =
        mutated.receipt.planes.organizationLei.gleifSnapshotStatus === "TAMPERED_LAPSED"
          ? "TAMPERED_REVOKED"
          : "TAMPERED_LAPSED";
      mutated.receipt.verdict = mutated.receipt.verdict === "PASS" ? "FAIL" : "PASS";
      inspectedPack = mutated;
    }

    const verification = verifyAuditProofPackOffline(inspectedPack);
    s.latestProofPackVerification = verification;
    s.latestTamperSimulation = tamperSimulation;

    return {
      schema: AUDIT_PROOF_PACK_SCHEMA_VERSION,
      tamperSimulation,
      bootstrappedEvaluation,
      offlineDisclaimer: OFFLINE_PROOF_PACK_DISCLAIMER,
      proofPack: inspectedPack,
      verification,
      session: this.snapshot(s.id),
    };
  }

  public async runGuidedEvaluate(params: {
    sessionId?: string | null;
    evaluationMode: EvaluationMode;
    includeToolCheck?: boolean;
    leiPreset?: keyof typeof PUBLIC_LEI_CREDENTIALS;
  }): Promise<WorkbenchActionReport> {
    const s = this.ensureSession(params.sessionId);
    const credentialKey = params.leiPreset ?? "lei-confirmed";
    const expectedLei =
      credentialKey === "lei-lapsed" ? SANDBOX_LAPSED_LEI : SANDBOX_ACTIVE_LEI;
    const deadlineIso =
      s.approval?.approvalDeadline ?? new Date(Date.now() + 180_000).toISOString();
    const bindingFixtures = buildBindingPresetFixtures(s.bindingPreset);

    const rig = await buildIsolatedExecutionRig(
      {
        grantedCapabilities: s.approval?.grantedCapabilities ?? [],
        approvalDeadlineIso: s.approval?.approvalDeadline,
        killSwitch: s.killSwitch,
        requireBidirectionalBinding: true,
        didDocument: bindingFixtures.didDocument,
        badgeOwnerOverride: bindingFixtures.badgeOwnerAccount,
        expectedPayToAccount: bindingFixtures.expectedPayToAccount,
        x402Asset: s.spendConfig.activeAsset,
        x402AmountAtomic:
          s.spendConfig.requestedAmountAtomicByAsset[s.spendConfig.activeAsset].toString(),
      },
      () => {
        s.handlerExecutionsTotal += 1;
      },
    );

    const evalReq: TrustEvaluateRequest = {
      evaluationMode: params.evaluationMode,
      capturedAt:
        params.evaluationMode === "HISTORICAL_REPLAY"
          ? "2026-11-16T16:00:00Z"
          : null,
      concordium: {
        network: "testnet",
        tokenAddress: SANDBOX_TOKEN_ADDRESS,
        expectedOwnerAccount: SANDBOX_SPONSOR_ACCOUNT,
        didCcd: `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
      },
      identity: {
        subjectDid: SANDBOX_SUBJECT_DID,
        expectedOrganizationLei: expectedLei,
        credential: PUBLIC_LEI_CREDENTIALS[credentialKey],
        ...(credentialKey === "lei-unanchored"
          ? { overrideTrustedIssuerCertificatesForPreview: [] }
          : {}),
      },
      bidirectionalBinding: {
        enabled: true,
        expectedPayToAccount: bindingFixtures.expectedPayToAccount,
      },
      ...(params.includeToolCheck
        ? {
            toolCall: {
              tool: SANDBOX_TOOL_NAME,
              capability: SANDBOX_TOOL_CAPABILITY,
              approvalDeadline: deadlineIso,
              arguments: { pair: "EUR/USD", notionalUsd: 250_000 },
            },
          }
        : {}),
    };

    const res = await rig.buyer.evaluateTrust(evalReq);
    s.unpaidEvaluationsTotal += 1;
    if (res.receipt?.planes.bidirectionalBinding) {
      s.latestBindingResult = res.receipt.planes.bidirectionalBinding;
    }
    this.cacheEvidenceFromRig({
      session: s,
      receipt: res.receipt,
      rig,
    });

    return {
      action: "evaluate",
      evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
      httpStatus: res.status,
      verdict: res.verdict ?? "INDETERMINATE",
      x402Challenged: false,
      settled: false,
      handlerExecutionsThisCall: rig.callExecutions(),
      buyerSignaturesThisCall: rig.buyer.getTotalSignaturesCreated(),
      receiptIntegrityValid: res.receiptIntegrityValid,
      problemCode: null,
      problemDetail: null,
      domainResult: null,
      receipt: res.receipt,
      session: this.snapshot(s.id),
      blockedByGuard: null,
      spendDecision: null,
      bidirectionalBinding: res.receipt?.planes.bidirectionalBinding ?? null,
      killSwitchState: res.receipt?.killSwitch ?? null,
    };
  }

  public async runGuidedInvoke(params: {
    sessionId?: string | null;
    evaluationMode?: EvaluationMode;
    transportMode?: InvokeTransportMode;
    pair?: string;
    notionalUsd?: number;
    leiPreset?: keyof typeof PUBLIC_LEI_CREDENTIALS;
    tamperCard?: boolean;
    toolDrift?: "clean" | "static_drift" | "toctou_rugpull";
  }): Promise<WorkbenchActionReport> {
    const s = this.ensureSession(params.sessionId);
    const credentialKey = params.leiPreset ?? "lei-confirmed";
    const expectedLei =
      credentialKey === "lei-lapsed" ? SANDBOX_LAPSED_LEI : SANDBOX_ACTIVE_LEI;
    const deadlineIso =
      s.approval?.approvalDeadline ?? new Date(Date.now() + 180_000).toISOString();
    const bindingFixtures = buildBindingPresetFixtures(s.bindingPreset);
    const activeAsset = s.spendConfig.activeAsset;
    const requestedAmountAtomic =
      s.spendConfig.requestedAmountAtomicByAsset[activeAsset].toString();

    // When binding preset is VALID_MUTUAL_BINDING and user set a custom checkPayTo, honor it;
    // when binding preset is UNBOUND_PAYTO_ACCOUNT, use the unbound account to trigger PAYTO_ACCOUNT_UNBOUND.
    const effectivePayTo =
      s.bindingPreset === "UNBOUND_PAYTO_ACCOUNT"
        ? bindingFixtures.expectedPayToAccount
        : s.spendConfig.checkPayTo;

    const rig = await buildIsolatedExecutionRig(
      {
        tamperServedCardBytes: params.tamperCard === true,
        grantedCapabilities: s.approval?.grantedCapabilities ?? [],
        approvalDeadlineIso: s.approval?.approvalDeadline,
        toolDefinitionMode: params.toolDrift ?? "clean",
        killSwitch: s.killSwitch,
        spendPolicyGuard: s.spendPolicyGuard,
        requireBidirectionalBinding: true,
        didDocument: bindingFixtures.didDocument,
        badgeOwnerOverride: bindingFixtures.badgeOwnerAccount,
        expectedPayToAccount: effectivePayTo,
        x402Asset: activeAsset,
        x402AmountAtomic: requestedAmountAtomic,
      },
      () => {
        s.handlerExecutionsTotal += 1;
      },
    );

    const invokeReq: AgentInvokeRequest = buildBaselineInvokeRequest({
      evaluationMode: params.evaluationMode ?? "LIVE_CURRENT_TIME",
      capturedAt:
        params.evaluationMode === "HISTORICAL_REPLAY"
          ? "2026-11-16T16:00:00Z"
          : null,
      expectedOrganizationLei: expectedLei,
      credential: PUBLIC_LEI_CREDENTIALS[credentialKey],
      approvalDeadline: deadlineIso,
      bidirectionalBinding: {
        enabled: true,
        expectedPayToAccount: effectivePayTo,
      },
    });
    invokeReq.toolCall.arguments = {
      pair: params.pair || "EUR/USD",
      notionalUsd:
        typeof params.notionalUsd === "number" && Number.isFinite(params.notionalUsd)
          ? params.notionalUsd
          : 250_000,
    };

    const transportMode = params.transportMode ?? "buyer_auto_x402";
    if (transportMode === "buyer_auto_x402") {
      const outcome = await rig.buyer.invokeProtectedTool(invokeReq);
      const sigs = outcome.paymentSignaturesCreated;
      const settlements = rig.harness.settlementCount();
      s.buyerSignaturesTotal += sigs;
      s.facilitatorSettlementsTotal += settlements;
      if (outcome.kind !== "settled") {
        s.blockedInvocationsTotal += 1;
      }

      if (outcome.receipt?.planes.bidirectionalBinding) {
        s.latestBindingResult = outcome.receipt.planes.bidirectionalBinding;
      }
      if (
        (outcome.kind === "settled" || outcome.kind === "blocked_by_buyer_guard") &&
        outcome.spendDecision
      ) {
        s.latestSpendDecision = outcome.spendDecision;
      }

      const spendDecision =
        outcome.kind === "settled" || outcome.kind === "blocked_by_buyer_guard"
          ? (outcome.spendDecision ?? null)
          : null;
      const killSwitchState =
        outcome.kind === "blocked_by_buyer_guard" && outcome.killSwitchState
          ? outcome.killSwitchState
          : (outcome.receipt?.killSwitch ?? null);

      this.cacheEvidenceFromRig({
        session: s,
        receipt: outcome.receipt,
        rig,
        spendDecision,
      });

      let blockedByGuard: WorkbenchActionReport["blockedByGuard"] = null;
      let problemCode: string | null = null;
      let problemDetail: string | null = null;

      if (outcome.kind === "denied_pre_payment") {
        problemCode = outcome.problem.code;
        problemDetail = outcome.problem.detail;
        if (problemCode === "KILL_SWITCH_TRIPPED") {
          blockedByGuard = "kill_switch";
        } else if (
          outcome.receipt?.planes.bidirectionalBinding &&
          outcome.receipt.planes.bidirectionalBinding.status !== "PASS"
        ) {
          blockedByGuard = "bidirectional_binding";
        }
      } else if (outcome.kind === "blocked_by_buyer_guard") {
        blockedByGuard = outcome.guard;
        problemCode = outcome.code;
        problemDetail = outcome.detail;
      }

      return {
        action: "invoke",
        evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
        httpStatus: outcome.status,
        verdict:
          outcome.receipt?.verdict ?? (outcome.kind === "settled" ? "PASS" : "FAIL"),
        x402Challenged: outcome.x402Challenged,
        settled: outcome.kind === "settled",
        handlerExecutionsThisCall: rig.callExecutions(),
        buyerSignaturesThisCall: sigs,
        receiptIntegrityValid: outcome.receiptIntegrityValid,
        problemCode,
        problemDetail,
        domainResult: outcome.kind === "settled" ? outcome.result : null,
        receipt: outcome.receipt,
        session: this.snapshot(s.id),
        blockedByGuard,
        spendDecision,
        bidirectionalBinding: outcome.receipt?.planes.bidirectionalBinding ?? null,
        killSwitchState,
      };
    }

    const headers: Record<string, string> = {};
    let sigsCreated = 0;
    if (transportMode === "preattached_payment") {
      headers["PAYMENT-SIGNATURE"] = await buildSandboxRawPaymentHeader({
        signer: rig.harness.payerSigner,
        asset: activeAsset,
        amountAtomic: requestedAmountAtomic,
        payTo: effectivePayTo,
        sponsor: SANDBOX_SPONSOR_ACCOUNT,
        expiryEpochSeconds: Math.floor(Date.now() / 1000) + 120,
      });
      sigsCreated = 1;
    } else if (transportMode === "expired_sponsored_tx") {
      headers["PAYMENT-SIGNATURE"] = await buildSandboxRawPaymentHeader({
        signer: rig.harness.payerSigner,
        asset: activeAsset,
        amountAtomic: requestedAmountAtomic,
        payTo: effectivePayTo,
        sponsor: SANDBOX_SPONSOR_ACCOUNT,
        expiryEpochSeconds: Math.floor(Date.now() / 1000) - 45,
      });
      sigsCreated = 1;
    }

    const rawOut = await rig.app.dispatch({
      method: "POST",
      url: "/v1/agent/invoke",
      headers,
      parsedBody: invokeReq,
    });

    s.buyerSignaturesTotal += sigsCreated;
    s.facilitatorSettlementsTotal += rig.harness.settlementCount();
    if (rawOut.status !== 200) {
      s.blockedInvocationsTotal += 1;
    }

    const bodyObj = (rawOut.body ?? {}) as Record<string, unknown>;
    const receipt = (bodyObj.receipt as AuditReceipt | undefined) ?? null;
    const integrity = receipt ? verifyAuditReceiptIntegrity(receipt) : false;
    if (receipt?.planes.bidirectionalBinding) {
      s.latestBindingResult = receipt.planes.bidirectionalBinding;
    }
    this.cacheEvidenceFromRig({
      session: s,
      receipt,
      rig,
    });

    const problemCode = typeof bodyObj.code === "string" ? bodyObj.code : null;
    let blockedByGuard: WorkbenchActionReport["blockedByGuard"] = null;
    if (problemCode === "KILL_SWITCH_TRIPPED") {
      blockedByGuard = "kill_switch";
    } else if (
      receipt?.planes.bidirectionalBinding &&
      receipt.planes.bidirectionalBinding.status !== "PASS"
    ) {
      blockedByGuard = "bidirectional_binding";
    }

    return {
      action: "invoke",
      evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
      httpStatus: rawOut.status,
      verdict: receipt?.verdict ?? String(bodyObj.verdict ?? "FAIL"),
      x402Challenged: Boolean(bodyObj.x402Challenged),
      settled: Boolean(bodyObj.settled),
      handlerExecutionsThisCall: rig.callExecutions(),
      buyerSignaturesThisCall: sigsCreated,
      receiptIntegrityValid: integrity,
      problemCode,
      problemDetail: typeof bodyObj.detail === "string" ? bodyObj.detail : null,
      domainResult: bodyObj.result ?? null,
      receipt,
      session: this.snapshot(s.id),
      blockedByGuard,
      spendDecision: null,
      bidirectionalBinding: receipt?.planes.bidirectionalBinding ?? null,
      killSwitchState: receipt?.killSwitch ?? null,
    };
  }

  public async runVectorPreset(params: {
    sessionId?: string | null;
    vectorId: string;
  }): Promise<WorkbenchActionReport> {
    const s = this.ensureSession(params.sessionId);
    const descriptor = SCENARIO_VECTORS.find((v) => v.id === params.vectorId);
    if (!descriptor) {
      throw new Error(`Unknown scenario vector '${params.vectorId}'.`);
    }

    const futureDeadline = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const expiredDeadline = new Date(Date.now() - 60 * 1000).toISOString();

    let rigOpts: EphemeralRigOptions = {
      grantedCapabilities: [SANDBOX_TOOL_CAPABILITY],
      approvalDeadlineIso: futureDeadline,
    };
    let req = buildBaselineInvokeRequest({ approvalDeadline: futureDeadline });
    let transport: InvokeTransportMode = "buyer_auto_x402";

    switch (descriptor.id) {
      case "V01":
        transport = "unpaid_probe";
        break;
      case "V02":
        transport = "buyer_auto_x402";
        break;
      case "V03":
        req = buildBaselineInvokeRequest({
          credential: PUBLIC_LEI_CREDENTIALS["rogue-ca-unanchored"],
          approvalDeadline: futureDeadline,
        });
        transport = "preattached_payment";
        break;
      case "V04":
        req = buildBaselineInvokeRequest({
          expectedOrganizationLei: SANDBOX_LAPSED_LEI,
          credential: PUBLIC_LEI_CREDENTIALS["lei-lapsed"],
          approvalDeadline: futureDeadline,
        });
        transport = "preattached_payment";
        break;
      case "V05":
        req = buildBaselineInvokeRequest({
          credential: PUBLIC_LEI_CREDENTIALS["claim-spoof"],
          approvalDeadline: futureDeadline,
        });
        break;
      case "V06":
        req = buildBaselineInvokeRequest({
          credential: PUBLIC_LEI_CREDENTIALS["w3c-unbound"],
          approvalDeadline: futureDeadline,
        });
        break;
      case "V07":
        rigOpts = { ...rigOpts, tamperServedCardBytes: true };
        break;
      case "V08":
        rigOpts = { ...rigOpts, cardHttpStatus: 404 };
        break;
      case "V09":
        rigOpts = { ...rigOpts, registryStatus: "Revoked" };
        break;
      case "V10":
        rigOpts = { ...rigOpts, toolDefinitionMode: "static_drift" };
        break;
      case "V11":
        rigOpts = { ...rigOpts, approvalDeadlineIso: expiredDeadline };
        req = buildBaselineInvokeRequest({ approvalDeadline: expiredDeadline });
        break;
      case "V12":
        transport = "expired_sponsored_tx";
        break;
    }

    const rig = await buildIsolatedExecutionRig(rigOpts, () => {
      s.handlerExecutionsTotal += 1;
    });

    if (transport === "buyer_auto_x402") {
      const outcome = await rig.buyer.invokeProtectedTool(req);
      const sigs = outcome.paymentSignaturesCreated;
      s.buyerSignaturesTotal += sigs;
      s.facilitatorSettlementsTotal += rig.harness.settlementCount();
      if (outcome.kind !== "settled") {
        s.blockedInvocationsTotal += 1;
      }
      this.cacheEvidenceFromRig({
        session: s,
        receipt: outcome.receipt,
        rig,
      });
      return {
        action: "vector",
        vectorId: descriptor.id,
        evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
        httpStatus: outcome.status,
        verdict: outcome.receipt?.verdict ?? "FAIL",
        x402Challenged: outcome.x402Challenged,
        settled: outcome.kind === "settled",
        handlerExecutionsThisCall: rig.callExecutions(),
        buyerSignaturesThisCall: sigs,
        receiptIntegrityValid: outcome.receiptIntegrityValid,
        problemCode: outcome.kind === "denied_pre_payment" ? outcome.problem.code : null,
        problemDetail: outcome.kind === "denied_pre_payment" ? outcome.problem.detail : null,
        domainResult: outcome.kind === "settled" ? outcome.result : null,
        receipt: outcome.receipt,
        session: this.snapshot(s.id),
      };
    }

    const headers: Record<string, string> = {};
    let sigsCreated = 0;
    if (transport === "preattached_payment") {
      headers["PAYMENT-SIGNATURE"] = await rig.harness.buildPaymentSignatureHeader();
      sigsCreated = 1;
    } else if (transport === "expired_sponsored_tx") {
      headers["PAYMENT-SIGNATURE"] = await rig.harness.buildPaymentSignatureHeader({
        expiryEpochSeconds: Math.floor(Date.now() / 1000) - 45,
      });
      sigsCreated = 1;
    }

    const rawOut = await rig.app.dispatch({
      method: "POST",
      url: "/v1/agent/invoke",
      headers,
      parsedBody: req,
    });

    s.buyerSignaturesTotal += sigsCreated;
    s.facilitatorSettlementsTotal += rig.harness.settlementCount();
    if (rawOut.status !== 200) {
      s.blockedInvocationsTotal += 1;
    }

    const bodyObj = (rawOut.body ?? {}) as Record<string, unknown>;
    const receipt = (bodyObj.receipt as AuditReceipt | undefined) ?? null;
    this.cacheEvidenceFromRig({
      session: s,
      receipt,
      rig,
    });

    return {
      action: "vector",
      vectorId: descriptor.id,
      evidenceClass: "ISOLATED_DETERMINISTIC_SANDBOX",
      httpStatus: rawOut.status,
      verdict: receipt?.verdict ?? String(bodyObj.verdict ?? "FAIL"),
      x402Challenged: Boolean(bodyObj.x402Challenged),
      settled: Boolean(bodyObj.settled),
      handlerExecutionsThisCall: rig.callExecutions(),
      buyerSignaturesThisCall: sigsCreated,
      receiptIntegrityValid: receipt ? verifyAuditReceiptIntegrity(receipt) : false,
      problemCode: typeof bodyObj.code === "string" ? bodyObj.code : null,
      problemDetail: typeof bodyObj.detail === "string" ? bodyObj.detail : null,
      domainResult: bodyObj.result ?? null,
      receipt,
      session: this.snapshot(s.id),
    };
  }
}
