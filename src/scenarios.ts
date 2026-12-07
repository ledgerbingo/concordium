import { createHash, generateKeyPairSync } from "node:crypto";
import {
  AccountAddress,
  CcdAmount,
  SequenceNumber,
  Transaction,
  TransactionExpiry,
  buildBasicAccountSigner,
  type AccountInfo,
} from "@concordium/web-sdk";
import {
  canonicalJson,
  type EnrichedResolution,
  type LinkedAccountEvidence,
  type PolicyResponse,
  type ToolAuthorization,
} from "@didis/client";
import type {
  ClientConcordiumSigner,
  FacilitatorConcordiumSigner,
  SignableV1Transaction,
} from "@x402/concordium";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import type { Network } from "@x402/core/types";
import {
  CONCORDIUM_BADGE_EXTENSION_URI,
  CONCORDIUM_CHAIN_PROFILES,
} from "./constants.js";
import {
  PUBLIC_LEI_CREDENTIALS,
  SANDBOX_ACTIVE_LEI,
  SANDBOX_LAPSED_LEI,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SUBJECT_DID,
} from "./public-lei-fixtures.js";
import type { AgentInvokeRequest, BidirectionalBindingTrustInput } from "./types.js";

export const SANDBOX_TOKEN_ADDRESS = "JyP9TtQC3HCNrTYR3sc2T";
export const SANDBOX_SPONSOR_ACCOUNT =
  "3dt3UMPzRASZndjmKpSWgCP2HhmoxZrgs8FDPtZjNHZzj13hhB";
export const SANDBOX_PAYER_ACCOUNT =
  "4DDvjwdcLmTy1Ar9FCKKPMiABrS261TvyXJGr4n4ypuuogXeFF";
export const SANDBOX_PAY_TO_ACCOUNT = AccountAddress.toBase58(
  AccountAddress.fromBuffer(new Uint8Array(32).fill(7).buffer),
);
export const SANDBOX_OPERATOR_ROOT_DID = "did:web:did.is";
export const SANDBOX_AGENT_DID = SANDBOX_SUBJECT_DID;
export const SANDBOX_CARD_URL = "https://concordium.did.is/fixtures/agent-card.json";
export const SANDBOX_TOOL_NAME = "treasury_quote_fx";
export const SANDBOX_TOOL_CAPABILITY = "treasury:quote_fx";

export const SANDBOX_TOOL_DEFINITION = {
  name: SANDBOX_TOOL_NAME,
  description: "Return deterministic institutional FX quote under verified LEI counterparty.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["pair", "notionalUsd"],
    properties: {
      pair: { type: "string" },
      notionalUsd: { type: "number" },
    },
  },
} as const;

export const SANDBOX_TOOL_PIN_SHA256 = createHash("sha256")
  .update(Buffer.from(canonicalJson(SANDBOX_TOOL_DEFINITION), "utf8"))
  .digest("hex");

export function buildConformantSandboxAgentCard(params?: {
  network?: "testnet" | "mainnet";
  tokenAddress?: string;
  ownerAccount?: string;
  descriptionSuffix?: string;
  subjectDid?: string;
  alsoKnownAs?: string[];
  agentWalletAccount?: string;
}): { json: Record<string, unknown>; rawBytes: Uint8Array; sha256Hex: string } {
  const network = params?.network ?? "testnet";
  const profile = CONCORDIUM_CHAIN_PROFILES[network];
  const tokenAddress = params?.tokenAddress ?? SANDBOX_TOKEN_ADDRESS;
  const ownerAccount = params?.ownerAccount ?? SANDBOX_SPONSOR_ACCOUNT;
  const badgeParams: Record<string, unknown> = {
    tokenAddress: `${profile.caip2}/cis-2:${tokenAddress}`,
    owner: {
      account: `${profile.caip2}:${ownerAccount}`,
    },
    ...(params?.agentWalletAccount
      ? { agentWallet: `${profile.caip2}:${params.agentWalletAccount}` }
      : {}),
    ...(params?.subjectDid ? { subjectDid: params.subjectDid } : {}),
    ...(params?.alsoKnownAs ? { alsoKnownAs: params.alsoKnownAs } : {}),
    contracts: {
      cis8004: profile.cis8004Caip,
      cis8: profile.cis8Caip,
    },
  };
  const json: Record<string, unknown> = {
    name: "DID.is Institutional FX Counterparty Agent",
    description:
      `Concordium CIS-8004 registered institutional FX quoting agent${params?.descriptionSuffix ?? ""}`,
    url: "https://concordium.did.is/v1/agent/invoke",
    version: "0.1.0",
    capabilities: {
      streaming: false,
      extensions: [
        {
          uri: CONCORDIUM_BADGE_EXTENSION_URI,
          required: true,
          params: badgeParams,
        },
      ],
    },
  };
  const rawText = JSON.stringify(json, null, 2);
  const rawBytes = new Uint8Array(Buffer.from(rawText, "utf8"));
  const sha256Hex = createHash("sha256").update(rawBytes).digest("hex");
  return { json, rawBytes, sha256Hex };
}

