import { createHash, createPrivateKey, sign as nodeCryptoSign } from "node:crypto";
import {
  AccountAddress,
  CcdAmount,
  ContractAddress,
  Energy,
  Parameter,
  ReceiveName,
  TransactionExpiry,
  buildBasicAccountSigner,
  getSummaryContractUpdateLogs,
  tokenAddressFromBase58,
  tokenAddressToBase58,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials as grpcCredentials } from "@concordium/web-sdk/nodejs";
import { Transaction } from "@concordium/web-sdk/transactions";
import { parseGrpcUrl } from "@x402/concordium";
import {
  CONCORDIUM_ADDRESS_REGEX,
  CONCORDIUM_BADGE_EXTENSION_URI,
  CONCORDIUM_CHAIN_PROFILES,
  CONCORDIUM_GENESIS_HASH_HEX,
  DEFAULT_AGENT_REGISTRY_REST_URL,
  DEFAULT_FINALIZATION_TIMEOUT_MS,
  type ConcordiumNetworkName,
} from "./constants.js";
import type { AgentRegistryCheckBadgeResponse } from "./concordium-plane.js";

export const CIS8004_SUGGESTED_ENERGY = 30_000 as const;
export const CIS8004_SET_AGENT_WALLET_DOMAIN_PREFIX = "CIS-8004/v1/setAgentWallet" as const;
export const DEFAULT_AGENT_REGISTRY_MCP_URL =
  "https://agent-registry-mcp.concordium.com/mcp" as const;

export interface ParsedCis2TokenAddress {
  tokenAddress: string;
  contractIndex: bigint;
  contractSubindex: bigint;
  /** Raw lowercase hex of the CIS-2 token_id bytes (8-byte LE = 16 hex chars for CIS-8004 TokenIdU64). */
  tokenIdHex: string;
  /** Decoded unsigned integer token_id (little-endian). */
  tokenId: bigint;
}

export interface FormatCis2TokenAddressInput {
  contractIndex: bigint | number;
  contractSubindex?: bigint | number;
  tokenId: bigint | number | string;
}

export interface AgentCardSkillDescriptor {
  id: string;
  name: string;
  description: string;
  tags?: readonly string[];
}

export interface BuildCis8004AgentCardInput {
  network: ConcordiumNetworkName;
  name: string;
  description: string;
  /** Public URL where `/.well-known/agent-card.json` is served (`agent_uri`). */
  agentUri: string;
  /** Service invocation endpoint if distinct from `agentUri`; defaults to `agentUri` to match MCP `build_agent_card`. */
  invocationUrl?: string;
  /** Base58Check Concordium account owning the CIS-8004 NFT. */
  ownerAccount: string;
  /** Optional separate x402 recipient/wallet account; defaults to `ownerAccount`. */
  agentWallet?: string | null;
  /**
   * Optional reverse DID binding declared inside `concordium-badge/v1` `params`
   * (enables bidirectional verification between `did:web`/`did:tdw`/`did:scid` and CIS-8004).
   */
  subjectDid?: string | null;
  /** Optional explicit reverse alias list declared inside `concordium-badge/v1` `params`. */
  alsoKnownAs?: readonly string[] | null;
  /** Known CIS-8004 numeric token_id (post-mint) or null (pre-mint). */
  tokenId?: bigint | number | string | null;
  /** Explicit CIS-2 Base58Check tokenAddress override; computed from `(network, tokenId)` when `tokenId` is provided. */
  tokenAddress?: string | null;
  version?: string;
  skills?: readonly AgentCardSkillDescriptor[];
  provider?: {
    organization: string;
    url?: string;
  } | null;
  documentationUrl?: string | null;
  registryBaseUrl?: string;
}

export interface BuiltCis8004AgentCard {
  network: ConcordiumNetworkName;
  card: Record<string, unknown>;
  /** Exact UTF-8 JSON text to host at `agentUri`. */
  rawJson: string;
  /** Exact UTF-8 bytes of `rawJson`. */
  rawBytes: Uint8Array;
  /** Lowercase 64-char hex SHA-256 over `rawBytes` (`metadata_hash_hex`). */
  metadataHashHex: string;
  tokenAddress: string | null;
  tokenId: bigint | null;
  agentUri: string;
  ownerAccount: string;
}

export interface Cis8004InitialMetadataEntry {
  key: string;
  /** Hex-encoded raw value bytes (`^[0-9a-fA-F]*$`). */
  valueHex: string;
}

export interface BuildCis8004RegisterInput {
  network: ConcordiumNetworkName;
  sender: string;
  agentUri?: string | null;
  metadataHashHex?: string | null;
  initialMetadata?: readonly Cis8004InitialMetadataEntry[] | null;
  contractIndexOverride?: number;
  contractSubindexOverride?: number;
}

export interface BuiltCis8004ContractCall {
  network: ConcordiumNetworkName;
  contractAddress: {
    index: number;
    subindex: number;
  };
  receiveName:
    | "CIS-8004.register"
    | "CIS-8004.setAgentURI"
    | "CIS-8004.setAgentWallet";
  parameterHex: string;
  parameterBytes: Uint8Array;
  parameterJson: Record<string, unknown>;
  suggestedEnergy: number;
  sender?: string;
}

export interface BuildCis8004SetAgentUriInput {
  network: ConcordiumNetworkName;
  tokenId: bigint | number | string;
  agentUri?: string | null;
  metadataHashHex?: string | null;
  sender?: string;
  contractIndexOverride?: number;
  contractSubindexOverride?: number;
}

export interface BuildCis8004SetAgentWalletCanonicalBytesInput {
  network: ConcordiumNetworkName;
  tokenId: bigint | number | string;
  ownerAccount: string;
  newWalletAccount: string;
  walletSetNonce: bigint | number | string;
  deadlineUnixMs: bigint | number | string;
  contractIndexOverride?: number;
  contractSubindexOverride?: number;
  genesisHashHexOverride?: string;
}

export interface BuiltCis8004SetAgentWalletCanonicalBytes {
  network: ConcordiumNetworkName;
  byteLength: number;
  bytes: Uint8Array;
  bytesHex: string;
  tokenId: string;
  ownerAccount: string;
  newWalletAccount: string;
  walletSetNonce: string;
  deadlineUnixMs: string;
  contractAddress: {
    index: number;
    subindex: number;
  };
  genesisHashHex: string;
}

