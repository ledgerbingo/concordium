import {
  AccountAddress,
  CcdAmount,
  SequenceNumber,
  TransactionExpiry,
  buildBasicAccountSigner,
  type AccountSigner,
} from "@concordium/web-sdk";
import { Transaction } from "@concordium/web-sdk/transactions";
import type { DidisClient } from "@didis/client";
import type {
  ClientConcordiumSigner,
  ExactConcordiumPayloadV2,
  SignableV1Transaction,
} from "@x402/concordium";
import {
  ExactConcordiumScheme as LiveGrpcConcordiumClientScheme,
  type ClientConcordiumConfig,
} from "@x402/concordium/exact/client";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type {
  Network,
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SchemeNetworkClient,
  SettleResponse,
} from "@x402/core/types";
import {
  verifyAuditProofPackOffline,
  type AuditProofPack,
  type VerifyAuditProofPackResult,
} from "./audit-proof-pack.js";
import {
  BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
  evaluateBidirectionalBinding,
  type BidirectionalBindingResult,
} from "./bidirectional-binding.js";
import {
  CONCORDIUM_CHAIN_PROFILES,
  type ConcordiumNetworkName,
} from "./constants.js";
import type {
  CounterpartyKillSwitch,
  KillSwitchSnapshot,
  KillSwitchSubjectState,
  KillSwitchTargets,
} from "./kill-switch.js";
import { verifyAuditReceiptIntegrity } from "./receipt.js";
import type {
  ConcordiumSpendPolicyGuard,
  SpendDecision,
  SpendReservationHandle,
} from "./spend-policy-guard.js";
import type {
  AgentInvokeRequest,
  AuditReceipt,
  ProblemDetailsResponse,
  TrustEvaluateRequest,
} from "./types.js";

export interface ConcordiumClientSignerInput {
  /** Base58Check Concordium account address of the buyer/sender. */
  accountAddress: string;
  /** Hex-encoded 32-byte Ed25519 private key or pre-built `AccountSigner`. */
  privateKeyHexOrSigner: string | AccountSigner;
}