export interface DeterministicConcordiumHarness {
  readonly payerAddress: string;
  readonly sponsorAddress: string;
  readonly payToAddress: string;
  readonly networkCaip2: Network;
  readonly payerSigner: ClientConcordiumSigner;
  readonly facilitatorSigner: FacilitatorConcordiumSigner;
  readonly settlementCount: () => number;
  buildPaymentSignatureHeader(opts?: {
    amountMicroCcd?: bigint;
    payTo?: string;
    sponsor?: string;
    expiryEpochSeconds?: number;
    nonce?: number;
  }): Promise<string>;
}

/**
 * Creates a deterministic, cryptographically real Ed25519 Concordium V1 sponsored-transaction
 * harness using `@concordium/web-sdk` (`Transaction.transfer`, `Transaction.sign`,
 * `Transaction.verifySignature`, `Transaction.sponsor`, `Transaction.finalize`,
 * `Transaction.getAccountTransactionHash`) with zero network calls.
 */
export function createDeterministicConcordiumHarness(params?: {
  network?: "testnet" | "mainnet";
  payerAddress?: string;
  sponsorAddress?: string;
  payToAddress?: string;
  payerBalanceMicroCcd?: bigint;
  payerNonce?: number;
}): DeterministicConcordiumHarness {
  const network = params?.network ?? "testnet";
  const networkCaip2 = CONCORDIUM_CHAIN_PROFILES[network].caip2 as Network;
  const payerAddress = params?.payerAddress ?? SANDBOX_PAYER_ACCOUNT;
  const sponsorAddress = params?.sponsorAddress ?? SANDBOX_SPONSOR_ACCOUNT;
  const payToAddress = params?.payToAddress ?? SANDBOX_PAY_TO_ACCOUNT;
  const payerBalanceMicroCcd = params?.payerBalanceMicroCcd ?? 25_000_000n;
  const payerNonce = params?.payerNonce ?? 1;

  const senderKeys = generateKeyPairSync("ed25519");
  const senderPubHex = senderKeys.publicKey
    .export({ format: "der", type: "spki" })
    .subarray(-32)
    .toString("hex");
  const senderPrivHex = senderKeys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .subarray(-32)
    .toString("hex");

  const sponsorKeys = generateKeyPairSync("ed25519");
  const sponsorPrivHex = sponsorKeys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .subarray(-32)
    .toString("hex");

  const senderAccountSigner = buildBasicAccountSigner(senderPrivHex);
  const sponsorAccountSigner = buildBasicAccountSigner(sponsorPrivHex);

  let settledTransactions = 0;
  let currentPayerNonce = payerNonce;
  const submittedRecipients = new Map<string, string>();

  const facilitatorSigner: FacilitatorConcordiumSigner = {
    getAddress() {
      return sponsorAddress;
    },
    getNetwork() {
      return networkCaip2;
    },
    async getAccountInfo(): Promise<AccountInfo> {
      return {
        accountThreshold: 1,
        accountCredentials: {
          0: {
            value: {
              contents: {
                credentialPublicKeys: {
                  threshold: 1,
                  keys: {
                    0: { schemeId: "Ed25519", verifyKey: senderPubHex },
                  },
                },
              },
            },
          },
        },
        accountAmount: CcdAmount.fromMicroCcd(payerBalanceMicroCcd),
        accountNonce: BigInt(currentPayerNonce),
      } as unknown as AccountInfo;
    },
    async addSponsorSignature(tx: SignableV1Transaction) {
      const parsed = Transaction.signableFromJSON(
        tx as unknown as Parameters<typeof Transaction.signableFromJSON>[0],
      );
      if (parsed.version !== 1) {
        throw new Error(`Expected V1 sponsored transaction, got version ${parsed.version}`);
      }
      const sponsored = await Transaction.sponsor(parsed, sponsorAccountSigner);
      return Transaction.toJSON(sponsored);
    },
    async submitTransaction(signedTxJson) {
      settledTransactions += 1;
      currentPayerNonce += 1;
      const finalized = Transaction.finalize(
        Transaction.signableFromJSON(signedTxJson),
      );
      const hashBytes = Transaction.getAccountTransactionHash(finalized);
      const txHash = Buffer.from(hashBytes).toString("hex");
      const rawPayload = (signedTxJson as unknown as { payload?: { toAddress?: string } }).payload;
      submittedRecipients.set(txHash, rawPayload?.toAddress ?? payToAddress);
      return txHash;
    },
    async waitForFinalization(txHash: string) {
      return {
        txHash,
        status: "finalized",
        sender: payerAddress,
        recipient: submittedRecipients.get(txHash) ?? payToAddress,
        amount: "100000",
        asset: "CCD",
      };
    },
    async getTokenBalance() {
      return 10_000_000n;
    },
    async getTokenDecimals() {
      return 6;
    },
  };

  return {
    payerAddress,
    sponsorAddress,
    payToAddress,
    networkCaip2,
    payerSigner: {
      accountAddress: AccountAddress.fromBase58(payerAddress),
      signer: senderAccountSigner,
    },
    facilitatorSigner,
    settlementCount: () => settledTransactions,
    async buildPaymentSignatureHeader(opts) {
      const amountMicroCcd = opts?.amountMicroCcd ?? 100_000n;
      const targetPayTo = opts?.payTo ?? payToAddress;
      const targetSponsor = opts?.sponsor ?? sponsorAddress;
      const expirySeconds =
        opts?.expiryEpochSeconds ?? Math.floor(Date.now() / 1000) + 120;
      const nonce = opts?.nonce ?? currentPayerNonce;

      const signable = Transaction.transfer({
        toAddress: AccountAddress.fromBase58(targetPayTo),
        amount: CcdAmount.fromMicroCcd(amountMicroCcd),
      })
        .addMetadata({
          sender: AccountAddress.fromBase58(payerAddress),
          nonce: SequenceNumber.create(nonce),
          expiry: TransactionExpiry.fromEpochSeconds(expirySeconds),
        })
        .addSponsor(AccountAddress.fromBase58(targetSponsor))
        .build();

      const signed = await Transaction.sign(signable, senderAccountSigner);
      const signedTransaction = JSON.parse(
        JSON.stringify(Transaction.toJSON(signed), (_k, v) =>
          typeof v === "bigint" ? Number(v) : v,
        ),
      ) as SignableV1Transaction;

      return encodePaymentSignatureHeader({
        x402Version: 2,
        accepted: {
          scheme: "exact",
          network: networkCaip2,
          asset: "CCD",
          amount: "100000",
          payTo: payToAddress,
          maxTimeoutSeconds: 300,
          extra: {
            feePayer: sponsorAddress,
          },
        },
        payload: {
          signedTransaction,
        },
      });
    },
  };
}