export interface BuildCis8004SetAgentWalletInput {
  network: ConcordiumNetworkName;
  tokenId: bigint | number | string;
  newWalletAccount: string;
  deadlineUnixMs: bigint | number | string;
  /** Raw 64-byte Ed25519 signature (128 hex chars) produced by `newWalletAccount` over the 162-byte canonical message. */
  signatureHex: string;
  sender?: string;
  contractIndexOverride?: number;
  contractSubindexOverride?: number;
}

export interface Cis8004GrpcConnectionOptions {
  grpcHost?: string;
  grpcPort?: number;
  grpcUseTls?: boolean;
  finalizationTimeoutMs?: number;
  expirySeconds?: number;
  maxEnergy?: number;
}

export interface OnChainCis8004TransactionReceipt {
  network: ConcordiumNetworkName;
  receiveName:
    | "CIS-8004.register"
    | "CIS-8004.setAgentURI"
    | "CIS-8004.setAgentWallet";
  sender: string;
  contractAddress: {
    index: number;
    subindex: number;
  };
  txHash: string;
  blockHash: string;
  energyCost: number;
  costMicroCcd: string;
  contractEventsHex: string[];
  mintedTokenId: string | null;
  mintedTokenAddress: string | null;
}

function parseContractPair(pair: string): { index: number; subindex: number } {
  const [idxRaw, subRaw] = pair.split(",");
  const index = Number.parseInt(idxRaw ?? "", 10);
  const subindex = Number.parseInt(subRaw ?? "0", 10);
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(subindex) || subindex < 0) {
    throw new Error(`Invalid contract index pair: ${pair}`);
  }
  return { index, subindex };
}

function parseTokenIdBigInt(value: bigint | number | string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n || value > 0xffff_ffff_ffff_ffffn) {
      throw new Error(`CIS-8004 TokenIdU64 out of range: ${value.toString()}`);
    }
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`CIS-8004 token_id must be a non-negative safe integer: ${value}`);
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`CIS-8004 token_id must be a non-negative decimal integer string: ${value}`);
  }
  const parsed = BigInt(trimmed);
  if (parsed < 0n || parsed > 0xffff_ffff_ffff_ffffn) {
    throw new Error(`CIS-8004 TokenIdU64 out of range: ${value}`);
  }
  return parsed;
}

function encodeTokenIdU64LeBytes(tokenId: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(tokenId, 0);
  return buf;
}

function decodeLittleEndianBigUInt(bytes: Uint8Array): bigint {
  let acc = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    acc = (acc << 8n) | BigInt(bytes[i]!);
  }
  return acc;
}

/**
 * Parses a canonical Base58Check CIS-2 token address (e.g. `JyP9XE9fpnt6gzZviag6R`)
 * into `(contractIndex, contractSubindex, tokenIdHex, tokenId)`.
 */
export function parseCis2TokenAddress(tokenAddress: string): ParsedCis2TokenAddress {
  if (typeof tokenAddress !== "string" || tokenAddress.trim().length === 0) {
    throw new Error("tokenAddress must be a non-empty Base58Check string.");
  }
  const trimmed = tokenAddress.trim();
  const decoded = tokenAddressFromBase58(trimmed);
  const tokenIdHex = decoded.id.toLowerCase();
  const idBytes = Buffer.from(tokenIdHex, "hex");
  const tokenId = decodeLittleEndianBigUInt(idBytes);

  return {
    tokenAddress: trimmed,
    contractIndex: decoded.contract.index,
    contractSubindex: decoded.contract.subindex,
    tokenIdHex,
    tokenId,
  };
}

/**
 * Formats `(contractIndex, contractSubindex, tokenId)` into a canonical Base58Check
 * CIS-2 token address using CIS-8004's 8-byte little-endian `TokenIdU64` representation.
 */
export function formatCis2TokenAddress(input: FormatCis2TokenAddressInput): string {
  const index = BigInt(input.contractIndex);
  const subindex = BigInt(input.contractSubindex ?? 0);
  if (index < 0n || subindex < 0n) {
    throw new Error("Contract index and subindex must be non-negative.");
  }
  const tokenId = parseTokenIdBigInt(input.tokenId);
  const idHex = encodeTokenIdU64LeBytes(tokenId).toString("hex");
  return tokenAddressToBase58({
    contract: ContractAddress.create(index, subindex),
    id: idHex,
  });
}

/**
 * Formats the canonical CIS-8004 token address for `"mainnet"` (`10082,0`) or `"testnet"` (`12802,0`).
 */
export function formatCis8004NetworkTokenAddress(
  network: ConcordiumNetworkName,
  tokenId: bigint | number | string,
): string {
  const profile = CONCORDIUM_CHAIN_PROFILES[network];
  const { index, subindex } = parseContractPair(profile.cis8004Index);
  return formatCis2TokenAddress({
    contractIndex: index,
    contractSubindex: subindex,
    tokenId,
  });
}

/**
 * Computes the lowercase 64-character SHA-256 hex digest over exact raw Agent Card bytes.
 */
