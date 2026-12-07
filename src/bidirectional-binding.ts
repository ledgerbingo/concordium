import type { DidisClient, EnrichedResolution, LinkedAccountEvidence } from "@didis/client";
import { parseDidCcdAccount } from "./concordium-plane.js";
import {
  CONCORDIUM_ADDRESS_REGEX,
  CONCORDIUM_BADGE_EXTENSION_URI,
  CONCORDIUM_CHAIN_PROFILES,
  type ConcordiumNetworkName,
} from "./constants.js";
import type { CategoricalVerdict } from "./types.js";

export const BIDIRECTIONAL_BINDING_SCHEMA_VERSION = "concordium-didis-binding/v1" as const;

export type BidirectionalBindingErrorCode =
  | "INVALID_SUBJECT_DID"
  | "DID_RESOLUTION_FAILED"
  | "DID_DEACTIVATED"
  | "NETWORK_MISMATCH"
  | "FORWARD_DID_TO_CONCORDIUM_UNDECLARED"
  | "AGENT_CARD_BADGE_INVALID"
  | "CIS8004_CONTRACT_MISMATCH"
  | "CIS8_CONTRACT_MISMATCH"
  | "ON_CHAIN_OWNER_MISMATCH"
  | "REVERSE_CONCORDIUM_TO_DID_UNCONFIRMED"
  | "PAYTO_ACCOUNT_UNBOUND";

export interface ForwardConcordiumClaim {
  source: "did:alsoKnownAs" | "did:service" | "didis:linkedAccount";
  raw: string;
  kind: "did:ccd" | "caip10" | "caip19" | "serviceEndpoint";
  network: ConcordiumNetworkName | null;
  accountAddress?: string;
  tokenAddress?: string;
  endpointUrl?: string;
}

export interface ReverseDidClaim {
  subjectDid: string | null;
  alsoKnownAs: string[];
  ownerAccount: string | null;
  agentWalletAccount: string | null;
  tokenAddress: string | null;
  cis8004Contract: string | null;
  cis8Contract: string | null;
}

export interface BidirectionalBindingChecks {
  didResolved: boolean;
  forwardClaimDeclared: boolean;
  badgeContractsConformant: boolean;
  onChainOwnerMatched: boolean;
  reverseDidMatched: boolean;
  accountIntersectionMatched: boolean;
  payToAccountBound: boolean;
}

export interface BidirectionalBindingResult {
  schema: typeof BIDIRECTIONAL_BINDING_SCHEMA_VERSION;
  status: CategoricalVerdict;
  errorCode: BidirectionalBindingErrorCode | null;
  subjectDid: string;
  network: ConcordiumNetworkName;
  networkCaip2: string;
  expectedTokenAddress: string | null;
  onChainOwnerAccount: string | null;
  expectedPayToAccount: string | null;
  forwardClaims: ForwardConcordiumClaim[];
  reverseClaim: ReverseDidClaim | null;
  matchedAccounts: string[];
  matchedTokenAddress: string | null;
  checks: BidirectionalBindingChecks;
  detail: string;
  evaluatedAt: string;
}

export interface EvaluateBidirectionalBindingInput {
  subjectDid: string;
  network: ConcordiumNetworkName;
  expectedTokenAddress?: string | null;
  onChainOwnerAccount?: string | null;
  expectedPayToAccount?: string | null;
  didDocument?: Record<string, unknown> | null;
  enrichedResolution?: EnrichedResolution | null;
  didisClient?: Pick<DidisClient, "resolve">;
  agentCard?: unknown;
  evaluatedAt?: string;
}

const DID_SYNTAX_REGEX = /^did:[a-z0-9]+:\S+$/;

function resolveChainFromCaip2Prefix(caip2: string): ConcordiumNetworkName | null {
  const normalized = caip2.trim().toLowerCase();
  const mainnetPrefix = CONCORDIUM_CHAIN_PROFILES.mainnet.caip2.toLowerCase();
  const testnetPrefix = CONCORDIUM_CHAIN_PROFILES.testnet.caip2.toLowerCase();
  if (
    normalized === mainnetPrefix ||
    (normalized.startsWith("ccd:") &&
      normalized.slice(4).startsWith(mainnetPrefix.slice(4))) ||
    (mainnetPrefix.slice(4).startsWith(normalized.slice(4)) && normalized.length >= 36)
  ) {
    return "mainnet";
  }
  if (
    normalized === testnetPrefix ||
    (normalized.startsWith("ccd:") &&
      normalized.slice(4).startsWith(testnetPrefix.slice(4))) ||
    (testnetPrefix.slice(4).startsWith(normalized.slice(4)) && normalized.length >= 36)
  ) {
    return "testnet";
  }
  return null;
}