/**
 * Deterministic local mock of `DidisClient` (`evaluatePolicy` + `verifyTool`) that mirrors
 * the exact public `DID.is` `/v1/policies/evaluate` and `/v1/delegations/verify-tool`
 * contracts for offline clean-tree tests (`V01`–`V12`).
 */
export function buildConformantSandboxDidDocument(params?: {
  subjectDid?: string;
  network?: "testnet" | "mainnet";
  ownerAccount?: string;
  payToAccount?: string;
  tokenAddress?: string;
  alsoKnownAsOverride?: string[];
}): Record<string, unknown> {
  const subjectDid = params?.subjectDid ?? SANDBOX_SUBJECT_DID;
  const network = params?.network ?? "testnet";
  const profile = CONCORDIUM_CHAIN_PROFILES[network];
  const ownerAccount = params?.ownerAccount ?? SANDBOX_SPONSOR_ACCOUNT;
  const payToAccount = params?.payToAccount ?? SANDBOX_PAY_TO_ACCOUNT;
  const tokenAddress = params?.tokenAddress ?? SANDBOX_TOKEN_ADDRESS;

  return {
    "@context": ["https://www.w3.org/ns/did/v1"],
    id: subjectDid,
    alsoKnownAs: params?.alsoKnownAsOverride ?? [
      `did:ccd:${network}:acc:${ownerAccount}`,
      `${profile.caip2}:${payToAccount}`,
      `${profile.caip2}/cis-2:${tokenAddress}`,
    ],
    service: [
      {
        id: `${subjectDid}#concordium-agent`,
        type: "ConcordiumCis8004Agent",
        serviceEndpoint: "https://concordium.did.is/v1/agent/invoke",
      },
    ],
  };
}