export function computeAgentCardMetadataHash(rawCard: string | Uint8Array): string {
  const bytes =
    typeof rawCard === "string" ? Buffer.from(rawCard, "utf8") : Buffer.from(rawCard);
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Builds a Concordium `CIS-8004` + `concordium-badge/v1` conformant A2A Agent Card
 * and computes its exact UTF-8 byte `metadata_hash_hex`.
 */
export function buildCis8004AgentCard(
  input: BuildCis8004AgentCardInput,
): BuiltCis8004AgentCard {
  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const ownerAccount = input.ownerAccount.trim();
  if (!CONCORDIUM_ADDRESS_REGEX.test(ownerAccount)) {
    throw new Error(`Invalid Concordium ownerAccount address: ${input.ownerAccount}`);
  }
  const walletAccount = (input.agentWallet?.trim() || ownerAccount);
  if (!CONCORDIUM_ADDRESS_REGEX.test(walletAccount)) {
    throw new Error(`Invalid Concordium agentWallet address: ${walletAccount}`);
  }
  const agentUri = input.agentUri.trim();
  if (!/^https?:\/\/\S+$/i.test(agentUri)) {
    throw new Error(`agentUri must be a valid HTTP(S) URL: ${input.agentUri}`);
  }

  let resolvedTokenId: bigint | null =
    input.tokenId !== undefined && input.tokenId !== null
      ? parseTokenIdBigInt(input.tokenId)
      : null;
  let resolvedTokenAddress: string | null =
    typeof input.tokenAddress === "string" && input.tokenAddress.trim().length > 0
      ? input.tokenAddress.trim()
      : null;

  if (resolvedTokenId !== null && !resolvedTokenAddress) {
    resolvedTokenAddress = formatCis8004NetworkTokenAddress(input.network, resolvedTokenId);
  } else if (resolvedTokenAddress && resolvedTokenId === null) {
    const parsed = parseCis2TokenAddress(resolvedTokenAddress);
    resolvedTokenId = parsed.tokenId;
  }

  const registryBaseUrl = (input.registryBaseUrl ?? DEFAULT_AGENT_REGISTRY_REST_URL).replace(
    /\/+$/,
    "",
  );

  const normalizedSubjectDid =
    typeof input.subjectDid === "string" && input.subjectDid.trim().length > 0
      ? input.subjectDid.trim()
      : null;
  const normalizedAlsoKnownAs = Array.isArray(input.alsoKnownAs)
    ? input.alsoKnownAs
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim())
    : [];

  const badgeParams: Record<string, unknown> = {
    ...(resolvedTokenAddress
      ? { tokenAddress: `${profile.caip2}/cis-2:${resolvedTokenAddress}` }
      : {}),
    owner: {
      account: `${profile.caip2}:${ownerAccount}`,
    },
    agentWallet: `${profile.caip2}:${walletAccount}`,
    ...(normalizedSubjectDid ? { subjectDid: normalizedSubjectDid } : {}),
    ...(normalizedAlsoKnownAs.length > 0 ? { alsoKnownAs: normalizedAlsoKnownAs } : {}),
    contracts: {
      cis8004: profile.cis8004Caip,
      cis8: profile.cis8Caip,
    },
    verify:
      "Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.",
    verification: {
      service: "Concordium Agent Registry",
      ...(resolvedTokenAddress
        ? { verifyUrl: `${registryBaseUrl}/v1/check-badge/${resolvedTokenAddress}?network=${input.network}` }
        : {}),
      mcp: `${registryBaseUrl}/mcp`,
      docs: "https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html",
    },
  };

  const skills = (input.skills ?? []).map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    tags: [...(skill.tags ?? [])],
  }));

  const card: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    url: input.invocationUrl?.trim() || agentUri,
    version: input.version ?? "0.1.0",
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    authentication: {
      schemes: ["x402"],
    },
    skills,
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [
        {
          uri: CONCORDIUM_BADGE_EXTENSION_URI,
          description:
            "Verified by Concordium badge — on-chain agent registration in a CIS-8004 registry",
          required: true,
          params: badgeParams,
        },
      ],
    },
    ...(input.provider
      ? {
          provider: {
            organization: input.provider.organization,
            ...(input.provider.url ? { url: input.provider.url } : {}),
          },
        }
      : {}),
    ...(input.documentationUrl ? { documentationUrl: input.documentationUrl } : {}),
    ...(resolvedTokenId !== null
      ? {
          registrations: [
            {
              agentId:
                resolvedTokenId <= BigInt(Number.MAX_SAFE_INTEGER)
                  ? Number(resolvedTokenId)
                  : resolvedTokenId.toString(),
              agentRegistry: profile.cis8004Caip,
            },
          ],
        }
      : {}),
  };

  const rawJson = JSON.stringify(card, null, 2);
  const rawBytes = new Uint8Array(Buffer.from(rawJson, "utf8"));
  const metadataHashHex = computeAgentCardMetadataHash(rawBytes);

  return {
    network: input.network,
    card,
    rawJson,
    rawBytes,
    metadataHashHex,
    tokenAddress: resolvedTokenAddress,
    tokenId: resolvedTokenId,
    agentUri,
    ownerAccount,
  };
}

function encodeOptionString(value: string | null | undefined): Buffer {
  if (value === null || value === undefined) {
    return Buffer.from([0x00]);
  }
  const utf8 = Buffer.from(value, "utf8");
  const header = Buffer.alloc(5);
  header[0] = 0x01;
  header.writeUInt32LE(utf8.length, 1);
  return Buffer.concat([header, utf8]);
}

function normalizeOptionalHash32(metadataHashHex: string | null | undefined): string | null {
  if (metadataHashHex === null || metadataHashHex === undefined) {
    return null;
  }
  const normalized = metadataHashHex.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new Error(
      `metadataHashHex must be a 64-character hex SHA-256 digest, got: ${metadataHashHex}`,
    );
  }
  return normalized;
}

function encodeOptionHash32(metadataHashHex: string | null | undefined): Buffer {
  const normalized = normalizeOptionalHash32(metadataHashHex);
  if (!normalized) {
    return Buffer.from([0x00]);
  }
  return Buffer.concat([Buffer.from([0x01]), Buffer.from(normalized, "hex")]);
}

function encodeInitialMetadataList(
  entries: readonly Cis8004InitialMetadataEntry[] | null | undefined,
): Buffer {
  const list = entries ?? [];
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(list.length, 0);
  if (list.length === 0) {
    return countBuf;
  }
  const parts: Buffer[] = [countBuf];
  for (const item of list) {
    if (!item.key || Buffer.byteLength(item.key, "utf8") > 64) {
      throw new Error(`Metadata key must be 1..64 UTF-8 bytes: ${item.key}`);
    }
    const cleanHex = item.valueHex.trim().replace(/^0x/i, "");
    if (cleanHex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(cleanHex)) {
      throw new Error(`Metadata valueHex must be valid even-length hex: ${item.valueHex}`);
    }
    const keyBytes = Buffer.from(item.key, "utf8");
    const keyLen = Buffer.alloc(4);
    keyLen.writeUInt32LE(keyBytes.length, 0);

    const valBytes = Buffer.from(cleanHex, "hex");
    const valLen = Buffer.alloc(4);
    valLen.writeUInt32LE(valBytes.length, 0);

    parts.push(keyLen, keyBytes, valLen, valBytes);
  }
  return Buffer.concat(parts);
}

/**
 * Offline deterministic serializer for `CIS-8004.register`.
 *
 * Binary layout (verified byte-for-byte against `concordium-agent-registry-mcp` `build_register`):
 *   `[Option<String> agent_uri] + [Option<[u8; 32]> metadata_hash] + [Option<ExternalReference> = None (0x00)] + [Vec<(String, Vec<u8>)> initial_metadata]`
 */