/**
 * Parses a CAIP-10 Concordium account identifier (`ccd:<32|64-hex>:<base58check>`).
 */
export function parseConcordiumCaip10Account(value: string): {
  network: ConcordiumNetworkName | null;
  caip2: string;
  accountAddress: string;
} | null {
  const trimmed = value.trim();
  const match = /^(ccd:[0-9a-fA-F]{32,64}):([1-9A-HJ-NP-Za-km-z]{45,55})$/.exec(trimmed);
  if (!match) return null;
  const caip2 = match[1] ?? "";
  const accountAddress = match[2] ?? "";
  if (!CONCORDIUM_ADDRESS_REGEX.test(accountAddress)) return null;
  return {
    network: resolveChainFromCaip2Prefix(caip2),
    caip2,
    accountAddress,
  };
}

/**
 * Parses a CAIP-19 Concordium CIS-2 token identifier (`ccd:<32|64-hex>/cis-2:<tokenAddress>`).
 */
export function parseConcordiumCaip19Token(value: string): {
  network: ConcordiumNetworkName | null;
  caip2: string;
  tokenAddress: string;
} | null {
  const trimmed = value.trim();
  const match = /^(ccd:[0-9a-fA-F]{32,64})\/cis-2:([1-9A-HJ-NP-Za-km-z]{10,64})$/.exec(trimmed);
  if (!match) return null;
  const caip2 = match[1] ?? "";
  const tokenAddress = match[2] ?? "";
  return {
    network: resolveChainFromCaip2Prefix(caip2),
    caip2,
    tokenAddress,
  };
}

function parseConcordiumContractCaip(
  value: string,
  expectedProfileCaip: string,
): boolean {
  const trimmed = value.trim();
  if (trimmed === expectedProfileCaip) return true;
  const contractMatch = /^(ccd:[0-9a-fA-F]{32,64}):(\d+\.\d+)$/.exec(trimmed);
  const expectedMatch = /^(ccd:[0-9a-fA-F]{32,64}):(\d+\.\d+)$/.exec(expectedProfileCaip);
  if (!contractMatch || !expectedMatch) return false;
  if (contractMatch[2] !== expectedMatch[2]) return false;
  const aChain = resolveChainFromCaip2Prefix(contractMatch[1] ?? "");
  const bChain = resolveChainFromCaip2Prefix(expectedMatch[1] ?? "");
  return aChain !== null && aChain === bChain;
}

function extractClaimFromAliasString(
  raw: string,
  source: "did:alsoKnownAs" | "didis:linkedAccount",
): ForwardConcordiumClaim | null {
  const trimmed = raw.trim();
  const didCcd = parseDidCcdAccount(trimmed);
  if (didCcd) {
    return {
      source,
      raw: trimmed,
      kind: "did:ccd",
      network: didCcd.network,
      accountAddress: didCcd.accountAddress,
    };
  }

  const caip19 = parseConcordiumCaip19Token(trimmed);
  if (caip19) {
    return {
      source,
      raw: trimmed,
      kind: "caip19",
      network: caip19.network,
      tokenAddress: caip19.tokenAddress,
    };
  }

  const caip10 = parseConcordiumCaip10Account(trimmed);
  if (caip10) {
    return {
      source,
      raw: trimmed,
      kind: "caip10",
      network: caip10.network,
      accountAddress: caip10.accountAddress,
    };
  }

  return null;
}