export function createDeterministicDidisMock(opts?: {
  allowDelegation?: boolean;
  delegationExpiresIso?: string;
  didDocument?: Record<string, unknown> | null;
  deactivatedDid?: boolean;
  linkedAccounts?: LinkedAccountEvidence[];
  failResolveWithError?: string;
}) {
  const allowDelegation = opts?.allowDelegation ?? true;

  return {
    async evaluatePolicy(
      did: string,
      policy: { name?: string; rules: { didResolution?: string; organizationLei?: string } },
      credential?: unknown,
      evalOpts?: { trustedIssuerCertificates?: string[] },
    ): Promise<PolicyResponse> {
      const expectedLei = policy.rules.organizationLei ?? SANDBOX_ACTIVE_LEI;
      const hasSandboxRoot = Boolean(
        evalOpts?.trustedIssuerCertificates?.some((pem) =>
          pem.includes("MIIBYjCCARSgAwIBAgIBAT"),
        ),
      );

      if (credential === PUBLIC_LEI_CREDENTIALS["lei-confirmed"]) {
        if (hasSandboxRoot && expectedLei === SANDBOX_ACTIVE_LEI) {
          return {
            evaluation: {
              did,
              policyName: policy.name ?? "concordium-trusted-agent-lei-gate",
              status: "PASS",
              headline: "All policy rules satisfied.",
              evaluations: [
                { rule: "didResolution", status: "PASS", message: "DID resolved." },
                {
                  rule: "organizationLei",
                  status: "PASS",
                  message: `LEI ${SANDBOX_ACTIVE_LEI} verified via caller-anchored X.509 certificate.`,
                },
              ],
            },
            credential: {
              issuerTrust: {
                anchor: "X509_CERTIFICATE",
                result: "CALLER_ANCHORED",
                chain: [
                  {
                    sha256:
                      "7444e78673567210eef16bb0a6e0dddf4571532c1c3b029989ddce3cd8200473",
                  },
                ],
                organization: {
                  lei: SANDBOX_ACTIVE_LEI,
                  carrier: "ISO_17442_2_EXTENSION",
                  status: "CONFIRMED",
                  snapshotStatus: "MATCHED",
                  entityStatus: "ACTIVE",
                  registrationStatus: "ISSUED",
                  sourceAsOf: "2026-11-16T16:00:00Z",
                  detail: "Anchored ISO 17442-2 X.509 LEI confirmed against active GLEIF snapshot.",
                },
              },
            },
          } as unknown as PolicyResponse;
        }
        return {
          evaluation: {
            did,
            policyName: policy.name ?? "concordium-trusted-agent-lei-gate",
            status: "INDETERMINATE",
            headline: "X.509 certificate chain is unanchored.",
            evaluations: [
              { rule: "didResolution", status: "PASS", message: "DID resolved." },
              {
                rule: "organizationLei",
                status: "INDETERMINATE",
                message: "X.509 x5c chain is not anchored to caller trustedIssuerCertificates.",
              },
            ],
          },
          credential: {
            issuerTrust: {
              anchor: "X509_CERTIFICATE",
              result: "UNANCHORED",
              organization: {
                lei: SANDBOX_ACTIVE_LEI,
                carrier: "ISO_17442_2_EXTENSION",
                status: "UNANCHORED",
                snapshotStatus: "MATCHED",
                entityStatus: "ACTIVE",
                registrationStatus: "ISSUED",
                sourceAsOf: "2026-11-16T16:00:00Z",
                detail: "Certificate chain not anchored to operator trustedIssuerCertificates.",
              },
            },
          },
        } as unknown as PolicyResponse;
      }

      if (credential === PUBLIC_LEI_CREDENTIALS["rogue-ca-unanchored"]) {
        return {
          evaluation: {
            did,
            policyName: policy.name ?? "concordium-trusted-agent-lei-gate",
            status: "INDETERMINATE",
            headline: "Rogue CA x5c chain is unanchored.",
            evaluations: [
              { rule: "didResolution", status: "PASS", message: "DID resolved." },
              {
                rule: "organizationLei",
                status: "INDETERMINATE",
                message: "Rogue CA certificate is not in operator trustedIssuerCertificates.",
              },
            ],
          },
          credential: {
            issuerTrust: {
              anchor: "X509_CERTIFICATE",
              result: "UNANCHORED",
              organization: {
                lei: SANDBOX_ACTIVE_LEI,
                carrier: "ISO_17442_2_EXTENSION",
                status: "UNANCHORED",
                snapshotStatus: "MATCHED",
                entityStatus: "ACTIVE",
                registrationStatus: "ISSUED",
                sourceAsOf: "2026-11-16T16:00:00Z",
                detail: "Unanchored X.509 root CA.",
              },
            },
          },
        } as unknown as PolicyResponse;
      }

      if (credential === PUBLIC_LEI_CREDENTIALS["lei-lapsed"]) {
        return {
          evaluation: {
            did,
            policyName: policy.name ?? "concordium-trusted-agent-lei-gate",
            status: "FAIL",
            headline: "GLEIF registration status is LAPSED.",
            evaluations: [
              { rule: "didResolution", status: "PASS", message: "DID resolved." },
              {
                rule: "organizationLei",
                status: "FAIL",
                message: `LEI ${SANDBOX_LAPSED_LEI} registrationStatus is LAPSED (INACTIVE).`,
              },
            ],
          },
          credential: {
            issuerTrust: {
              anchor: "X509_CERTIFICATE",
              result: hasSandboxRoot ? "CALLER_ANCHORED" : "UNANCHORED",
              organization: {
                lei: SANDBOX_LAPSED_LEI,
                carrier: "ETSI_ORG_IDENTIFIER",
                status: "INACTIVE",
                snapshotStatus: "MATCHED",
                entityStatus: "ACTIVE",
                registrationStatus: "LAPSED",
                sourceAsOf: "2026-11-16T16:00:00Z",
                detail: "GLEIF registrationStatus is LAPSED.",
              },
            },
          },
        } as unknown as PolicyResponse;
      }

      // Plain JSON claim-spoof or unbound W3C VC -> INDETERMINATE (no X.509 LEI carrier)
      return {
        evaluation: {
          did,
          policyName: policy.name ?? "concordium-trusted-agent-lei-gate",
          status: "INDETERMINATE",
          headline: "Credential has no anchored X.509 LEI carrier.",
          evaluations: [
            { rule: "didResolution", status: "PASS", message: "DID resolved." },
            {
              rule: "organizationLei",
              status: "INDETERMINATE",
              message:
                "Plain JSON string claims without an anchored X.509 LEI carrier are never accepted.",
            },
          ],
        },
        credential: {
          issuerTrust: {
            anchor: "DID_DOCUMENT",
            result: "SELF_ASSERTED",
          },
        },
      } as unknown as PolicyResponse;
    },

    async verifyTool(
      agent: string,
      tool: string,
      root?: string,
    ): Promise<ToolAuthorization> {
      const allowed =
        allowDelegation &&
        agent === SANDBOX_AGENT_DID &&
        root === SANDBOX_OPERATOR_ROOT_DID &&
        tool === SANDBOX_TOOL_CAPABILITY;
      return {
        agent,
        tool,
        decision: allowed ? "ALLOW" : "DENY",
        authorized: allowed,
        ...(root !== undefined ? { root } : {}),
        ...(allowed ? { matchedCapability: tool } : {}),
        reason: allowed
          ? "Delegation verified under operator root."
          : "No active delegation grants requested capability.",
        ...(opts?.delegationExpiresIso ? { expires: opts.delegationExpiresIso } : {}),
      };
    },

    async resolve(did: string): Promise<EnrichedResolution> {
      if (opts?.failResolveWithError) {
        throw new Error(opts.failResolveWithError);
      }
      const doc =
        opts?.didDocument !== undefined
          ? opts.didDocument
          : buildConformantSandboxDidDocument({ subjectDid: did });
      return {
        didDocument: (doc ?? { id: did }) as Record<string, unknown>,
        didResolutionMetadata: {},
        didDocumentMetadata: opts?.deactivatedDid ? { deactivated: true } : {},
        verdict: {
          outcome: opts?.deactivatedDid ? "DEACTIVATED" : "VERIFIED",
          headline: opts?.deactivatedDid ? "DID deactivated." : "DID verified.",
        },
        evidence: {
          linkedAccounts: opts?.linkedAccounts ?? [],
        },
      } as unknown as EnrichedResolution;
    },
  };
}