export function createConcordiumClientSigner(
  input: ConcordiumClientSignerInput,
): ClientConcordiumSigner {
  const accountAddress = AccountAddress.fromBase58(input.accountAddress.trim());
  const signer =
    typeof input.privateKeyHexOrSigner === "string"
      ? buildBasicAccountSigner(input.privateKeyHexOrSigner.trim())
      : input.privateKeyHexOrSigner;
  return {
    accountAddress,
    signer,
  };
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

export interface OfflineConcordiumClientSchemeOptions {
  signer: ClientConcordiumSigner;
  /** Deterministic account nonce or provider function (defaults to `1`, auto-incrementing per signature). */
  nextNonce?: number | (() => number | Promise<number>);
  /** Deterministic epoch-seconds clock (defaults to `() => Math.floor(Date.now() / 1000)`). */
  nowEpochSeconds?: () => number;
  /** Optional counterparty kill-switch enforced immediately prior to Ed25519 transaction signing. */
  killSwitch?: CounterpartyKillSwitch;
  /** Optional default counterparty target identifiers checked against `killSwitch` before signing. */
  killSwitchTargets?: KillSwitchTargets;
  /** Optional standalone spend policy guard enforced immediately prior to Ed25519 transaction signing. */
  spendPolicyGuard?: ConcordiumSpendPolicyGuard;
}

/**
 * Offline-deterministic `SchemeNetworkClient` for Concordium `exact` V2 sponsored V1 transactions.
 * Produces real Ed25519 `Transaction.transfer(...).addMetadata(...).addSponsor(...).build()` +
 * `Transaction.sign(...)` payloads identical to `ExactConcordiumScheme` without requiring gRPC network I/O.
 */
export class OfflineConcordiumExactClientScheme implements SchemeNetworkClient {
  public readonly scheme = "exact";
  private readonly signer: ClientConcordiumSigner;
  private readonly nextNonceProvider: () => number | Promise<number>;
  private readonly nowEpochSeconds: () => number;
  private readonly killSwitch?: CounterpartyKillSwitch;
  private readonly killSwitchTargets?: KillSwitchTargets;
  private readonly spendPolicyGuard?: ConcordiumSpendPolicyGuard;
  private signatureCount = 0;

  constructor(options: OfflineConcordiumClientSchemeOptions) {
    this.signer = options.signer;
    let seq = typeof options.nextNonce === "number" ? options.nextNonce : 1;
    this.nextNonceProvider =
      typeof options.nextNonce === "function"
        ? options.nextNonce
        : () => {
            const current = seq;
            seq += 1;
            return current;
          };
    this.nowEpochSeconds =
      options.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1000));
    this.killSwitch = options.killSwitch;
    this.killSwitchTargets = options.killSwitchTargets;
    this.spendPolicyGuard = options.spendPolicyGuard;
  }

  public getSignatureCount(): number {
    return this.signatureCount;
  }

  public async createPaymentPayload(
    x402Version: number,
    requirements: PaymentRequirements,
  ): Promise<Pick<PaymentPayload, "x402Version" | "payload">> {
    if (this.killSwitch) {
      const ksCheck = this.killSwitch.assertAllowed(this.killSwitchTargets ?? {});
      if (!ksCheck.allowed) {
        throw new Error(
          `Kill-switch tripped for '${ksCheck.blockedBy.targetKey}' (${ksCheck.blockedBy.reasonCode ?? "TRIPPED"}): ${ksCheck.blockedBy.detail}`,
        );
      }
    }

    if (!requirements.payTo) {
      throw new Error("PaymentRequirements.payTo is required.");
    }
    if (!requirements.amount || !/^\d+$/.test(requirements.amount)) {
      throw new Error("PaymentRequirements.amount must be a non-empty atomic integer string.");
    }
    const feePayer = requirements.extra?.feePayer;
    if (typeof feePayer !== "string" || !feePayer) {
      throw new Error("PaymentRequirements.extra.feePayer is required for Concordium sponsored V1 tx.");
    }
    const asset = requirements.asset ?? "CCD";
    if (asset !== "" && asset.toUpperCase() !== "CCD") {
      throw new Error(
        `OfflineConcordiumExactClientScheme supports native CCD transfers; use live gRPC ExactConcordiumScheme for PLT '${asset}'.`,
      );
    }
    const maxTimeoutSeconds = requirements.maxTimeoutSeconds;
    if (!Number.isInteger(maxTimeoutSeconds) || maxTimeoutSeconds <= 5) {
      throw new Error("PaymentRequirements.maxTimeoutSeconds must be an integer > 5.");
    }

    if (this.spendPolicyGuard) {
      const spendDecision = this.spendPolicyGuard.recordDirectSpend({
        network: requirements.network,
        asset: asset === "" ? "CCD" : asset,
        amountAtomic: requirements.amount,
        payTo: requirements.payTo,
        feePayer,
      });
      if (!spendDecision.allowed) {
        throw new Error(
          `SpendPolicyGuard denied payment (${spendDecision.violationCode ?? "DENIED"}): ${spendDecision.detail}`,
        );
      }
    }

    const nonceVal = await this.nextNonceProvider();
    const nowSec = this.nowEpochSeconds();
    const signable = Transaction.transfer({
      toAddress: AccountAddress.fromBase58(requirements.payTo),
      amount: CcdAmount.fromMicroCcd(BigInt(requirements.amount)),
    })
      .addMetadata({
        sender: this.signer.accountAddress,
        nonce: SequenceNumber.create(nonceVal),
        expiry: TransactionExpiry.fromEpochSeconds(nowSec + maxTimeoutSeconds - 5),
      })
      .addSponsor(AccountAddress.fromBase58(feePayer))
      .build();

    const signed = await Transaction.sign(signable, this.signer.signer);
    this.signatureCount += 1;

    const signedTransaction = toJsonSafe(
      Transaction.toJSON(signed),
    ) as unknown as SignableV1Transaction;

    const payload: ExactConcordiumPayloadV2 = {
      signedTransaction,
    };

    return {
      x402Version,
      payload: payload as unknown as Record<string, unknown>,
    };
  }
}

export interface BuyerBidirectionalBindingOptions {
  /** Require a verified `PASS` bidirectional binding (`did:web` <-> `CIS-8004` <-> `payTo`) before signing any payment. */
  required?: boolean;
  /** Optional `DidisClient` (`resolve`) to independently verify forward DID claims on the buyer side. */
  didisClient?: Pick<DidisClient, "resolve">;
  /** Optional static/pinned DID Document for buyer-side verification. */
  didDocument?: Record<string, unknown> | null;
  /** Optional static/pinned Agent Card JSON (fetched from `/.well-known/agent-card.json` when omitted during independent buyer verification). */
  agentCard?: unknown;
  /** Optional pinned recipient `payTo` account; verified against the 402 `PaymentRequirements.payTo` and bound accounts. */
  expectedPayToAccount?: string;
}