function extractForwardClaims(
  didDoc: Record<string, unknown>,
  linkedAccounts?: readonly LinkedAccountEvidence[],
): ForwardConcordiumClaim[] {
  const claims: ForwardConcordiumClaim[] = [];
  const seen = new Set<string>();

  const pushUnique = (claim: ForwardConcordiumClaim): void => {
    const key = `${claim.kind}|${claim.network ?? "?"}|${claim.accountAddress ?? ""}|${claim.tokenAddress ?? ""}|${claim.endpointUrl ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      claims.push(claim);
    }
  };

  const aka = Array.isArray(didDoc.alsoKnownAs) ? didDoc.alsoKnownAs : [];
  for (const item of aka) {
    if (typeof item === "string") {
      const parsed = extractClaimFromAliasString(item, "did:alsoKnownAs");
      if (parsed) pushUnique(parsed);
    }
  }

  if (Array.isArray(linkedAccounts)) {
    for (const linked of linkedAccounts) {
      if (linked && typeof linked.value === "string") {
        const parsed = extractClaimFromAliasString(linked.value, "didis:linkedAccount");
        if (parsed) pushUnique(parsed);
      }
    }
  }

  const services = Array.isArray(didDoc.service) ? didDoc.service : [];
  for (const svc of services) {
    if (!svc || typeof svc !== "object" || Array.isArray(svc)) continue;
    const record = svc as Record<string, unknown>;
    const svcType = record.type;
    const typeList = Array.isArray(svcType)
      ? svcType.filter((t): t is string => typeof t === "string")
      : typeof svcType === "string"
        ? [svcType]
        : [];
    const isConcordiumOrAgentService = typeList.some((t) =>
      /concordium|cis8004|cis-8004|a2a|agent/i.test(t),
    );
    const endpoint = record.serviceEndpoint;
    if (typeof endpoint === "string") {
      const aliasClaim = extractClaimFromAliasString(endpoint, "did:alsoKnownAs");
      if (aliasClaim) {
        pushUnique({ ...aliasClaim, source: "did:service" });
      } else if (isConcordiumOrAgentService && /^https?:\/\/\S+$/i.test(endpoint.trim())) {
        pushUnique({
          source: "did:service",
          raw: endpoint.trim(),
          kind: "serviceEndpoint",
          network: null,
          endpointUrl: endpoint.trim(),
        });
      }
    } else if (endpoint && typeof endpoint === "object" && !Array.isArray(endpoint)) {
      const epObj = endpoint as Record<string, unknown>;
      for (const candidateKey of ["didCcd", "account", "agentWallet", "tokenAddress"]) {
        const val = epObj[candidateKey];
        if (typeof val === "string") {
          const parsed = extractClaimFromAliasString(val, "did:alsoKnownAs");
          if (parsed) {
            pushUnique({ ...parsed, source: "did:service" });
          }
        }
      }
      if (typeof epObj.uri === "string" && /^https?:\/\/\S+$/i.test(epObj.uri.trim())) {
        pushUnique({
          source: "did:service",
          raw: epObj.uri.trim(),
          kind: "serviceEndpoint",
          network: null,
          endpointUrl: epObj.uri.trim(),
        });
      }
    }
  }

  return claims;
}

function extractReverseClaimFromAgentCard(
  agentCard: unknown,
): {
  claim: ReverseDidClaim | null;
  cardUrl: string | null;
  networkMismatch: boolean;
  expectedChainSeen: ConcordiumNetworkName | null;
} {
  if (!agentCard || typeof agentCard !== "object" || Array.isArray(agentCard)) {
    return { claim: null, cardUrl: null, networkMismatch: false, expectedChainSeen: null };
  }
  const card = agentCard as Record<string, unknown>;
  const cardUrl = typeof card.url === "string" && card.url.trim().length > 0 ? card.url.trim() : null;

  const capabilities =
    card.capabilities && typeof card.capabilities === "object" && !Array.isArray(card.capabilities)
      ? (card.capabilities as Record<string, unknown>)
      : null;
  const extensions = Array.isArray(capabilities?.extensions)
    ? (capabilities.extensions as unknown[])
    : [];
  const badgeExt = extensions.find(
    (entry): entry is Record<string, unknown> =>
      Boolean(entry) &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).uri === CONCORDIUM_BADGE_EXTENSION_URI,
  );
  if (!badgeExt) {
    return { claim: null, cardUrl, networkMismatch: false, expectedChainSeen: null };
  }

  const params =
    badgeExt.params && typeof badgeExt.params === "object" && !Array.isArray(badgeExt.params)
      ? (badgeExt.params as Record<string, unknown>)
      : null;
  if (!params) {
    return { claim: null, cardUrl, networkMismatch: false, expectedChainSeen: null };
  }

  const rawSubjectDid =
    typeof params.subjectDid === "string" && params.subjectDid.trim().length > 0
      ? params.subjectDid.trim()
      : typeof params.did === "string" && params.did.trim().length > 0
        ? params.did.trim()
        : null;

  const alsoKnownAs = Array.isArray(params.alsoKnownAs)
    ? params.alsoKnownAs
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim())
    : [];

  const ownerObj =
    params.owner && typeof params.owner === "object" && !Array.isArray(params.owner)
      ? (params.owner as Record<string, unknown>)
      : null;
  const rawOwnerCaip10 = typeof ownerObj?.account === "string" ? ownerObj.account : "";
  const parsedOwner = rawOwnerCaip10 ? parseConcordiumCaip10Account(rawOwnerCaip10) : null;

  const rawWalletCaip10 = typeof params.agentWallet === "string" ? params.agentWallet : "";
  const parsedWallet = rawWalletCaip10 ? parseConcordiumCaip10Account(rawWalletCaip10) : null;

  const rawTokenCaip19 = typeof params.tokenAddress === "string" ? params.tokenAddress : "";
  const parsedToken = rawTokenCaip19 ? parseConcordiumCaip19Token(rawTokenCaip19) : null;

  const contractsObj =
    params.contracts && typeof params.contracts === "object" && !Array.isArray(params.contracts)
      ? (params.contracts as Record<string, unknown>)
      : null;
  const cis8004Contract =
    typeof contractsObj?.cis8004 === "string" && contractsObj.cis8004.trim().length > 0
      ? contractsObj.cis8004.trim()
      : null;
  const cis8Contract =
    typeof contractsObj?.cis8 === "string" && contractsObj.cis8.trim().length > 0
      ? contractsObj.cis8.trim()
      : null;

  const observedChains = [
    parsedOwner?.network ?? null,
    parsedWallet?.network ?? null,
    parsedToken?.network ?? null,
  ].filter((n): n is ConcordiumNetworkName => n !== null);
  const uniqueChains = new Set(observedChains);

  return {
    claim: {
      subjectDid: rawSubjectDid,
      alsoKnownAs,
      ownerAccount: parsedOwner?.accountAddress ?? null,
      agentWalletAccount: parsedWallet?.accountAddress ?? null,
      tokenAddress: parsedToken?.tokenAddress ?? null,
      cis8004Contract,
      cis8Contract,
    },
    cardUrl,
    networkMismatch: uniqueChains.size > 1,
    expectedChainSeen: observedChains[0] ?? null,
  };
}

/**
 * Evaluates bidirectional cryptographic/declarative binding between:
 *  - Forward direction: W3C `did:web` / `did:tdw` / `did:scid` / `did:*` Document (`alsoKnownAs`,
 *    `service`, or `@didis/client` `EnrichedResolution.evidence.linkedAccounts`) -> Concordium
 *    `did:ccd`, CAIP-10 account, CAIP-19 `CIS-8004` token, or A2A invocation endpoint.
 *  - Reverse direction: Concordium A2A `concordium-badge/v1` Agent Card (`subjectDid`/`alsoKnownAs`,
 *    `owner.account`, `agentWallet`, `contracts.cis8004`, `contracts.cis8`), on-chain `owner_account`,
 *    and x402 `payTo` recipient account -> back to the exact `subjectDid` and bound Concordium accounts.
 *
 * Emits strictly categorical verdicts (`PASS` | `FAIL` | `INDETERMINATE`) — never scores.
 */
export async function evaluateBidirectionalBinding(
  input: EvaluateBidirectionalBindingInput,
): Promise<BidirectionalBindingResult> {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const subjectDid = typeof input.subjectDid === "string" ? input.subjectDid.trim() : "";
  const expectedTokenAddress =
    typeof input.expectedTokenAddress === "string" && input.expectedTokenAddress.trim().length > 0
      ? input.expectedTokenAddress.trim()
      : null;
  const onChainOwnerAccount =
    typeof input.onChainOwnerAccount === "string" && input.onChainOwnerAccount.trim().length > 0
      ? input.onChainOwnerAccount.trim()
      : null;
  const expectedPayToAccount =
    typeof input.expectedPayToAccount === "string" && input.expectedPayToAccount.trim().length > 0
      ? input.expectedPayToAccount.trim()
      : null;

  const emptyChecks: BidirectionalBindingChecks = {
    didResolved: false,
    forwardClaimDeclared: false,
    badgeContractsConformant: false,
    onChainOwnerMatched: false,
    reverseDidMatched: false,
    accountIntersectionMatched: false,
    payToAccountBound: false,
  };

  const makeResult = (
    status: CategoricalVerdict,
    errorCode: BidirectionalBindingErrorCode | null,
    detail: string,
    overrides?: Partial<
      Pick<
        BidirectionalBindingResult,
        | "forwardClaims"
        | "reverseClaim"
        | "matchedAccounts"
        | "matchedTokenAddress"
        | "checks"
      >
    >,
  ): BidirectionalBindingResult => ({
    schema: BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
    status,
    errorCode,
    subjectDid,
    network: input.network,
    networkCaip2: profile.caip2,
    expectedTokenAddress,
    onChainOwnerAccount,
    expectedPayToAccount,
    forwardClaims: overrides?.forwardClaims ?? [],
    reverseClaim: overrides?.reverseClaim ?? null,
    matchedAccounts: overrides?.matchedAccounts ?? [],
    matchedTokenAddress: overrides?.matchedTokenAddress ?? null,
    checks: overrides?.checks ?? emptyChecks,
    detail,
    evaluatedAt,
  });

  if (!DID_SYNTAX_REGEX.test(subjectDid)) {
    return makeResult(
      "FAIL",
      "INVALID_SUBJECT_DID",
      "subjectDid must be a syntactically valid W3C DID.",
    );
  }

  let resolution: EnrichedResolution | null = input.enrichedResolution ?? null;
  let didDocument: Record<string, unknown> | null =
    input.didDocument ?? resolution?.didDocument ?? null;

  if (!didDocument && input.didisClient) {
    try {
      resolution = await input.didisClient.resolve(subjectDid);
      didDocument = resolution.didDocument;
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Failed to resolve ${subjectDid} via DID.is: ${err.message}`
          : `Failed to resolve ${subjectDid} via DID.is.`;
      return makeResult("INDETERMINATE", "DID_RESOLUTION_FAILED", msg);
    }
  }

  if (
    resolution?.verdict?.outcome === "DEACTIVATED" ||
    resolution?.didDocumentMetadata?.deactivated === true
  ) {
    return makeResult(
      "FAIL",
      "DID_DEACTIVATED",
      `Subject DID '${subjectDid}' is deactivated and cannot hold an active Concordium binding.`,
    );
  }

  if (!didDocument || typeof didDocument !== "object" || Array.isArray(didDocument)) {
    return makeResult(
      "INDETERMINATE",
      "DID_RESOLUTION_FAILED",
      `No resolved DID Document available to inspect forward Concordium bindings for '${subjectDid}'.`,
    );
  }

  if (typeof didDocument.id === "string" && didDocument.id.trim() !== subjectDid) {
    return makeResult(
      "FAIL",
      "INVALID_SUBJECT_DID",
      `Resolved DID Document id '${didDocument.id}' does not match requested subjectDid '${subjectDid}'.`,
    );
  }

  const forwardClaims = extractForwardClaims(
    didDocument,
    resolution?.evidence?.linkedAccounts,
  );
  const checks: BidirectionalBindingChecks = {
    ...emptyChecks,
    didResolved: true,
  };

  if (forwardClaims.length === 0) {
    return makeResult(
      "FAIL",
      "FORWARD_DID_TO_CONCORDIUM_UNDECLARED",
      `DID Document for '${subjectDid}' declares no forward Concordium account, CIS-8004 token, or service link in alsoKnownAs/service.`,
      { forwardClaims, checks },
    );
  }

  const wrongNetworkForward = forwardClaims.find(
    (c) => c.network !== null && c.network !== input.network,
  );
  const matchingNetworkForward = forwardClaims.filter(
    (c) => c.network === null || c.network === input.network,
  );

  if (matchingNetworkForward.length === 0 && wrongNetworkForward) {
    return makeResult(
      "FAIL",
      "NETWORK_MISMATCH",
      `Forward Concordium claim '${wrongNetworkForward.raw}' targets '${wrongNetworkForward.network}', expected '${input.network}'.`,
      { forwardClaims, checks },
    );
  }
  if (wrongNetworkForward) {
    return makeResult(
      "FAIL",
      "NETWORK_MISMATCH",
      `Conflicting Concordium network '${wrongNetworkForward.network}' declared in DID Document '${subjectDid}' (expected '${input.network}').`,
      { forwardClaims, checks },
    );
  }

  checks.forwardClaimDeclared = true;

  const {
    claim: reverseClaim,
    cardUrl,
    networkMismatch: reverseInternalMismatch,
    expectedChainSeen: reverseChainSeen,
  } = extractReverseClaimFromAgentCard(input.agentCard);

  if (!reverseClaim) {
    return makeResult(
      "INDETERMINATE",
      "AGENT_CARD_BADGE_INVALID",
      "Concordium A2A Agent Card with concordium-badge/v1 extension is missing or malformed; reverse binding cannot be verified.",
      { forwardClaims, checks },
    );
  }

  if (
    reverseInternalMismatch ||
    (reverseChainSeen !== null && reverseChainSeen !== input.network)
  ) {
    return makeResult(
      "FAIL",
      "NETWORK_MISMATCH",
      `Agent Card concordium-badge/v1 CAIP identifiers do not match network '${input.network}'.`,
      { forwardClaims, reverseClaim, checks },
    );
  }

  if (
    !reverseClaim.cis8004Contract ||
    !parseConcordiumContractCaip(reverseClaim.cis8004Contract, profile.cis8004Caip)
  ) {
    return makeResult(
      "FAIL",
      "CIS8004_CONTRACT_MISMATCH",
      `Agent Card contracts.cis8004 '${String(reverseClaim.cis8004Contract)}' does not match canonical '${profile.cis8004Caip}'.`,
      { forwardClaims, reverseClaim, checks },
    );
  }

  if (
    reverseClaim.cis8Contract !== null &&
    !parseConcordiumContractCaip(reverseClaim.cis8Contract, profile.cis8Caip)
  ) {
    return makeResult(
      "FAIL",
      "CIS8_CONTRACT_MISMATCH",
      `Agent Card contracts.cis8 '${reverseClaim.cis8Contract}' does not match canonical CIS-8 registry '${profile.cis8Caip}'.`,
      { forwardClaims, reverseClaim, checks },
    );
  }

  checks.badgeContractsConformant = true;

  if (onChainOwnerAccount) {
    if (!reverseClaim.ownerAccount || reverseClaim.ownerAccount !== onChainOwnerAccount) {
      return makeResult(
        "FAIL",
        "ON_CHAIN_OWNER_MISMATCH",
        `Agent Card owner.account '${String(reverseClaim.ownerAccount)}' does not match on-chain CIS-8004 owner_account '${onChainOwnerAccount}'.`,
        { forwardClaims, reverseClaim, checks },
      );
    }
  }
  checks.onChainOwnerMatched = true;

  if (
    expectedTokenAddress &&
    reverseClaim.tokenAddress &&
    reverseClaim.tokenAddress !== expectedTokenAddress
  ) {
    return makeResult(
      "FAIL",
      "AGENT_CARD_BADGE_INVALID",
      `Agent Card tokenAddress '${reverseClaim.tokenAddress}' does not match expected CIS-8004 token '${expectedTokenAddress}'.`,
      { forwardClaims, reverseClaim, checks },
    );
  }

  const reverseDidCandidates = new Set<string>();
  if (reverseClaim.subjectDid) {
    reverseDidCandidates.add(reverseClaim.subjectDid);
  }
  for (const alias of reverseClaim.alsoKnownAs) {
    reverseDidCandidates.add(alias);
  }

  if (!reverseDidCandidates.has(subjectDid)) {
    return makeResult(
      "FAIL",
      "REVERSE_CONCORDIUM_TO_DID_UNCONFIRMED",
      `Agent Card concordium-badge/v1 does not reciprocally declare subjectDid '${subjectDid}' in params.subjectDid or params.alsoKnownAs.`,
      { forwardClaims, reverseClaim, checks },
    );
  }
  checks.reverseDidMatched = true;

  const forwardAccounts = new Set(
    matchingNetworkForward
      .map((c) => c.accountAddress)
      .filter((a): a is string => typeof a === "string" && a.length > 0),
  );
  const forwardTokens = new Set(
    matchingNetworkForward
      .map((c) => c.tokenAddress)
      .filter((t): t is string => typeof t === "string" && t.length > 0),
  );
  const forwardEndpoints = new Set(
    matchingNetworkForward
      .map((c) => c.endpointUrl)
      .filter((u): u is string => typeof u === "string" && u.length > 0),
  );

  const reverseAccounts = new Set<string>();
  if (reverseClaim.ownerAccount) reverseAccounts.add(reverseClaim.ownerAccount);
  if (reverseClaim.agentWalletAccount) reverseAccounts.add(reverseClaim.agentWalletAccount);
  if (onChainOwnerAccount) reverseAccounts.add(onChainOwnerAccount);

  const matchedAccounts = Array.from(forwardAccounts).filter((acc) =>
    reverseAccounts.has(acc),
  );
  const effectiveToken = reverseClaim.tokenAddress ?? expectedTokenAddress;
  const matchedTokenAddress =
    effectiveToken && forwardTokens.has(effectiveToken) ? effectiveToken : null;
  const matchedEndpoint = cardUrl !== null && forwardEndpoints.has(cardUrl);

  if (matchedAccounts.length === 0 && !matchedTokenAddress && !matchedEndpoint) {
    return makeResult(
      "FAIL",
      "REVERSE_CONCORDIUM_TO_DID_UNCONFIRMED",
      `Forward Concordium claims in '${subjectDid}' do not intersect with Agent Card owner/wallet accounts or CIS-8004 token '${String(effectiveToken)}'.`,
      { forwardClaims, reverseClaim, checks },
    );
  }
  checks.accountIntersectionMatched = true;

  if (expectedPayToAccount) {
    const allowedPayToSet = new Set<string>();
    for (const acc of forwardAccounts) allowedPayToSet.add(acc);
    if (reverseClaim.agentWalletAccount) allowedPayToSet.add(reverseClaim.agentWalletAccount);
    if (reverseClaim.ownerAccount) allowedPayToSet.add(reverseClaim.ownerAccount);

    // Require BOTH: payTo is declared on the Concordium badge (agentWallet or owner)
    // AND if forward DID explicitly pins Concordium accounts, payTo must also be bound in that set
    // (or match badge agentWallet whose owner is already forward-bound).
    const boundInBadge =
      expectedPayToAccount === reverseClaim.agentWalletAccount ||
      expectedPayToAccount === reverseClaim.ownerAccount;
    const boundInForwardIfAccountPinned =
      forwardAccounts.size === 0 ||
      forwardAccounts.has(expectedPayToAccount) ||
      (boundInBadge && matchedAccounts.length > 0 && forwardAccounts.has(reverseClaim.ownerAccount ?? ""));

    // Stricter rule when payTo differs from badge wallet/owner or forward explicitly lists only unrelated account
    if (!boundInBadge || !boundInForwardIfAccountPinned || !allowedPayToSet.has(expectedPayToAccount)) {
      return makeResult(
        "FAIL",
        "PAYTO_ACCOUNT_UNBOUND",
        `x402 payTo recipient account '${expectedPayToAccount}' is not bound to Agent Card agentWallet/owner ('${String(reverseClaim.agentWalletAccount ?? reverseClaim.ownerAccount)}') for '${subjectDid}'.`,
        {
          forwardClaims,
          reverseClaim,
          matchedAccounts,
          matchedTokenAddress,
          checks,
        },
      );
    }
  }
  checks.payToAccountBound = true;

  return makeResult(
    "PASS",
    null,
    `Bidirectional binding verified between '${subjectDid}' and Concordium '${input.network}' (${matchedAccounts.length} bound account(s)${matchedTokenAddress ? `, token ${matchedTokenAddress}` : ""}).`,
    {
      forwardClaims,
      reverseClaim,
      matchedAccounts,
      matchedTokenAddress,
      checks,
    },
  );
}