export function buildBaselineInvokeRequest(overrides?: {
  evaluationMode?: "LIVE_CURRENT_TIME" | "HISTORICAL_REPLAY";
  capturedAt?: string | null;
  tokenAddress?: string;
  expectedOwnerAccount?: string;
  didCcd?: string;
  subjectDid?: string;
  expectedOrganizationLei?: string;
  credential?: unknown;
  approvalDeadline?: string;
  bidirectionalBinding?: BidirectionalBindingTrustInput;
}): AgentInvokeRequest {
  return {
    evaluationMode: overrides?.evaluationMode ?? "LIVE_CURRENT_TIME",
    capturedAt: overrides?.capturedAt ?? null,
    concordium: {
      network: "testnet",
      tokenAddress: overrides?.tokenAddress ?? SANDBOX_TOKEN_ADDRESS,
      expectedOwnerAccount: overrides?.expectedOwnerAccount ?? SANDBOX_SPONSOR_ACCOUNT,
      didCcd:
        overrides?.didCcd ?? `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
    },
    identity: {
      subjectDid: overrides?.subjectDid ?? SANDBOX_SUBJECT_DID,
      expectedOrganizationLei: overrides?.expectedOrganizationLei ?? SANDBOX_ACTIVE_LEI,
      credential: overrides?.credential ?? PUBLIC_LEI_CREDENTIALS["lei-confirmed"],
    },
    toolCall: {
      tool: SANDBOX_TOOL_NAME,
      capability: SANDBOX_TOOL_CAPABILITY,
      approvalDeadline:
        overrides?.approvalDeadline ??
        new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      arguments: {
        pair: "EUR/USD",
        notionalUsd: 250000,
      },
    },
    ...(overrides?.bidirectionalBinding !== undefined
      ? { bidirectionalBinding: overrides.bidirectionalBinding }
      : {}),
  };
}

export { SANDBOX_ROOT_CA_PEM };
