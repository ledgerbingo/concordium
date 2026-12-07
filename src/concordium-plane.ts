import { createHash } from "node:crypto";
import {
  CONCORDIUM_ADDRESS_REGEX,
  CONCORDIUM_BADGE_EXTENSION_URI,
  CONCORDIUM_CHAIN_PROFILES,
  DEFAULT_AGENT_REGISTRY_REST_URL,
  type ConcordiumNetworkName,
} from "./constants.js";
import type {
  ConcordiumIssue,
  ConcordiumPlaneChecks,
  ConcordiumPlaneResult,
  ConcordiumTrustInput,
} from "./types.js";

export interface AgentRegistryCheckBadgeResponse {
  token_id?: number;
  token_address?: string;
  agent_uri?: string | null;
  http_status?: number | null;
  card_sha256?: string | null;
  on_chain?: {
    owner_account?: string | null;
    status?: string | null;
    agent_uri?: string | null;
    metadata_hash_hex?: string | null;
  } | null;
  checks?: {
    on_chain_agent_found?: boolean;
    status_active?: boolean;
    has_agent_uri?: boolean;
    card_fetched?: boolean;
    hash_matches_on_chain?: boolean;
    badge_present?: boolean;
    badge_well_formed?: boolean;
  };
  badge_valid?: boolean;
  issues?: Array<{
    severity?: "error" | "warning" | string;
    field?: string;
    message?: string;
    expected?: string;
    actual?: string;
  }>;
  network?: string;
  expected?: {
    chain?: string;
    contracts?: {
      cis8004?: string;
      cis8?: string;
    };
  };
}