export interface ConcordiumX402BuyerClientOptions {
  /** Base URL of the Concordium Trusted Agent Gateway (e.g. `https://concordium.did.is` or `http://127.0.0.1:8788`). */
  gatewayBaseUrl: string;
  /** Target Concordium network (`"testnet"` or `"mainnet"`). */
  network: ConcordiumNetworkName;
  /** Buyer Concordium signer (`ClientConcordiumSigner`) or credentials. */
  signer: ClientConcordiumSigner | ConcordiumClientSignerInput;
  /**
   * Custom scheme override (e.g. `OfflineConcordiumExactClientScheme` for air-gapped tests).
   * When omitted, uses `@x402/concordium/exact/client` `ExactConcordiumScheme` over Concordium gRPC.
   */
  schemeOverride?: SchemeNetworkClient;
  /** Optional gRPC config when using live `ExactConcordiumScheme`. */
  grpcConfig?: ClientConcordiumConfig;
  /** Allowed non-default assets (defaults to `["CCD"]` so native CCD + default USDR work out-of-the-box under `@x402/core` spendControls). */
  allowedAssets?: readonly string[];
  /** Maximum atomic units allowed per single payment (`spendControls` safety ceiling). */
  maxAtomicAmountPerPayment?: bigint;
  /** Optional buyer-side counterparty kill-switch checked before network calls and before Ed25519 payment signing. */
  killSwitch?: CounterpartyKillSwitch;
  /** Automatically trip `killSwitch` if the counterparty fails Plane C / Plane L / Bidirectional Binding checks. */
  autoTripKillSwitchOnFailure?: boolean;
  /** Optional multi-asset Spend Policy Guard (`CCD`/`USDR`/`EURR` per-tx & daily limits + `payTo`/`feePayer` allowlists). */
  spendPolicyGuard?: ConcordiumSpendPolicyGuard;
  /** Optional buyer-side bidirectional binding policy (`did:web` <-> `CIS-8`/`CIS-8004` <-> `payTo`). */
  bidirectionalBinding?: BuyerBidirectionalBindingOptions;
  /** Custom `fetch` implementation (for in-process or recorded tests). */
  fetchImpl?: typeof fetch;
}

export interface UnpaidEvaluateOutcome {
  status: number;
  ok: boolean;
  verdict: string | null;
  receipt: AuditReceipt | null;
  receiptIntegrityValid: boolean;
  rawBody: unknown;
}

export type BuyerGuardBlockKind =
  | "kill_switch"
  | "bidirectional_binding"
  | "spend_policy";

export type ProtectedInvokeOutcome =
  | {
      kind: "settled";
      status: 200;
      x402Challenged: true;
      paymentSignaturesCreated: number;
      paymentRequired: PaymentRequired;
      paymentPayload: PaymentPayload;
      settleResponse: SettleResponse;
      handlerExecutions: number;
      result: unknown;
      receipt: AuditReceipt;
      receiptIntegrityValid: boolean;
      spendDecision?: SpendDecision;
      bidirectionalBinding?: BidirectionalBindingResult;
    }
  | {
      kind: "denied_pre_payment";
      status: number;
      x402Challenged: false;
      paymentSignaturesCreated: 0;
      problem: ProblemDetailsResponse;
      receipt: AuditReceipt | null;
      receiptIntegrityValid: boolean;
    }
  | {
      kind: "blocked_by_buyer_guard";
      guard: BuyerGuardBlockKind;
      status: 403;
      x402Challenged: boolean;
      paymentSignaturesCreated: 0;
      code: string;
      detail: string;
      killSwitchState?: KillSwitchSubjectState;
      bidirectionalBinding?: BidirectionalBindingResult;
      spendDecision?: SpendDecision;
      paymentRequired?: PaymentRequired;
      receipt: AuditReceipt | null;
      receiptIntegrityValid: boolean;
    }
  | {
      kind: "payment_rejected_or_unsettled";
      status: number;
      x402Challenged: boolean;
      paymentSignaturesCreated: number;
      paymentRequired?: PaymentRequired;
      settleResponse?: SettleResponse;
      rawBody: unknown;
      receipt: AuditReceipt | null;
      receiptIntegrityValid: boolean;
    };

function resolveSigner(
  signerOrInput: ClientConcordiumSigner | ConcordiumClientSignerInput,
): ClientConcordiumSigner {
  if ("signer" in signerOrInput && "accountAddress" in signerOrInput) {
    return signerOrInput;
  }
  return createConcordiumClientSigner(signerOrInput);
}

function extractReceipt(body: unknown): AuditReceipt | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const maybeReceipt = (body as { receipt?: unknown }).receipt;
  if (
    maybeReceipt &&
    typeof maybeReceipt === "object" &&
    "receiptVersion" in maybeReceipt &&
    "receiptSha256" in maybeReceipt
  ) {
    return maybeReceipt as AuditReceipt;
  }
  return null;
}