export function buildCis8004RegisterPayload(
  input: BuildCis8004RegisterInput,
): BuiltCis8004ContractCall {
  const sender = input.sender.trim();
  if (!CONCORDIUM_ADDRESS_REGEX.test(sender)) {
    throw new Error(`Invalid Concordium sender address: ${input.sender}`);
  }
  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const defaultContract = parseContractPair(profile.cis8004Index);
  const contractAddress = {
    index: input.contractIndexOverride ?? defaultContract.index,
    subindex: input.contractSubindexOverride ?? defaultContract.subindex,
  };

  const agentUri = input.agentUri ?? null;
  const normalizedHash = normalizeOptionalHash32(input.metadataHashHex);
  const externalRefNone = Buffer.from([0x00]);
  const metadataBuf = encodeInitialMetadataList(input.initialMetadata);

  const fullBuf = Buffer.concat([
    encodeOptionString(agentUri),
    encodeOptionHash32(normalizedHash),
    externalRefNone,
    metadataBuf,
  ]);

  return {
    network: input.network,
    contractAddress,
    receiveName: "CIS-8004.register",
    parameterHex: fullBuf.toString("hex"),
    parameterBytes: new Uint8Array(fullBuf),
    parameterJson: {
      agent_uri: agentUri !== null ? { Some: [agentUri] } : { None: [] },
      metadata_hash: normalizedHash !== null ? { Some: [normalizedHash] } : { None: [] },
      external_reference: { None: [] },
      initial_metadata: (input.initialMetadata ?? []).map((m) => ({
        key: m.key,
        value_hex: m.valueHex.toLowerCase(),
      })),
    },
    suggestedEnergy: CIS8004_SUGGESTED_ENERGY,
    sender,
  };
}

/**
 * Offline deterministic serializer for `CIS-8004.setAgentURI`.
 *
 * Binary layout (verified byte-for-byte against `concordium-agent-registry-mcp` `build_set_agent_uri`):
 *   `[TokenIdU64: 0x08 + u64LE token_id] + [Option<String> agent_uri] + [Option<[u8; 32]> metadata_hash]`
 */
export function buildCis8004SetAgentUriPayload(
  input: BuildCis8004SetAgentUriInput,
): BuiltCis8004ContractCall & { tokenId: string; tokenIdHex: string } {
  if (input.sender !== undefined && !CONCORDIUM_ADDRESS_REGEX.test(input.sender.trim())) {
    throw new Error(`Invalid Concordium sender address: ${input.sender}`);
  }
  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const defaultContract = parseContractPair(profile.cis8004Index);
  const contractAddress = {
    index: input.contractIndexOverride ?? defaultContract.index,
    subindex: input.contractSubindexOverride ?? defaultContract.subindex,
  };

  const tokenId = parseTokenIdBigInt(input.tokenId);
  const tokenIdLeBytes = encodeTokenIdU64LeBytes(tokenId);
  const tokenIdPrefix = Buffer.concat([Buffer.from([0x08]), tokenIdLeBytes]);
  const agentUri = input.agentUri ?? null;
  const normalizedHash = normalizeOptionalHash32(input.metadataHashHex);

  const fullBuf = Buffer.concat([
    tokenIdPrefix,
    encodeOptionString(agentUri),
    encodeOptionHash32(normalizedHash),
  ]);

  return {
    network: input.network,
    contractAddress,
    receiveName: "CIS-8004.setAgentURI",
    tokenId: tokenId.toString(),
    tokenIdHex: tokenIdLeBytes.toString("hex"),
    parameterHex: fullBuf.toString("hex"),
    parameterBytes: new Uint8Array(fullBuf),
    parameterJson: {
      token_id: tokenIdLeBytes.toString("hex"),
      agent_uri: agentUri !== null ? { Some: [agentUri] } : { None: [] },
      metadata_hash: normalizedHash !== null ? { Some: [normalizedHash] } : { None: [] },
    },
    suggestedEnergy: CIS8004_SUGGESTED_ENERGY,
    ...(input.sender ? { sender: input.sender.trim() } : {}),
  };
}

export interface AgentRegistryMcpClientOptions {
  mcpUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface JsonRpcToolCallResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string }>;
  };
  error?: {
    code?: number;
    message?: string;
  };
}

function parseJsonOrSseEnvelope(rawText: string): JsonRpcToolCallResponse {
  const trimmed = rawText.trim();
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as JsonRpcToolCallResponse;
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i -= 1) {
    const candidate = dataLines[i]!;
    if (candidate.startsWith("{")) {
      return JSON.parse(candidate) as JsonRpcToolCallResponse;
    }
  }
  throw new Error(`Unrecognized MCP response payload: ${trimmed.slice(0, 160)}`);
}

/**
 * Invokes a tool on the Concordium Agent Registry MCP server (`https://agent-registry-mcp.concordium.com/mcp`)
 * over stateless Streamable HTTP JSON-RPC 2.0.
 */