export interface ConcordiumPlaneOptions {
  registryBaseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ConcordiumPlaneFetchedArtifacts {
  rawCheckBadgeResponse: Record<string, unknown> | null;
  agentCardRawUtf8: string | null;
  agentCardJson: Record<string, unknown> | null;
}

export interface ConcordiumPlaneEvaluationDetail {
  plane: ConcordiumPlaneResult;
  artifacts: ConcordiumPlaneFetchedArtifacts;
}

interface ParsedDidCcd {
  network: ConcordiumNetworkName;
  accountAddress: string;
}

/**
 * Parses `did:ccd:<mainnet|testnet>:acc:<base58check>` strictly.
 */
export function parseDidCcdAccount(didCcd: string): ParsedDidCcd | null {
  const parts = didCcd.trim().split(":");
  if (parts.length !== 5) return null;
  const [scheme, method, network, kind, accountAddress] = parts;
  if (scheme !== "did" || method !== "ccd" || kind !== "acc") return null;
  if (network !== "mainnet" && network !== "testnet") return null;
  if (!accountAddress || !CONCORDIUM_ADDRESS_REGEX.test(accountAddress)) return null;
  return { network, accountAddress };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function normalizeHex64(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^0x/i, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(trimmed) ? trimmed : null;
}

interface BadgeValidationOutcome {
  badgeExtensionConformant: boolean;
  legacyEmbeddingWarning: boolean;
  caipConsistent: boolean;
  issues: ConcordiumIssue[];
}

/**
 * Validates raw Agent Card JSON against Concordium A2A Badge Extension v1
 * (`capabilities.extensions[uri="https://docs.concordium.com/a2a-extensions/concordium-badge/v1"]`),
 * CAIP-2/10/19 identifiers, and `CIS-8004` / `CIS-8` contract bindings.
 */
export function validateAgentCardBadgeStructure(
  cardJson: unknown,
  expected: {
    network: ConcordiumNetworkName;
    tokenAddress: string;
    ownerAccount: string | null;
  },
): BadgeValidationOutcome {
  const profile = CONCORDIUM_CHAIN_PROFILES[expected.network];
  const issues: ConcordiumIssue[] = [];
  let legacyEmbeddingWarning = false;

  if (!cardJson || typeof cardJson !== "object" || Array.isArray(cardJson)) {
    issues.push({
      severity: "error",
      field: "agent_card",
      code: "CARD_NOT_JSON_OBJECT",
      message: "Agent Card payload is not a JSON object.",
    });
    return {
      badgeExtensionConformant: false,
      legacyEmbeddingWarning: false,
      caipConsistent: false,
      issues,
    };
  }

  const card = cardJson as Record<string, unknown>;
  if ("concordium" in card && card.concordium !== undefined) {
    legacyEmbeddingWarning = true;
    issues.push({
      severity: "warning",
      field: "concordium",
      code: "LEGACY_TOP_LEVEL_BADGE",
      message:
        "Legacy top-level `concordium` block detected; A2A concordium-badge/v1 extension in capabilities.extensions is required.",
    });
  }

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
    issues.push({
      severity: "error",
      field: "capabilities.extensions",
      code: "BADGE_EXTENSION_MISSING",
      message: `Agent Card lacks required A2A extension ${CONCORDIUM_BADGE_EXTENSION_URI}.`,
      expected: CONCORDIUM_BADGE_EXTENSION_URI,
    });
    return {
      badgeExtensionConformant: false,
      legacyEmbeddingWarning,
      caipConsistent: false,
      issues,
    };
  }

  const params =
    badgeExt.params && typeof badgeExt.params === "object" && !Array.isArray(badgeExt.params)
      ? (badgeExt.params as Record<string, unknown>)
      : null;

  if (!params) {
    issues.push({
      severity: "error",
      field: "capabilities.extensions.params",
      code: "BADGE_PARAMS_MISSING",
      message: "Concordium badge extension `params` object is missing.",
    });
    return {
      badgeExtensionConformant: false,
      legacyEmbeddingWarning,
      caipConsistent: false,
      issues,
    };
  }

  let caipConsistent = true;
  const expectedTokenCaip19 = `${profile.caip2}/cis-2:${expected.tokenAddress}`;
  if (params.tokenAddress !== expectedTokenCaip19) {
    caipConsistent = false;
    issues.push({
      severity: "error",
      field: "params.tokenAddress",
      code: "BADGE_TOKEN_CAIP19_MISMATCH",
      message: "Badge extension CAIP-19 tokenAddress does not match requested Concordium token.",
      expected: expectedTokenCaip19,
      actual: String(params.tokenAddress ?? ""),
    });
  }

  const ownerObj =
    params.owner && typeof params.owner === "object" && !Array.isArray(params.owner)
      ? (params.owner as Record<string, unknown>)
      : null;
  const ownerCaip10 = typeof ownerObj?.account === "string" ? ownerObj.account : "";
  if (expected.ownerAccount) {
    const expectedOwnerCaip10 = `${profile.caip2}:${expected.ownerAccount}`;
    if (ownerCaip10 !== expectedOwnerCaip10) {
      caipConsistent = false;
      issues.push({
        severity: "error",
        field: "params.owner.account",
        code: "BADGE_OWNER_CAIP10_MISMATCH",
        message: "Badge extension owner CAIP-10 account does not match on-chain CIS-8004 owner_account.",
        expected: expectedOwnerCaip10,
        actual: ownerCaip10,
      });
    }
  } else if (!ownerCaip10.startsWith(`${profile.caip2}:`)) {
    caipConsistent = false;
    issues.push({
      severity: "error",
      field: "params.owner.account",
      code: "BADGE_OWNER_CAIP10_INVALID",
      message: "Badge extension owner CAIP-10 account is missing or on wrong CAIP-2 chain.",
      expected: `${profile.caip2}:<account>`,
      actual: ownerCaip10,
    });
  }

  const contractsObj =
    params.contracts && typeof params.contracts === "object" && !Array.isArray(params.contracts)
      ? (params.contracts as Record<string, unknown>)
      : null;
  const cis8004Value = typeof contractsObj?.cis8004 === "string" ? contractsObj.cis8004 : "";
  const cis8Value = typeof contractsObj?.cis8 === "string" ? contractsObj.cis8 : "";

  if (cis8004Value !== profile.cis8004Caip) {
    caipConsistent = false;
    issues.push({
      severity: "error",
      field: "params.contracts.cis8004",
      code: "BADGE_CIS8004_CONTRACT_MISMATCH",
      message: "Badge extension CIS-8004 contract identifier does not match canonical network registry.",
      expected: profile.cis8004Caip,
      actual: cis8004Value,
    });
  }

  if (cis8Value && cis8Value !== profile.cis8Caip) {
    caipConsistent = false;
    issues.push({
      severity: "error",
      field: "params.contracts.cis8",
      code: "BADGE_CIS8_CONTRACT_MISMATCH",
      message: "Badge extension CIS-8 contract identifier does not match canonical network registry.",
      expected: profile.cis8Caip,
      actual: cis8Value,
    });
  }

  const hasErrors = issues.some((issue) => issue.severity === "error");
  return {
    badgeExtensionConformant: !hasErrors && caipConsistent,
    legacyEmbeddingWarning,
    caipConsistent,
    issues,
  };
}

/**
 * Evaluates Plane C (Concordium CIS-8004 Registry + Raw Agent Card SHA-256 + A2A Badge Extension v1).
 *
 * Performs BOTH:
 *  1. Registry check (`/v1/check-badge/{tokenAddress}?network=...`) for on-chain CIS-8004 state.
 *  2. Direct raw-byte fetch of `on_chain.agent_uri` to independently compute `SHA-256(raw_bytes)`
 *     and verify exact equality with `on_chain.metadata_hash_hex`, preventing TOCTOU or proxy drift.
 */
export async function evaluateConcordiumPlane(
  input: ConcordiumTrustInput,
  options: ConcordiumPlaneOptions = {},
): Promise<ConcordiumPlaneResult> {
  const detail = await evaluateConcordiumPlaneWithArtifacts(input, options);
  return detail.plane;
}

/**
 * Evaluates Plane C and also returns the exact fetched raw Agent Card UTF-8 text,
 * parsed Agent Card JSON, and raw `/v1/check-badge/` response for reuse in
 * bidirectional binding verification and Offline Audit Proof Pack construction.
 */
export async function evaluateConcordiumPlaneWithArtifacts(
  input: ConcordiumTrustInput,
  options: ConcordiumPlaneOptions = {},
): Promise<ConcordiumPlaneEvaluationDetail> {
  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const fetchImpl = options.fetchImpl ?? fetch;
  const registryBaseUrl = (options.registryBaseUrl ?? DEFAULT_AGENT_REGISTRY_REST_URL).replace(
    /\/+$/,
    "",
  );
  const timeoutMs = options.timeoutMs ?? 10_000;
  const issues: ConcordiumIssue[] = [];
  const emptyArtifacts: ConcordiumPlaneFetchedArtifacts = {
    rawCheckBadgeResponse: null,
    agentCardRawUtf8: null,
    agentCardJson: null,
  };

  if (!input.tokenAddress || !/^[1-9A-HJ-NP-Za-km-z]{10,64}$/.test(input.tokenAddress.trim())) {
    issues.push({
      severity: "error",
      field: "tokenAddress",
      code: "INVALID_TOKEN_ADDRESS",
      message: "tokenAddress must be a non-empty base58 CIS-2 token address.",
      actual: input.tokenAddress,
    });
    return {
      plane: {
        status: "FAIL",
        networkCaip2: profile.caip2,
        cis8004Contract: profile.cis8004Caip,
        tokenAddress: input.tokenAddress,
        tokenId: null,
        onChainStatus: null,
        ownerAccount: null,
        agentUri: null,
        onChainMetadataHashHex: null,
        servedCardSha256Hex: null,
        badgeExtensionConformant: false,
        legacyEmbeddingWarning: false,
        checks: {
          onChainAgentFound: false,
          statusActive: false,
          cardFetched: false,
          hashMatchesOnChain: false,
          badgeExtensionValid: false,
          ownerMatches: false,
          caipConsistent: false,
        },
        issues,
      },
      artifacts: emptyArtifacts,
    };
  }

  let parsedDidCcd: ParsedDidCcd | null = null;
  if (input.didCcd !== undefined) {
    parsedDidCcd = parseDidCcdAccount(input.didCcd);
    if (!parsedDidCcd) {
      issues.push({
        severity: "error",
        field: "didCcd",
        code: "DID_CCD_MALFORMED",
        message: "didCcd must conform to did:ccd:<mainnet|testnet>:acc:<base58check>.",
        actual: input.didCcd,
      });
    } else if (parsedDidCcd.network !== input.network) {
      issues.push({
        severity: "error",
        field: "didCcd",
        code: "DID_CCD_NETWORK_MISMATCH",
        message: "didCcd network segment does not match requested Concordium network.",
        expected: input.network,
        actual: parsedDidCcd.network,
      });
    }
  }

  const checkBadgeUrl = `${registryBaseUrl}/v1/check-badge/${encodeURIComponent(
    input.tokenAddress.trim(),
  )}?network=${encodeURIComponent(input.network)}`;

  let registryData: AgentRegistryCheckBadgeResponse;
  try {
    const res = await fetchImpl(checkBadgeUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) {
      issues.push({
        severity: "error",
        field: "tokenAddress",
        code: "ON_CHAIN_AGENT_NOT_FOUND",
        message: "CIS-8004 tokenAddress was not found on the selected Concordium network.",
      });
      return {
        plane: {
          status: "FAIL",
          networkCaip2: profile.caip2,
          cis8004Contract: profile.cis8004Caip,
          tokenAddress: input.tokenAddress,
          tokenId: null,
          onChainStatus: null,
          ownerAccount: null,
          agentUri: null,
          onChainMetadataHashHex: null,
          servedCardSha256Hex: null,
          badgeExtensionConformant: false,
          legacyEmbeddingWarning: false,
          checks: {
            onChainAgentFound: false,
            statusActive: false,
            cardFetched: false,
            hashMatchesOnChain: false,
            badgeExtensionValid: false,
            ownerMatches: false,
            caipConsistent: false,
          },
          issues,
        },
        artifacts: emptyArtifacts,
      };
    }
    if (!res.ok) {
      issues.push({
        severity: "error",
        field: "registry",
        code: "REGISTRY_UNAVAILABLE",
        message: `Concordium Agent Registry returned HTTP ${res.status}.`,
      });
      return {
        plane: {
          status: "INDETERMINATE",
          networkCaip2: profile.caip2,
          cis8004Contract: profile.cis8004Caip,
          tokenAddress: input.tokenAddress,
          tokenId: null,
          onChainStatus: null,
          ownerAccount: null,
          agentUri: null,
          onChainMetadataHashHex: null,
          servedCardSha256Hex: null,
          badgeExtensionConformant: false,
          legacyEmbeddingWarning: false,
          checks: {
            onChainAgentFound: false,
            statusActive: false,
            cardFetched: false,
            hashMatchesOnChain: false,
            badgeExtensionValid: false,
            ownerMatches: false,
            caipConsistent: false,
          },
          issues,
        },
        artifacts: emptyArtifacts,
      };
    }
    registryData = (await res.json()) as AgentRegistryCheckBadgeResponse;
  } catch (err) {
    issues.push({
      severity: "error",
      field: "registry",
      code: "REGISTRY_NETWORK_ERROR",
      message:
        err instanceof Error
          ? `Failed to query Concordium Agent Registry: ${err.message}`
          : "Failed to query Concordium Agent Registry.",
    });
    return {
      plane: {
        status: "INDETERMINATE",
        networkCaip2: profile.caip2,
        cis8004Contract: profile.cis8004Caip,
        tokenAddress: input.tokenAddress,
        tokenId: null,
        onChainStatus: null,
        ownerAccount: null,
        agentUri: null,
        onChainMetadataHashHex: null,
        servedCardSha256Hex: null,
        badgeExtensionConformant: false,
        legacyEmbeddingWarning: false,
        checks: {
          onChainAgentFound: false,
          statusActive: false,
          cardFetched: false,
          hashMatchesOnChain: false,
          badgeExtensionValid: false,
          ownerMatches: false,
          caipConsistent: false,
        },
        issues,
      },
      artifacts: emptyArtifacts,
    };
  }

  const onChain = registryData.on_chain ?? null;
  const onChainAgentFound = Boolean(registryData.checks?.on_chain_agent_found && onChain);
  const onChainStatus = typeof onChain?.status === "string" ? onChain.status : null;
  const statusActive = onChainAgentFound && onChainStatus === "Active";
  const ownerAccount = typeof onChain?.owner_account === "string" ? onChain.owner_account : null;
  const agentUri =
    typeof onChain?.agent_uri === "string" && onChain.agent_uri.length > 0
      ? onChain.agent_uri
      : typeof registryData.agent_uri === "string" && registryData.agent_uri.length > 0
        ? registryData.agent_uri
        : null;
  const onChainMetadataHashHex = normalizeHex64(onChain?.metadata_hash_hex);
  const tokenId = typeof registryData.token_id === "number" ? registryData.token_id : null;

  if (!onChainAgentFound) {
    issues.push({
      severity: "error",
      field: "on_chain",
      code: "ON_CHAIN_AGENT_NOT_FOUND",
      message: "Agent token is not registered in CIS-8004 on-chain state.",
    });
  } else if (!statusActive) {
    issues.push({
      severity: "error",
      field: "on_chain.status",
      code: "BADGE_INVALID",
      message: "On-chain CIS-8004 agent status is not Active.",
      expected: "Active",
      actual: onChainStatus ?? "null",
    });
  }

  let ownerMatches = Boolean(ownerAccount);
  if (input.expectedOwnerAccount && ownerAccount !== input.expectedOwnerAccount) {
    ownerMatches = false;
    issues.push({
      severity: "error",
      field: "expectedOwnerAccount",
      code: "BADGE_OWNER_MISMATCH",
      message: "On-chain CIS-8004 owner_account does not match expectedOwnerAccount.",
      expected: input.expectedOwnerAccount,
      actual: ownerAccount ?? "null",
    });
  }

  if (parsedDidCcd && ownerAccount && parsedDidCcd.accountAddress !== ownerAccount) {
    ownerMatches = false;
    issues.push({
      severity: "error",
      field: "didCcd",
      code: "DID_CCD_OWNER_MISMATCH",
      message: "did:ccd account does not match on-chain CIS-8004 owner_account.",
      expected: ownerAccount,
      actual: parsedDidCcd.accountAddress,
    });
  }

  let cardFetched = false;
  let servedCardSha256Hex: string | null = null;
  let hashMatchesOnChain = false;
  let badgeExtensionConformant = false;
  let legacyEmbeddingWarning = false;
  let caipConsistent = false;
  let agentCardRawUtf8: string | null = null;
  let agentCardJson: Record<string, unknown> | null = null;
  const rawCheckBadgeResponse: Record<string, unknown> | null =
    registryData && typeof registryData === "object" && !Array.isArray(registryData)
      ? (registryData as unknown as Record<string, unknown>)
      : null;

  if (!agentUri) {
    issues.push({
      severity: "error",
      field: "agent_uri",
      code: "AGENT_URI_MISSING",
      message: "On-chain CIS-8004 entry has no agent_uri.",
    });
  } else {
    try {
      const cardRes = await fetchImpl(agentUri, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const rawBuffer = new Uint8Array(await cardRes.arrayBuffer());
      servedCardSha256Hex = sha256Hex(rawBuffer);

      if (cardRes.status !== 200) {
        issues.push({
          severity: "error",
          field: "card_fetch",
          code: "CARD_FETCH_FAILED",
          message: `Agent Card endpoint returned HTTP ${cardRes.status} (expected 200).`,
          expected: "200",
          actual: String(cardRes.status),
        });
      } else {
        cardFetched = true;
        agentCardRawUtf8 = Buffer.from(rawBuffer).toString("utf8");
      }

      if (!onChainMetadataHashHex) {
        issues.push({
          severity: "error",
          field: "metadata_hash",
          code: "ON_CHAIN_HASH_MISSING",
          message: "On-chain CIS-8004 metadata_hash_hex is missing or malformed.",
        });
      } else if (servedCardSha256Hex !== onChainMetadataHashHex) {
        issues.push({
          severity: "error",
          field: "metadata_hash",
          code: "CARD_HASH_MISMATCH",
          message: "Raw served Agent Card SHA-256 does not match on-chain CIS-8004 metadata_hash.",
          expected: onChainMetadataHashHex,
          actual: servedCardSha256Hex,
        });
      } else if (cardFetched) {
        hashMatchesOnChain = true;
      }

      if (cardFetched && agentCardRawUtf8 !== null) {
        let parsedCard: unknown;
        try {
          parsedCard = JSON.parse(agentCardRawUtf8);
        } catch {
          issues.push({
            severity: "error",
            field: "agent_card",
            code: "CARD_INVALID_JSON",
            message: "Served Agent Card bytes are not valid UTF-8 JSON.",
          });
          parsedCard = null;
        }
        if (parsedCard !== null) {
          if (typeof parsedCard === "object" && !Array.isArray(parsedCard)) {
            agentCardJson = parsedCard as Record<string, unknown>;
          }
          const badgeCheck = validateAgentCardBadgeStructure(parsedCard, {
            network: input.network,
            tokenAddress: input.tokenAddress.trim(),
            ownerAccount,
          });
          badgeExtensionConformant = badgeCheck.badgeExtensionConformant;
          legacyEmbeddingWarning = badgeCheck.legacyEmbeddingWarning;
          caipConsistent = badgeCheck.caipConsistent;
          issues.push(...badgeCheck.issues);
        }
      }
    } catch (err) {
      issues.push({
        severity: "error",
        field: "card_fetch",
        code: "CARD_FETCH_NETWORK_ERROR",
        message:
          err instanceof Error
            ? `Failed to fetch raw Agent Card from ${agentUri}: ${err.message}`
            : `Failed to fetch raw Agent Card from ${agentUri}.`,
      });
    }
  }

  if (registryData.expected?.chain && registryData.expected.chain !== profile.caip2) {
    caipConsistent = false;
    issues.push({
      severity: "error",
      field: "expected.chain",
      code: "REGISTRY_CHAIN_MISMATCH",
      message: "Registry reported unexpected CAIP-2 chain identifier.",
      expected: profile.caip2,
      actual: registryData.expected.chain,
    });
  }

  const checks: ConcordiumPlaneChecks = {
    onChainAgentFound,
    statusActive,
    cardFetched,
    hashMatchesOnChain,
    badgeExtensionValid: badgeExtensionConformant && Boolean(registryData.badge_valid ?? true),
    ownerMatches,
    caipConsistent,
  };

  if (registryData.badge_valid === false && badgeExtensionConformant) {
    checks.badgeExtensionValid = false;
    issues.push({
      severity: "error",
      field: "badge_valid",
      code: "REGISTRY_BADGE_INVALID",
      message: "Concordium Agent Registry marked badge_valid=false.",
    });
  }

  const hasError = issues.some((issue) => issue.severity === "error");
  const allChecksPass =
    checks.onChainAgentFound &&
    checks.statusActive &&
    checks.cardFetched &&
    checks.hashMatchesOnChain &&
    checks.badgeExtensionValid &&
    checks.ownerMatches &&
    checks.caipConsistent &&
    !hasError;

  return {
    plane: {
      status: allChecksPass ? "PASS" : "FAIL",
      networkCaip2: profile.caip2,
      cis8004Contract: profile.cis8004Caip,
      tokenAddress: input.tokenAddress.trim(),
      tokenId,
      onChainStatus,
      ownerAccount,
      agentUri,
      onChainMetadataHashHex,
      servedCardSha256Hex,
      badgeExtensionConformant,
      legacyEmbeddingWarning,
      checks,
      issues,
    },
    artifacts: {
      rawCheckBadgeResponse,
      agentCardRawUtf8,
      agentCardJson,
    },
  };
}