function makeSyntheticPayToFailBinding(params: {
  subjectDid: string;
  network: ConcordiumNetworkName;
  expectedTokenAddress: string;
  onChainOwnerAccount: string | null;
  expectedPayToAccount: string;
  detail: string;
  baseBinding?: BidirectionalBindingResult | null;
}): BidirectionalBindingResult {
  const profile = CONCORDIUM_CHAIN_PROFILES[params.network];
  return {
    schema: BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
    status: "FAIL",
    errorCode: "PAYTO_ACCOUNT_UNBOUND",
    subjectDid: params.subjectDid,
    network: params.network,
    networkCaip2: profile.caip2,
    expectedTokenAddress: params.expectedTokenAddress,
    onChainOwnerAccount: params.onChainOwnerAccount,
    expectedPayToAccount: params.expectedPayToAccount,
    forwardClaims: params.baseBinding?.forwardClaims ?? [],
    reverseClaim: params.baseBinding?.reverseClaim ?? null,
    matchedAccounts: params.baseBinding?.matchedAccounts ?? [],
    matchedTokenAddress: params.baseBinding?.matchedTokenAddress ?? null,
    checks: {
      didResolved: params.baseBinding?.checks.didResolved ?? false,
      forwardClaimDeclared: params.baseBinding?.checks.forwardClaimDeclared ?? false,
      badgeContractsConformant: params.baseBinding?.checks.badgeContractsConformant ?? false,
      onChainOwnerMatched: params.baseBinding?.checks.onChainOwnerMatched ?? false,
      reverseDidMatched: params.baseBinding?.checks.reverseDidMatched ?? false,
      accountIntersectionMatched: params.baseBinding?.checks.accountIntersectionMatched ?? false,
      payToAccountBound: false,
    },
    detail: params.detail,
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Counterparty Buyer Client for the Concordium × DID.is Trusted Agent Gateway.
 *
 * Enforces client-side invariants:
 *  1. `evaluateTrust(...)` calls unpaid `POST /v1/trust/evaluate` and verifies the RFC 8785 JCS `receiptSha256`.
 *  2. `invokeProtectedTool(...)` checks local `CounterpartyKillSwitch`, sends the initial `POST /v1/agent/invoke`
 *     WITHOUT pre-attaching a payment signature:
 *     - If the gateway denies on Plane C / Plane L / Plane G (`HTTP 403`), **zero** Concordium transactions are built or signed (`No Pay-to-Verify`).
 *     - Upon receiving `HTTP 402` (`PAYMENT-REQUIRED`), verifies intact `PASS` receipt, optional bidirectional `did:web` <-> `CIS-8004` <-> `payTo` binding,
 *       and `ConcordiumSpendPolicyGuard` atomic budget reservation BEFORE signing a sponsored V1 transaction.
 *     - Commits the spend reservation only on verified `HTTP 200` settlement (releases on any rejection/error).
 */
export class ConcordiumTrustedBuyerClient {
  public readonly gatewayBaseUrl: string;
  public readonly network: ConcordiumNetworkName;
  public readonly networkCaip2: Network;
  public readonly x402Http: x402HTTPClient;
  private readonly fetchImpl: typeof fetch;
  private readonly maxAtomicAmountPerPayment?: bigint;
  private readonly killSwitch?: CounterpartyKillSwitch;
  private readonly autoTripKillSwitchOnFailure: boolean;
  private readonly spendPolicyGuard?: ConcordiumSpendPolicyGuard;
  private readonly bidirectionalBinding?: BuyerBidirectionalBindingOptions;
  private totalSignaturesCreated = 0;

  constructor(options: ConcordiumX402BuyerClientOptions) {
    this.gatewayBaseUrl = options.gatewayBaseUrl.replace(/\/+$/, "");
    this.network = options.network;
    this.networkCaip2 = CONCORDIUM_CHAIN_PROFILES[options.network].caip2 as Network;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxAtomicAmountPerPayment = options.maxAtomicAmountPerPayment;
    this.killSwitch = options.killSwitch;
    this.autoTripKillSwitchOnFailure = options.autoTripKillSwitchOnFailure ?? false;
    this.spendPolicyGuard = options.spendPolicyGuard;
    this.bidirectionalBinding = options.bidirectionalBinding;

    const resolvedSigner = resolveSigner(options.signer);
    const underlyingScheme: SchemeNetworkClient =
      options.schemeOverride ??
      new LiveGrpcConcordiumClientScheme(resolvedSigner, options.grpcConfig);

    const countingScheme: SchemeNetworkClient = {
      scheme: underlyingScheme.scheme,
      createPaymentPayload: async (version, reqs) => {
        if (this.maxAtomicAmountPerPayment !== undefined) {
          const requested = BigInt(reqs.amount);
          if (requested > this.maxAtomicAmountPerPayment) {
            throw new Error(
              `Requested x402 payment amount (${requested.toString()}) exceeds buyer maxAtomicAmountPerPayment (${this.maxAtomicAmountPerPayment.toString()}).`,
            );
          }
        }
        const created = await underlyingScheme.createPaymentPayload(version, reqs);
        this.totalSignaturesCreated += 1;
        return created;
      },
    };

    const allowedAssetIds = options.allowedAssets ?? ["CCD"];
    const coreClient = new x402Client()
      .register(this.networkCaip2, countingScheme)
      .setSpendControls({
        allowedAssets: allowedAssetIds.map((assetId) => ({
          network: this.networkCaip2,
          asset: assetId,
          ...(this.maxAtomicAmountPerPayment !== undefined
            ? { maxAmountPerPayment: this.maxAtomicAmountPerPayment.toString() }
            : {}),
        })),
      });
    this.x402Http = new x402HTTPClient(coreClient);
  }

  public getTotalSignaturesCreated(): number {
    return this.totalSignaturesCreated;
  }

  public async evaluateTrust(
    request: TrustEvaluateRequest,
  ): Promise<UnpaidEvaluateOutcome> {
    const res = await this.fetchImpl(`${this.gatewayBaseUrl}/v1/trust/evaluate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(request),
    });

    const rawBody = (await res.json().catch(() => null)) as unknown;
    const receipt = extractReceipt(rawBody);
    const receiptIntegrityValid = receipt ? verifyAuditReceiptIntegrity(receipt) : false;
    const verdict =
      rawBody && typeof rawBody === "object" && typeof (rawBody as { verdict?: unknown }).verdict === "string"
        ? ((rawBody as { verdict: string }).verdict)
        : (receipt?.verdict ?? null);

    return {
      status: res.status,
      ok: res.ok && receiptIntegrityValid,
      verdict,
      receipt,
      receiptIntegrityValid,
      rawBody,
    };
  }

  public async fetchKillSwitchStatus(targetKey?: string): Promise<
    | ({ configured: boolean; targetKey: string; state: KillSwitchSubjectState | null })
    | ({ configured: boolean } & KillSwitchSnapshot)
  > {
    const query = targetKey ? `?targetKey=${encodeURIComponent(targetKey)}` : "";
    const res = await this.fetchImpl(`${this.gatewayBaseUrl}/v1/killswitch/status${query}`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      throw new Error(`GET /v1/killswitch/status failed with HTTP ${res.status}.`);
    }
    return (await res.json()) as
      | ({ configured: boolean; targetKey: string; state: KillSwitchSubjectState | null })
      | ({ configured: boolean } & KillSwitchSnapshot);
  }

  public async requestAuditProofPack(input: {
    receiptSha256?: string;
    receipt?: AuditReceipt;
    includeKillSwitchSnapshot?: boolean;
    spendDecision?: SpendDecision | null;
  }): Promise<AuditProofPack> {
    const res = await this.fetchImpl(`${this.gatewayBaseUrl}/v1/audit/proof-pack`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(input),
    });
    const parsed = (await res.json().catch(() => null)) as { proofPack?: AuditProofPack; detail?: string } | null;
    if (!res.ok || !parsed?.proofPack) {
      throw new Error(
        parsed?.detail ?? `POST /v1/audit/proof-pack failed with HTTP ${res.status}.`,
      );
    }
    return parsed.proofPack;
  }

  public verifyAuditProofPackOffline(pack: unknown): VerifyAuditProofPackResult {
    return verifyAuditProofPackOffline(pack);
  }

  private async verifyBuyerBidirectionalBinding(params: {
    request: AgentInvokeRequest;
    initialReceipt: AuditReceipt;
    demandedPayTo: string;
  }): Promise<BidirectionalBindingResult | undefined> {
    const { request, initialReceipt, demandedPayTo } = params;
    const subjectDid = request.identity.subjectDid.trim();
    const pinnedPayTo =
      this.bidirectionalBinding?.expectedPayToAccount?.trim() ||
      request.bidirectionalBinding?.expectedPayToAccount?.trim() ||
      undefined;
    const bindingRequired = Boolean(
      this.bidirectionalBinding?.required ||
        request.bidirectionalBinding?.enabled ||
        pinnedPayTo !== undefined,
    );

    if (!bindingRequired) {
      return initialReceipt.planes.bidirectionalBinding;
    }

    if (pinnedPayTo && demandedPayTo && pinnedPayTo !== demandedPayTo) {
      return makeSyntheticPayToFailBinding({
        subjectDid,
        network: request.concordium.network,
        expectedTokenAddress: request.concordium.tokenAddress,
        onChainOwnerAccount: initialReceipt.planes.concordium.ownerAccount,
        expectedPayToAccount: pinnedPayTo,
        detail: `Gateway x402 challenge payTo '${demandedPayTo}' does not match buyer pinned expectedPayToAccount '${pinnedPayTo}'.`,
        baseBinding: initialReceipt.planes.bidirectionalBinding ?? null,
      });
    }

    const effectivePayTo = pinnedPayTo ?? (demandedPayTo || null);
    const hasIndependentDidSource = Boolean(
      this.bidirectionalBinding?.didisClient ||
        this.bidirectionalBinding?.didDocument ||
        request.bidirectionalBinding?.didDocument,
    );

    if (hasIndependentDidSource) {
      let agentCardToCheck: unknown =
        this.bidirectionalBinding?.agentCard ?? request.bidirectionalBinding?.agentCard;
      if (agentCardToCheck === undefined) {
        const cardRes = await this.fetchImpl(
          `${this.gatewayBaseUrl}/.well-known/agent-card.json`,
          {
            method: "GET",
            headers: { accept: "application/json" },
          },
        ).catch(() => null);
        if (cardRes && cardRes.ok) {
          agentCardToCheck = await cardRes.json().catch(() => null);
        }
      }

      return await evaluateBidirectionalBinding({
        subjectDid,
        network: request.concordium.network,
        expectedTokenAddress: request.concordium.tokenAddress,
        onChainOwnerAccount: initialReceipt.planes.concordium.ownerAccount,
        expectedPayToAccount: effectivePayTo,
        didDocument:
          this.bidirectionalBinding?.didDocument ??
          request.bidirectionalBinding?.didDocument ??
          null,
        ...(this.bidirectionalBinding?.didisClient
          ? { didisClient: this.bidirectionalBinding.didisClient }
          : {}),
        agentCard: agentCardToCheck,
      });
    }

    const gatewayBinding = initialReceipt.planes.bidirectionalBinding;
    if (!gatewayBinding) {
      return makeSyntheticPayToFailBinding({
        subjectDid,
        network: request.concordium.network,
        expectedTokenAddress: request.concordium.tokenAddress,
        onChainOwnerAccount: initialReceipt.planes.concordium.ownerAccount,
        expectedPayToAccount: effectivePayTo ?? "",
        detail:
          "Buyer requires bidirectional binding verification, but gateway 402 receipt omitted planes.bidirectionalBinding and no independent DID source was configured.",
      });
    }

    if (gatewayBinding.subjectDid !== subjectDid || gatewayBinding.status !== "PASS") {
      return gatewayBinding;
    }

    if (effectivePayTo) {
      const boundInReceipt =
        gatewayBinding.expectedPayToAccount === effectivePayTo ||
        gatewayBinding.matchedAccounts.includes(effectivePayTo) ||
        gatewayBinding.reverseClaim?.agentWalletAccount === effectivePayTo ||
        gatewayBinding.reverseClaim?.ownerAccount === effectivePayTo;
      if (!boundInReceipt || !gatewayBinding.checks.payToAccountBound) {
        return makeSyntheticPayToFailBinding({
          subjectDid,
          network: request.concordium.network,
          expectedTokenAddress: request.concordium.tokenAddress,
          onChainOwnerAccount: initialReceipt.planes.concordium.ownerAccount,
          expectedPayToAccount: effectivePayTo,
          detail: `x402 challenge payTo '${effectivePayTo}' is not bound in gateway bidirectional binding proof for '${subjectDid}'.`,
          baseBinding: gatewayBinding,
        });
      }
    }

    return gatewayBinding;
  }

  public async invokeProtectedTool(
    request: AgentInvokeRequest,
  ): Promise<ProtectedInvokeOutcome> {
    const ksTargets: KillSwitchTargets = {
      subjectDid: request.identity.subjectDid,
      tokenAddress: request.concordium.tokenAddress,
    };

    // Guard 1: Buyer-side Counterparty Kill-Switch check BEFORE any network I/O or signature.
    if (this.killSwitch) {
      const preKs = this.killSwitch.assertAllowed(ksTargets);
      if (!preKs.allowed) {
        return {
          kind: "blocked_by_buyer_guard",
          guard: "kill_switch",
          status: 403,
          x402Challenged: false,
          paymentSignaturesCreated: 0,
          code: "KILL_SWITCH_TRIPPED",
          detail: preKs.blockedBy.detail,
          killSwitchState: preKs.blockedBy,
          receipt: null,
          receiptIntegrityValid: false,
        };
      }
    }

    const endpoint = `${this.gatewayBaseUrl}/v1/agent/invoke`;
    const serializedBody = JSON.stringify(request);
    const signaturesBefore = this.totalSignaturesCreated;

    // Phase 1: Unpaid pre-flight / challenge probe.
    const initialRes = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: serializedBody,
    });

    const initialBody = (await initialRes.json().catch(() => ({}))) as unknown;
    const initialReceipt = extractReceipt(initialBody);
    const initialIntegrity = initialReceipt
      ? verifyAuditReceiptIntegrity(initialReceipt)
      : false;

    if (initialRes.status !== 402) {
      // Non-PASS trust/policy/guard refusal (403) or malformed request (400):
      // Buyer NEVER signs a Concordium transaction (`paymentSignaturesCreated === 0`).
      if (this.killSwitch && this.autoTripKillSwitchOnFailure && initialReceipt) {
        this.killSwitch.inspectAndAutoTrip(
          {
            subjectDid: request.identity.subjectDid,
            tokenAddress: request.concordium.tokenAddress,
            expectedLei: request.identity.expectedOrganizationLei,
          },
          initialReceipt.planes,
        );
      }

      const problem: ProblemDetailsResponse =
        initialBody && typeof initialBody === "object" && "code" in initialBody
          ? (initialBody as ProblemDetailsResponse)
          : {
              type: "https://concordium.did.is/problems/unexpected-status",
              title: "Gateway rejected invocation before payment challenge",
              status: initialRes.status,
              code: `HTTP_${initialRes.status}`,
              detail: "Invocation did not enter x402 payment challenge.",
              handlerExecutions: 0,
              x402Challenged: false,
              ...(initialReceipt ? { receipt: initialReceipt } : {}),
            };

      return {
        kind: "denied_pre_payment",
        status: initialRes.status,
        x402Challenged: false,
        paymentSignaturesCreated: 0,
        problem,
        receipt: initialReceipt,
        receiptIntegrityValid: initialIntegrity,
      };
    }

    // Defense-in-depth: refuse to sign a payment if the gateway's 402 body receipt is missing,
    // tampered, or did not record a categorical `PASS` across verified planes!
    if (!initialReceipt || !initialIntegrity || initialReceipt.verdict !== "PASS") {
      throw new Error(
        "Refusing to sign Concordium x402 payment: HTTP 402 challenge did not include an intact PASS trust receipt.",
      );
    }

    const paymentRequired = this.x402Http.getPaymentRequiredResponse(
      (name) => initialRes.headers.get(name),
      initialBody,
    );

    const matchedRequirement =
      paymentRequired.accepts.find((item) => item.network === this.networkCaip2) ??
      paymentRequired.accepts[0];
    const demandedPayTo = matchedRequirement?.payTo?.trim() ?? "";

    // Guard 2: Re-check Kill-Switch right before signing in case an async webhook tripped mid-probe.
    if (this.killSwitch) {
      const midKs = this.killSwitch.assertAllowed(ksTargets);
      if (!midKs.allowed) {
        return {
          kind: "blocked_by_buyer_guard",
          guard: "kill_switch",
          status: 403,
          x402Challenged: true,
          paymentSignaturesCreated: 0,
          code: "KILL_SWITCH_TRIPPED",
          detail: midKs.blockedBy.detail,
          killSwitchState: midKs.blockedBy,
          paymentRequired,
          receipt: initialReceipt,
          receiptIntegrityValid: initialIntegrity,
        };
      }
    }

    // Guard 3: Buyer-side Bidirectional Binding (`did:web` <-> `CIS-8`/`CIS-8004` <-> `payTo`).
    const verifiedBinding = await this.verifyBuyerBidirectionalBinding({
      request,
      initialReceipt,
      demandedPayTo,
    });

    if (verifiedBinding && verifiedBinding.status !== "PASS") {
      if (this.killSwitch && this.autoTripKillSwitchOnFailure) {
        this.killSwitch.trip({
          targetKey: request.identity.subjectDid.trim(),
          subjectDid: request.identity.subjectDid.trim(),
          tokenAddress: request.concordium.tokenAddress,
          expectedLei: request.identity.expectedOrganizationLei,
          reasonCode: "BIDIRECTIONAL_BINDING_BROKEN",
          detail: verifiedBinding.detail,
        });
      }
      return {
        kind: "blocked_by_buyer_guard",
        guard: "bidirectional_binding",
        status: 403,
        x402Challenged: true,
        paymentSignaturesCreated: 0,
        code: verifiedBinding.errorCode ?? "BIDIRECTIONAL_BINDING_FAILED",
        detail: verifiedBinding.detail,
        bidirectionalBinding: verifiedBinding,
        paymentRequired,
        receipt: initialReceipt,
        receiptIntegrityValid: initialIntegrity,
      };
    }

    // Guard 4: Buyer-side Spend Policy Guard atomic budget authorization & reservation.
    let spendReservation: SpendReservationHandle | null = null;
    if (this.spendPolicyGuard && matchedRequirement) {
      const reqNetwork = matchedRequirement.network || this.networkCaip2;
      const reqAsset =
        matchedRequirement.asset && matchedRequirement.asset.trim().length > 0
          ? matchedRequirement.asset.trim()
          : "CCD";
      const reqFeePayer =
        typeof matchedRequirement.extra?.feePayer === "string"
          ? matchedRequirement.extra.feePayer
          : null;

      spendReservation = this.spendPolicyGuard.authorizeAndReserve({
        network: reqNetwork,
        asset: reqAsset,
        amountAtomic: matchedRequirement.amount,
        payTo: demandedPayTo,
        feePayer: reqFeePayer,
        referenceId: initialReceipt.receiptSha256,
      });

      if (!spendReservation.decision.allowed) {
        return {
          kind: "blocked_by_buyer_guard",
          guard: "spend_policy",
          status: 403,
          x402Challenged: true,
          paymentSignaturesCreated: 0,
          code: spendReservation.decision.violationCode ?? "SPEND_POLICY_DENIED",
          detail: spendReservation.decision.detail,
          spendDecision: spendReservation.decision,
          ...(verifiedBinding ? { bidirectionalBinding: verifiedBinding } : {}),
          paymentRequired,
          receipt: initialReceipt,
          receiptIntegrityValid: initialIntegrity,
        };
      }
    }

    try {
      const paymentPayload = await this.x402Http.createPaymentPayload(paymentRequired);
      const paymentHeaders = this.x402Http.encodePaymentSignatureHeader(paymentPayload);
      const signaturesUsed = this.totalSignaturesCreated - signaturesBefore;

      // Phase 2: Retry with sponsored V1 transaction signature.
      const paidRes = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...paymentHeaders,
        },
        body: serializedBody,
      });

      const paidBody = (await paidRes.json().catch(() => ({}))) as unknown;
      const paidReceipt = extractReceipt(paidBody);
      const paidIntegrity = paidReceipt ? verifyAuditReceiptIntegrity(paidReceipt) : false;

      if (paidRes.status === 200) {
        const settleResponse = this.x402Http.getPaymentSettleResponse((name) =>
          paidRes.headers.get(name),
        );
        if (!paidReceipt || !paidIntegrity) {
          spendReservation?.release();
          throw new Error(
            "Settled HTTP 200 response failed client-side RFC 8785 JCS AuditReceipt SHA-256 verification.",
          );
        }
        if (settleResponse.success) {
          spendReservation?.commit(settleResponse.transaction || null);
        } else {
          spendReservation?.release();
        }
        const typedBody = paidBody as {
          handlerExecutions?: number;
          result?: unknown;
        };
        return {
          kind: "settled",
          status: 200,
          x402Challenged: true,
          paymentSignaturesCreated: signaturesUsed,
          paymentRequired,
          paymentPayload,
          settleResponse,
          handlerExecutions:
            typeof typedBody.handlerExecutions === "number"
              ? typedBody.handlerExecutions
              : paidReceipt.execution.handlerExecutions,
          result: typedBody.result,
          receipt: paidReceipt,
          receiptIntegrityValid: paidIntegrity,
          ...(spendReservation ? { spendDecision: spendReservation.decision } : {}),
          ...(verifiedBinding ? { bidirectionalBinding: verifiedBinding } : {}),
        };
      }

      spendReservation?.release();

      let settleResponse: SettleResponse | undefined;
      try {
        if (paidRes.headers.get("payment-response") || paidRes.headers.get("x-payment-response")) {
          settleResponse = this.x402Http.getPaymentSettleResponse((name) =>
            paidRes.headers.get(name),
          );
        }
      } catch {
        settleResponse = undefined;
      }

      return {
        kind: "payment_rejected_or_unsettled",
        status: paidRes.status,
        x402Challenged: true,
        paymentSignaturesCreated: signaturesUsed,
        paymentRequired,
        ...(settleResponse ? { settleResponse } : {}),
        rawBody: paidBody,
        receipt: paidReceipt,
        receiptIntegrityValid: paidIntegrity,
      };
    } catch (err) {
      spendReservation?.release();
      throw err;
    }
  }
}