export async function callAgentRegistryMcpTool<T = Record<string, unknown>>(
  toolName: string,
  args: Record<string, unknown>,
  options: AgentRegistryMcpClientOptions = {},
): Promise<T> {
  const mcpUrl = options.mcpUrl ?? DEFAULT_AGENT_REGISTRY_MCP_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  const response = await fetchImpl(mcpUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: args,
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Agent Registry MCP returned HTTP ${response.status} for tool '${toolName}'.`);
  }

  const text = await response.text();
  const envelope = parseJsonOrSseEnvelope(text);
  if (envelope.error) {
    throw new Error(
      `Agent Registry MCP JSON-RPC error (${envelope.error.code ?? "unknown"}): ${envelope.error.message ?? "Unknown error"}`,
    );
  }
  const contentText = envelope.result?.content?.find((c) => typeof c.text === "string")?.text;
  if (envelope.result?.isError) {
    throw new Error(`Agent Registry MCP tool '${toolName}' returned error: ${contentText ?? "unknown"}`);
  }
  if (!contentText) {
    throw new Error(`Agent Registry MCP tool '${toolName}' returned empty text content.`);
  }
  return JSON.parse(contentText) as T;
}

export class ConcordiumAgentRegistryMcpClient {
  private readonly options: AgentRegistryMcpClientOptions;

  constructor(options: AgentRegistryMcpClientOptions = {}) {
    this.options = options;
  }

  async buildRegister(params: {
    network: ConcordiumNetworkName;
    sender: string;
    agentUri?: string | null;
    metadataHashHex?: string | null;
  }): Promise<{
    network: string;
    contract_address: { index: number; subindex: number };
    receive_name: string;
    parameter_hex: string;
    suggested_energy: number;
  }> {
    return await callAgentRegistryMcpTool(
      "build_register",
      {
        network: params.network,
        sender: params.sender,
        agent_uri: params.agentUri ?? null,
        metadata_hash_hex: params.metadataHashHex ?? null,
      },
      this.options,
    );
  }

  async buildSetAgentUri(params: {
    network: ConcordiumNetworkName;
    tokenId: bigint | number | string;
    agentUri?: string | null;
    metadataHashHex?: string | null;
    sender?: string;
  }): Promise<{
    network: string;
    contract_address: { index: number; subindex: number };
    receive_name: string;
    parameter_hex: string;
    suggested_energy: number;
  }> {
    return await callAgentRegistryMcpTool(
      "build_set_agent_uri",
      {
        network: params.network,
        token_id: String(params.tokenId),
        agent_uri: params.agentUri ?? null,
        metadata_hash_hex: params.metadataHashHex ?? null,
        ...(params.sender ? { sender: params.sender } : {}),
      },
      this.options,
    );
  }

  async checkBadge(params: {
    id: string;
    network: ConcordiumNetworkName;
  }): Promise<AgentRegistryCheckBadgeResponse> {
    return await callAgentRegistryMcpTool(
      "check_badge",
      {
        id: params.id,
        network: params.network,
      },
      this.options,
    );
  }
}

const ED25519_PKCS8_SEED_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * Signs arbitrary raw bytes using a 32-byte Concordium Ed25519 private key hex string
 * (pure Ed25519 with NO Concordium `signMessage` account/domain prefix).
 */
export function signEd25519RawHex(
  message: Uint8Array | string,
  privateKeyHex: string,
): string {
  const normalizedKey = privateKeyHex.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalizedKey)) {
    throw new Error("privateKeyHex must be a 64-character hex Ed25519 seed.");
  }
  const msgBytes =
    typeof message === "string"
      ? Buffer.from(message.trim().replace(/^0x/i, ""), "hex")
      : Buffer.from(message);
  const privKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_SEED_PREFIX, Buffer.from(normalizedKey, "hex")]),
    format: "der",
    type: "pkcs8",
  });
  return nodeCryptoSign(null, msgBytes, privKey).toString("hex");
}

/**
 * Offline deterministic serializer for the 162-byte `CIS-8004/v1/setAgentWallet`
 * canonical signing payload (verified byte-for-byte against `set_agent_wallet_canonical_bytes`).
 */
export function buildCis8004SetAgentWalletCanonicalBytes(
  input: BuildCis8004SetAgentWalletCanonicalBytesInput,
): BuiltCis8004SetAgentWalletCanonicalBytes {
  const ownerAccount = input.ownerAccount.trim();
  const newWalletAccount = input.newWalletAccount.trim();
  if (!CONCORDIUM_ADDRESS_REGEX.test(ownerAccount)) {
    throw new Error(`Invalid Concordium ownerAccount address: ${input.ownerAccount}`);
  }
  if (!CONCORDIUM_ADDRESS_REGEX.test(newWalletAccount)) {
    throw new Error(`Invalid Concordium newWalletAccount address: ${input.newWalletAccount}`);
  }

  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const defaultContract = parseContractPair(profile.cis8004Index);
  const contractAddress = {
    index: input.contractIndexOverride ?? defaultContract.index,
    subindex: input.contractSubindexOverride ?? defaultContract.subindex,
  };
  const genesisHashHex = (
    input.genesisHashHexOverride?.trim().replace(/^0x/i, "").toLowerCase() ||
    CONCORDIUM_GENESIS_HASH_HEX[input.network]
  );
  if (!/^[0-9a-f]{64}$/.test(genesisHashHex)) {
    throw new Error(`Invalid 32-byte genesisHashHex: ${genesisHashHex}`);
  }

  const tokenId = parseTokenIdBigInt(input.tokenId);
  const nonce = parseTokenIdBigInt(input.walletSetNonce);
  const deadline = parseTokenIdBigInt(input.deadlineUnixMs);

  const prefixBuf = Buffer.from(CIS8004_SET_AGENT_WALLET_DOMAIN_PREFIX, "utf8");
  const tokenBuf = encodeTokenIdU64LeBytes(tokenId);
  const ownerBuf = Buffer.from(
    AccountAddress.toBuffer(AccountAddress.fromBase58(ownerAccount)),
  );
  const newWalletBuf = Buffer.from(
    AccountAddress.toBuffer(AccountAddress.fromBase58(newWalletAccount)),
  );
  const nonceBuf = encodeTokenIdU64LeBytes(nonce);
  const deadlineBuf = encodeTokenIdU64LeBytes(deadline);
  const contractBuf = Buffer.alloc(16);
  contractBuf.writeBigUInt64LE(BigInt(contractAddress.index), 0);
  contractBuf.writeBigUInt64LE(BigInt(contractAddress.subindex), 8);
  const genesisBuf = Buffer.from(genesisHashHex, "hex");

  const fullBuf = Buffer.concat([
    prefixBuf,
    tokenBuf,
    ownerBuf,
    newWalletBuf,
    nonceBuf,
    deadlineBuf,
    contractBuf,
    genesisBuf,
  ]);

  return {
    network: input.network,
    byteLength: fullBuf.length,
    bytes: new Uint8Array(fullBuf),
    bytesHex: fullBuf.toString("hex"),
    tokenId: tokenId.toString(),
    ownerAccount,
    newWalletAccount,
    walletSetNonce: nonce.toString(),
    deadlineUnixMs: deadline.toString(),
    contractAddress,
    genesisHashHex,
  };
}

/**
 * Offline deterministic serializer for `CIS-8004.setAgentWallet`
 * (verified byte-for-byte against `concordium-agent-registry-mcp` `build_set_agent_wallet`).
 */
export function buildCis8004SetAgentWalletPayload(
  input: BuildCis8004SetAgentWalletInput,
): BuiltCis8004ContractCall & { tokenId: string; tokenIdHex: string } {
  const newWalletAccount = input.newWalletAccount.trim();
  if (!CONCORDIUM_ADDRESS_REGEX.test(newWalletAccount)) {
    throw new Error(`Invalid Concordium newWalletAccount address: ${input.newWalletAccount}`);
  }
  if (input.sender !== undefined && !CONCORDIUM_ADDRESS_REGEX.test(input.sender.trim())) {
    throw new Error(`Invalid Concordium sender address: ${input.sender}`);
  }
  const cleanSig = input.signatureHex.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(cleanSig)) {
    throw new Error("signatureHex must be a 64-byte (128 hex character) Ed25519 signature.");
  }

  const profile = CONCORDIUM_CHAIN_PROFILES[input.network];
  const defaultContract = parseContractPair(profile.cis8004Index);
  const contractAddress = {
    index: input.contractIndexOverride ?? defaultContract.index,
    subindex: input.contractSubindexOverride ?? defaultContract.subindex,
  };

  const tokenId = parseTokenIdBigInt(input.tokenId);
  const deadline = parseTokenIdBigInt(input.deadlineUnixMs);
  const tokenLeBytes = encodeTokenIdU64LeBytes(tokenId);
  const newWalletBytes = Buffer.from(
    AccountAddress.toBuffer(AccountAddress.fromBase58(newWalletAccount)),
  );
  const deadlineLeBytes = encodeTokenIdU64LeBytes(deadline);

  // AccountSignatures map {0: {0: Ed25519(64B)}} => [1, 0, 1, 0, 0] + 64B = 69 bytes
  const wrappedAccountSignatures = Buffer.concat([
    Buffer.from([0x01, 0x00, 0x01, 0x00, 0x00]),
    Buffer.from(cleanSig, "hex"),
  ]);
  const sigLenBuf = Buffer.alloc(4);
  sigLenBuf.writeUInt32LE(wrappedAccountSignatures.length, 0);

  const fullBuf = Buffer.concat([
    Buffer.from([0x08]),
    tokenLeBytes,
    newWalletBytes,
    deadlineLeBytes,
    sigLenBuf,
    wrappedAccountSignatures,
  ]);

  return {
    network: input.network,
    contractAddress,
    receiveName: "CIS-8004.setAgentWallet",
    tokenId: tokenId.toString(),
    tokenIdHex: tokenLeBytes.toString("hex"),
    parameterHex: fullBuf.toString("hex"),
    parameterBytes: new Uint8Array(fullBuf),
    parameterJson: {
      token_id: tokenLeBytes.toString("hex"),
      new_wallet: newWalletAccount,
      deadline: deadline.toString(),
      signature: Array.from(wrappedAccountSignatures),
    },
    suggestedEnergy: CIS8004_SUGGESTED_ENERGY,
    ...(input.sender ? { sender: input.sender.trim() } : {}),
  };
}

/**
 * Extracts a CIS-8004 `TokenIdU64` from raw CIS-2/CIS-8004 contract event logs or invoke `returnValue`.
 *
 * Supported prefixes:
 * - Return value from `CIS-8004.register`: `[0x08][u64 LE]` (9 bytes)
 * - CIS-2 Mint event: `[0xfe][0x08][u64 LE]...`
 * - CIS-8004 AgentRegistered event: `[0xf0][0x08][u64 LE]...`
 */
export function extractCis8004TokenIdFromLogs(
  contractEventsHex: readonly string[],
  returnValueHex?: string | null,
): bigint | null {
  if (typeof returnValueHex === "string") {
    const cleanRet = returnValueHex.trim().replace(/^0x/i, "").toLowerCase();
    if (cleanRet.length === 18 && cleanRet.startsWith("08")) {
      const idBytes = Buffer.from(cleanRet.slice(2, 18), "hex");
      return idBytes.readBigUInt64LE(0);
    }
  }
  for (const rawHex of contractEventsHex) {
    const clean = rawHex.trim().replace(/^0x/i, "").toLowerCase();
    if (
      clean.length >= 20 &&
      (clean.startsWith("fe08") || clean.startsWith("f008") || clean.startsWith("f508"))
    ) {
      const idBytes = Buffer.from(clean.slice(4, 20), "hex");
      return idBytes.readBigUInt64LE(0);
    }
  }
  return null;
}

function createCis8004GrpcClient(
  network: ConcordiumNetworkName,
  opts?: Cis8004GrpcConnectionOptions,
): ConcordiumGRPCNodeClient {
  const profile = CONCORDIUM_CHAIN_PROFILES[network];
  const [defaultHost, defaultPort] = parseGrpcUrl(profile.grpcEndpoint);
  const host = opts?.grpcHost ?? defaultHost;
  const port = opts?.grpcPort ?? defaultPort;
  const creds =
    opts?.grpcUseTls !== false
      ? grpcCredentials.createSsl()
      : grpcCredentials.createInsecure();
  return new ConcordiumGRPCNodeClient(host, port, creds);
}

/**
 * Queries the current `wallet_set_nonce` for `tokenId` directly from `CIS-8004.getAgentWalletNonce` over gRPC.
 */
export async function queryCis8004AgentWalletNonce(
  params: {
    network: ConcordiumNetworkName;
    tokenId: bigint | number | string;
    contractIndexOverride?: number;
    contractSubindexOverride?: number;
  } & Cis8004GrpcConnectionOptions,
): Promise<bigint> {
  const profile = CONCORDIUM_CHAIN_PROFILES[params.network];
  const defaultContract = parseContractPair(profile.cis8004Index);
  const contractIndex = BigInt(params.contractIndexOverride ?? defaultContract.index);
  const contractSubindex = BigInt(params.contractSubindexOverride ?? defaultContract.subindex);
  const tokenId = parseTokenIdBigInt(params.tokenId);
  const paramBuf = Buffer.concat([Buffer.from([0x08]), encodeTokenIdU64LeBytes(tokenId)]);

  const grpc = createCis8004GrpcClient(params.network, params);
  const res = await grpc.invokeContract({
    contract: ContractAddress.create(contractIndex, contractSubindex),
    method: ReceiveName.fromString("CIS-8004.getAgentWalletNonce"),
    parameter: Parameter.fromHexString(paramBuf.toString("hex")),
    energy: Energy.create(10_000n),
  });
  if (res.tag !== "success" || !res.returnValue) {
    throw new Error(
      `CIS-8004.getAgentWalletNonce invocation failed for token_id=${tokenId.toString()}.`,
    );
  }
  const retBuf = Buffer.from(res.returnValue.buffer);
  if (retBuf.length === 0 || retBuf[0] === 0x00) {
    throw new Error(
      `CIS-8004 token_id=${tokenId.toString()} was not found on ${params.network}.`,
    );
  }
  if (retBuf[0] === 0x01 && retBuf.length >= 9) {
    return retBuf.readBigUInt64LE(1);
  }
  throw new Error(
    `Unexpected CIS-8004.getAgentWalletNonce return value hex: ${retBuf.toString("hex")}`,
  );
}

/**
 * Submits a signed `CIS-8004` contract update transaction (`register`, `setAgentURI`, or `setAgentWallet`),
 * waits for ConcordiumBFT finalization, verifies on-chain success, and extracts any minted `tokenId`/`tokenAddress`.
 */
export async function submitCis8004ContractCall(
  params: {
    call: BuiltCis8004ContractCall;
    senderAddress: string;
    senderPrivateKeyHex: string;
    dryRunFirst?: boolean;
  } & Cis8004GrpcConnectionOptions,
): Promise<OnChainCis8004TransactionReceipt> {
  const senderAddress = params.senderAddress.trim();
  if (!CONCORDIUM_ADDRESS_REGEX.test(senderAddress)) {
    throw new Error(`Invalid Concordium senderAddress: ${params.senderAddress}`);
  }
  const normalizedPriv = params.senderPrivateKeyHex.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(normalizedPriv)) {
    throw new Error("senderPrivateKeyHex must be a 64-character hex Ed25519 private key.");
  }

  const grpc = createCis8004GrpcClient(params.call.network, params);
  const senderAccount = AccountAddress.fromBase58(senderAddress);
  const contractAddr = ContractAddress.create(
    BigInt(params.call.contractAddress.index),
    BigInt(params.call.contractAddress.subindex),
  );
  const receiveName = ReceiveName.fromString(params.call.receiveName);
  const message = Parameter.fromHexString(params.call.parameterHex);
  const maxEnergy = BigInt(params.maxEnergy ?? params.call.suggestedEnergy);

  let dryRunReturnHex: string | null = null;
  if (params.dryRunFirst !== false) {
    const sim = await grpc.invokeContract({
      invoker: senderAccount,
      contract: contractAddr,
      amount: CcdAmount.zero(),
      method: receiveName,
      parameter: message,
      energy: Energy.create(maxEnergy),
    });
    if (sim.tag !== "success") {
      const rejectCode = "reason" in sim ? JSON.stringify(sim.reason) : "unknown";
      throw new Error(
        `Pre-flight simulation for ${params.call.receiveName} failed on ${params.call.network}: ${rejectCode}`,
      );
    }
    if (sim.returnValue) {
      dryRunReturnHex = Buffer.from(sim.returnValue.buffer).toString("hex");
    }
  }

  const nextNonce = await grpc.getNextAccountNonce(senderAccount);
  const expirySeconds = params.expirySeconds ?? 300;
  const expiryEpoch = Math.floor(Date.now() / 1000) + expirySeconds;

  const signable = Transaction.updateContract(
    {
      amount: CcdAmount.zero(),
      address: contractAddr,
      receiveName,
      message,
    },
    Energy.create(maxEnergy),
  )
    .addMetadata({
      sender: senderAccount,
      nonce: nextNonce.nonce,
      expiry: TransactionExpiry.fromEpochSeconds(expiryEpoch),
    })
    .build();

  const finalizedTx = await Transaction.signAndFinalize(
    signable,
    buildBasicAccountSigner(normalizedPriv),
  );
  const submittedHash = await grpc.sendTransaction(finalizedTx);
  const txHashHex = submittedHash.toString();

  const finalizationTimeoutMs =
    params.finalizationTimeoutMs ?? DEFAULT_FINALIZATION_TIMEOUT_MS;
  const outcome = await grpc.waitForTransactionFinalization(
    submittedHash,
    finalizationTimeoutMs,
  );

  if (!outcome.summary) {
    throw new Error(
      `On-chain transaction ${txHashHex} (${params.call.receiveName}) returned an empty block item summary.`,
    );
  }
  const summaryRecord = outcome.summary as unknown as Record<string, unknown>;
  if (summaryRecord.transactionType === "failed") {
    const rejectReason = summaryRecord.rejectReason
      ? JSON.stringify(summaryRecord.rejectReason, (_k, v) =>
          typeof v === "bigint" ? v.toString() : v,
        )
      : "unknown_reject_reason";
    throw new Error(
      `On-chain transaction ${txHashHex} (${params.call.receiveName}) failed: ${rejectReason}`,
    );
  }

  const updateLogs = getSummaryContractUpdateLogs(outcome.summary);
  const contractEventsHex: string[] = [];
  for (const logGroup of updateLogs) {
    if (!logGroup) continue;
    for (const ev of logGroup.events) {
      const evObj = ev as unknown as { buffer?: Uint8Array; toString?: () => string };
      if (evObj.buffer instanceof Uint8Array) {
        contractEventsHex.push(Buffer.from(evObj.buffer).toString("hex"));
      } else if (typeof evObj.toString === "function") {
        contractEventsHex.push(evObj.toString());
      }
    }
  }

  const extractedTokenId =
    params.call.receiveName === "CIS-8004.register"
      ? extractCis8004TokenIdFromLogs(contractEventsHex, dryRunReturnHex)
      : null;

  const mintedTokenAddress =
    extractedTokenId !== null
      ? formatCis2TokenAddress({
          contractIndex: params.call.contractAddress.index,
          contractSubindex: params.call.contractAddress.subindex,
          tokenId: extractedTokenId,
        })
      : null;

  const costRaw = summaryRecord.cost;
  let costMicroCcd = "0";
  if (typeof costRaw === "bigint" || typeof costRaw === "number" || typeof costRaw === "string") {
    costMicroCcd = String(costRaw);
  } else if (
    costRaw &&
    typeof costRaw === "object" &&
    "microCcdAmount" in costRaw &&
    (costRaw as { microCcdAmount?: unknown }).microCcdAmount !== undefined
  ) {
    costMicroCcd = String((costRaw as { microCcdAmount: bigint | number | string }).microCcdAmount);
  }
  const energyObj = summaryRecord.energyCost as { value?: bigint | number } | undefined;
  const energyCost = energyObj?.value !== undefined ? Number(energyObj.value) : 0;

  return {
    network: params.call.network,
    receiveName: params.call.receiveName,
    sender: senderAddress,
    contractAddress: params.call.contractAddress,
    txHash: txHashHex,
    blockHash: outcome.blockHash.toString(),
    energyCost,
    costMicroCcd,
    contractEventsHex,
    mintedTokenId: extractedTokenId !== null ? extractedTokenId.toString() : null,
    mintedTokenAddress,
  };
}

/**
 * End-to-end on-chain provisioning workflow for a `CIS-8004` institutional agent:
 * 1. Mints a new `CIS-8004` NFT via `CIS-8004.register` and extracts its canonical `tokenId` and `tokenAddress`.
 * 2. Builds the final conformant A2A `agent-card.json` embedding `tokenId` + `tokenAddress` + `concordium-badge/v1`
 *    and computes its exact SHA-256 `metadataHashHex`.
 * 3. Commits `(agentUri, metadataHashHex)` on-chain via `CIS-8004.setAgentURI`.
 * 4. If `agentWalletAddress` differs from `ownerAddress` and `agentWalletPrivateKeyHex` is provided,
 *    binds the designated payment wallet on-chain via `CIS-8004.setAgentWallet`.
 */
export async function registerAndConfigureCis8004AgentOnChain(
  params: {
    cardInput: Omit<BuildCis8004AgentCardInput, "tokenId" | "tokenAddress" | "ownerAccount" | "agentWallet">;
    ownerAddress: string;
    ownerPrivateKeyHex: string;
    agentWalletAddress?: string | null;
    agentWalletPrivateKeyHex?: string | null;
    walletSignatureDeadlineMs?: number;
  } & Cis8004GrpcConnectionOptions,
): Promise<{
  network: ConcordiumNetworkName;
  tokenId: string;
  tokenAddress: string;
  ownerAddress: string;
  agentWalletAddress: string;
  agentCard: BuiltCis8004AgentCard;
  registerTx: OnChainCis8004TransactionReceipt;
  setAgentUriTx: OnChainCis8004TransactionReceipt;
  setAgentWalletTx: OnChainCis8004TransactionReceipt | null;
}> {
  const network = params.cardInput.network;
  const ownerAddress = params.ownerAddress.trim();
  const effectiveWallet = params.agentWalletAddress?.trim() || ownerAddress;

  // Step 1: Mint token via CIS-8004.register (initial URI set, finalized hash updated in Step 3 once tokenId is known)
  const regCall = buildCis8004RegisterPayload({
    network,
    sender: ownerAddress,
    agentUri: params.cardInput.agentUri,
    metadataHashHex: null,
  });
  const registerTx = await submitCis8004ContractCall({
    call: regCall,
    senderAddress: ownerAddress,
    senderPrivateKeyHex: params.ownerPrivateKeyHex,
    grpcHost: params.grpcHost,
    grpcPort: params.grpcPort,
    grpcUseTls: params.grpcUseTls,
    finalizationTimeoutMs: params.finalizationTimeoutMs,
    expirySeconds: params.expirySeconds,
    maxEnergy: params.maxEnergy,
  });

  if (!registerTx.mintedTokenId || !registerTx.mintedTokenAddress) {
    throw new Error(
      `CIS-8004.register succeeded (${registerTx.txHash}) but minted tokenId could not be extracted from contract logs.`,
    );
  }

  // Step 2: Build the exact final Agent Card containing the minted tokenId & tokenAddress
  const finalCard = buildCis8004AgentCard({
    ...params.cardInput,
    ownerAccount: ownerAddress,
    agentWallet: effectiveWallet,
    tokenId: registerTx.mintedTokenId,
    tokenAddress: registerTx.mintedTokenAddress,
  });

  // Step 3: Commit exact (agentUri, metadataHashHex) via CIS-8004.setAgentURI
  const setUriCall = buildCis8004SetAgentUriPayload({
    network,
    tokenId: registerTx.mintedTokenId,
    agentUri: finalCard.agentUri,
    metadataHashHex: finalCard.metadataHashHex,
    sender: ownerAddress,
  });
  const setAgentUriTx = await submitCis8004ContractCall({
    call: setUriCall,
    senderAddress: ownerAddress,
    senderPrivateKeyHex: params.ownerPrivateKeyHex,
    grpcHost: params.grpcHost,
    grpcPort: params.grpcPort,
    grpcUseTls: params.grpcUseTls,
    finalizationTimeoutMs: params.finalizationTimeoutMs,
    expirySeconds: params.expirySeconds,
    maxEnergy: params.maxEnergy,
  });

  // Step 4: Optionally bind separate agentWallet on-chain via CIS-8004.setAgentWallet
  let setAgentWalletTx: OnChainCis8004TransactionReceipt | null = null;
  if (effectiveWallet !== ownerAddress && params.agentWalletPrivateKeyHex) {
    const currentWalletNonce = await queryCis8004AgentWalletNonce({
      network,
      tokenId: registerTx.mintedTokenId,
      grpcHost: params.grpcHost,
      grpcPort: params.grpcPort,
      grpcUseTls: params.grpcUseTls,
    });
    const deadlineUnixMs = BigInt(
      Date.now() + (params.walletSignatureDeadlineMs ?? 300_000),
    );
    const canonical = buildCis8004SetAgentWalletCanonicalBytes({
      network,
      tokenId: registerTx.mintedTokenId,
      ownerAccount: ownerAddress,
      newWalletAccount: effectiveWallet,
      walletSetNonce: currentWalletNonce,
      deadlineUnixMs,
    });
    const walletSigHex = signEd25519RawHex(
      canonical.bytes,
      params.agentWalletPrivateKeyHex,
    );
    const setWalletCall = buildCis8004SetAgentWalletPayload({
      network,
      tokenId: registerTx.mintedTokenId,
      newWalletAccount: effectiveWallet,
      deadlineUnixMs,
      signatureHex: walletSigHex,
      sender: ownerAddress,
    });
    setAgentWalletTx = await submitCis8004ContractCall({
      call: setWalletCall,
      senderAddress: ownerAddress,
      senderPrivateKeyHex: params.ownerPrivateKeyHex,
      grpcHost: params.grpcHost,
      grpcPort: params.grpcPort,
      grpcUseTls: params.grpcUseTls,
      finalizationTimeoutMs: params.finalizationTimeoutMs,
      expirySeconds: params.expirySeconds,
      maxEnergy: params.maxEnergy,
    });
  }

  return {
    network,
    tokenId: registerTx.mintedTokenId,
    tokenAddress: registerTx.mintedTokenAddress,
    ownerAddress,
    agentWalletAddress: effectiveWallet,
    agentCard: finalCard,
    registerTx,
    setAgentUriTx,
    setAgentWalletTx,
  };
}
