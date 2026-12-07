import {
  CCD_ASSET_IDENTIFIER,
  CCD_DECIMALS,
  CONCORDIUM_ADDRESS_REGEX,
  CONCORDIUM_MAINNET_CAIP2,
  CONCORDIUM_MAINNET_GRPC,
  CONCORDIUM_TESTNET_CAIP2,
  CONCORDIUM_TESTNET_GRPC,
  DEFAULT_FINALIZATION_TIMEOUT_MS,
  MAX_EXPIRY_OFFSET_SECONDS,
  USDR_TOKEN_ID,
} from "@x402/concordium";

export type ConcordiumNetworkName = "mainnet" | "testnet";

export const CONCORDIUM_BADGE_EXTENSION_URI =
  "https://docs.concordium.com/a2a-extensions/concordium-badge/v1" as const;

export const DEFAULT_AGENT_REGISTRY_REST_URL =
  "https://agent-registry-mcp.concordium.com" as const;

export const RECEIPT_SCHEMA_VERSION = "concordium-didis-receipt/v1" as const;
export const JCS_PROFILE_ID = "rfc8785-binary64-v1" as const;

export const HISTORICAL_REPLAY_DISCLAIMER =
  "Historical replay verifies archived cryptographic bytes at capturedAt only; it does not establish current live DID control, current GLEIF registration status, current on-chain CIS-8004 status, or execution authorization." as const;

export const STANDARD_LIMITATIONS = [
  "Pre-execution check and x402 settlement do not verify off-chain business performance after response delivery.",
  "Organization LEI validation relies on operator-configured X.509 roots and the dated GLEIF Golden Copy snapshot; EU QTSP trusted lists are not checked.",
  "CIS-8004, CIS-8, did:ccd, and x402 are ecosystem/draft specifications, not published ISO/W3C recommendations.",
] as const;

export interface ConcordiumChainProfile {
  readonly network: ConcordiumNetworkName;
  readonly caip2: string;
  readonly cis8004Index: string;
  readonly cis8Index: string;
  readonly cis8004Caip: string;
  readonly cis8Caip: string;
  readonly grpcEndpoint: string;
}

export const CONCORDIUM_GENESIS_HASH_HEX: Readonly<
  Record<ConcordiumNetworkName, string>
> = {
  mainnet: "9dd9ca4d19e9393877d2c44b70f89acbfc0883c2243e5eeaecc0d1cd0503f478",
  testnet: "4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796",
} as const;

export const CONCORDIUM_CHAIN_PROFILES: Readonly<
  Record<ConcordiumNetworkName, ConcordiumChainProfile>
> = {
  mainnet: {
    network: "mainnet",
    caip2: CONCORDIUM_MAINNET_CAIP2,
    cis8004Index: "10082,0",
    cis8Index: "10081,0",
    cis8004Caip: `${CONCORDIUM_MAINNET_CAIP2}:10082.0`,
    cis8Caip: `${CONCORDIUM_MAINNET_CAIP2}:10081.0`,
    grpcEndpoint: CONCORDIUM_MAINNET_GRPC,
  },
  testnet: {
    network: "testnet",
    caip2: CONCORDIUM_TESTNET_CAIP2,
    cis8004Index: "12802,0",
    cis8Index: "12801,0",
    cis8004Caip: `${CONCORDIUM_TESTNET_CAIP2}:12802.0`,
    cis8Caip: `${CONCORDIUM_TESTNET_CAIP2}:12801.0`,
    grpcEndpoint: CONCORDIUM_TESTNET_GRPC,
  },
} as const;

export {
  CCD_ASSET_IDENTIFIER,
  CCD_DECIMALS,
  CONCORDIUM_ADDRESS_REGEX,
  CONCORDIUM_MAINNET_CAIP2,
  CONCORDIUM_MAINNET_GRPC,
  CONCORDIUM_TESTNET_CAIP2,
  CONCORDIUM_TESTNET_GRPC,
  DEFAULT_FINALIZATION_TIMEOUT_MS,
  MAX_EXPIRY_OFFSET_SECONDS,
  USDR_TOKEN_ID,
};
