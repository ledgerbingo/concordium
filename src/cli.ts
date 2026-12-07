#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DidisClient } from "@didis/client";
import {
  buildCis8004AgentCard,
  buildCis8004RegisterPayload,
  buildCis8004SetAgentUriPayload,
  buildCis8004SetAgentWalletCanonicalBytes,
  buildCis8004SetAgentWalletPayload,
  computeAgentCardMetadataHash,
  formatCis8004NetworkTokenAddress,
  parseCis2TokenAddress,
  queryCis8004AgentWalletNonce,
  registerAndConfigureCis8004AgentOnChain,
  signEd25519RawHex,
  submitCis8004ContractCall,
} from "./agent-registry-toolkit.js";
import {
  buildAuditProofPack,
  verifyAuditProofPackOffline,
} from "./audit-proof-pack.js";
import { evaluateBidirectionalBinding } from "./bidirectional-binding.js";
import {
  CONCORDIUM_CHAIN_PROFILES,
  type ConcordiumNetworkName,
} from "./constants.js";
import {
  CounterpartyKillSwitch,
  signKillSwitchWebhook,
  verifyKillSwitchWebhook,
  type KillSwitchReasonCode,
  type SignedKillSwitchWebhook,
} from "./kill-switch.js";
import {
  SANDBOX_AGENT_DID,
  SANDBOX_OPERATOR_ROOT_DID,
  SANDBOX_PAY_TO_ACCOUNT,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_TOKEN_ADDRESS,
  SANDBOX_TOOL_DEFINITION,
  SANDBOX_TOOL_NAME,
  SANDBOX_TOOL_PIN_SHA256,
  createDeterministicConcordiumHarness,
} from "./scenarios.js";
import { createConcordiumTrustedGatewayApp } from "./server.js";
import {
  ConcordiumSpendPolicyGuard,
  DEFAULT_ASSET_PROFILES,
  parseHumanAmountToAtomic,
} from "./spend-policy-guard.js";
import type { AuditReceipt } from "./types.js";
import { createWorkbenchRouteHandler } from "./workbench-routes.js";
import { createConcordiumX402Gate } from "./x402-gateway.js";

export const SUPPORTED_CLI_COMMANDS = [
  "serve",
  "parse-token",
  "format-token",
  "build-card",
  "build-register",
  "build-set-uri",
  "register-onchain",
  "set-uri-onchain",
  "set-wallet-onchain",
  "killswitch-sign",
  "killswitch-verify",
  "killswitch-status",
  "spend-check",
  "check-binding",
  "build-proof-pack",
  "verify-proof-pack",
] as const;

export interface CliSubcommandIo {
  writeStdout?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
}

export interface CliSubcommandResult {
  handled: boolean;
  exitCode: number;
  output?: unknown;
}

function parseNetwork(raw: string | undefined): ConcordiumNetworkName {
  return raw === "mainnet" ? "mainnet" : "testnet";
}

function resolveNetworkCaip2(raw: string | undefined): string {
  if (!raw || raw === "testnet") {
    return CONCORDIUM_CHAIN_PROFILES.testnet.caip2;
  }
  if (raw === "mainnet") {
    return CONCORDIUM_CHAIN_PROFILES.mainnet.caip2;
  }
  return raw.trim();
}

function resolveAssetDecimals(asset: string, explicitDecimals?: string): number {
  if (explicitDecimals !== undefined) {
    const parsed = Number.parseInt(explicitDecimals, 10);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 36) {
      throw new Error(`Invalid --decimals '${explicitDecimals}'; expected integer 0..36.`);
    }
    return parsed;
  }
  const upper = asset.trim().toUpperCase();
  if (upper === "CCD") {
    return DEFAULT_ASSET_PROFILES.CCD.decimals;
  }
  if (upper === "USDR") {
    return DEFAULT_ASSET_PROFILES.USDR.decimals;
  }
  if (upper === "EURR") {
    return DEFAULT_ASSET_PROFILES.EURR.decimals;
  }
  return 6;
}

function formatJsonOutput(value: unknown): string {
  return (
    JSON.stringify(
      value,
      (_k, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ) + "\n"
  );
}

function splitCsv(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export async function runCliSubcommand(
  argv: string[],
  io: CliSubcommandIo = {},
): Promise<CliSubcommandResult> {
  const writeStdout = io.writeStdout ?? ((chunk: string) => process.stdout.write(chunk));
  const fetchImpl = io.fetchImpl ?? fetch;
  const emitJson = (value: unknown, exitCode = 0): CliSubcommandResult => {
    writeStdout(formatJsonOutput(value));
    return {
      handled: true,
      exitCode,
      output: value,
    };
  };

  const sub = argv[0];
  if (!sub || sub === "serve") {
    return { handled: false, exitCode: 0 };
  }

  if (sub === "parse-token") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      allowPositionals: true,
      options: {
        address: { type: "string" },
      },
    });
    const addr = values.address ?? positionals[0];
    if (!addr) {
      throw new Error("Usage: concordium-didis-gateway parse-token <tokenAddress>");
    }
    return emitJson(parseCis2TokenAddress(addr));
  }

  if (sub === "format-token") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        "token-id": { type: "string" },
      },
    });
    if (!values["token-id"]) {
      throw new Error(
        "Usage: concordium-didis-gateway format-token --network testnet|mainnet --token-id <u64>",
      );
    }
    const network = parseNetwork(values.network);
    const tokenAddress = formatCis8004NetworkTokenAddress(network, values["token-id"]);
    return emitJson({
      network,
      tokenId: values["token-id"],
      tokenAddress,
    });
  }

  if (sub === "build-card") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        name: { type: "string", default: "DID.is Institutional FX Counterparty Agent" },
        description: {
          type: "string",
          default:
            "Concordium CIS-8004 + DID.is X.509 LEI & RFC 8785 JCS verified institutional agent.",
        },
        "agent-uri": {
          type: "string",
          default: "https://concordium.did.is/.well-known/agent-card.json",
        },
        "invocation-url": {
          type: "string",
          default: "https://concordium.did.is/v1/agent/invoke",
        },
        owner: { type: "string", default: SANDBOX_SPONSOR_ACCOUNT },
        wallet: { type: "string" },
        "token-id": { type: "string" },
        "token-address": { type: "string" },
        "subject-did": { type: "string" },
        "raw-only": { type: "boolean", default: false },
      },
    });

    const built = buildCis8004AgentCard({
      network: parseNetwork(values.network),
      name: values.name!,
      description: values.description!,
      agentUri: values["agent-uri"]!,
      invocationUrl: values["invocation-url"],
      ownerAccount: values.owner!,
      agentWallet: values.wallet ?? null,
      tokenId: values["token-id"] ?? null,
      tokenAddress: values["token-address"] ?? null,
      ...(values["subject-did"]?.trim()
        ? { subjectDid: values["subject-did"].trim() }
        : {}),
      provider: {
        organization: "DID.is Institutional Verification Adapter",
        url: "https://did.is",
      },
      skills: [
        {
          id: SANDBOX_TOOL_NAME,
          name: "Institutional FX Indicative Quote",
          description: SANDBOX_TOOL_DEFINITION.description,
          tags: ["fx", "lei", "concordium", "x402"],
        },
      ],
    });

    if (values["raw-only"]) {
      writeStdout(built.rawJson + "\n");
      return {
        handled: true,
        exitCode: 0,
        output: built.card,
      };
    }

    return emitJson({
      network: built.network,
      agentUri: built.agentUri,
      ownerAccount: built.ownerAccount,
      tokenId: built.tokenId,
      tokenAddress: built.tokenAddress,
      metadataHashHex: built.metadataHashHex,
      card: built.card,
    });
  }

  if (sub === "build-register") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        sender: { type: "string" },
        "agent-uri": { type: "string" },
        "metadata-hash": { type: "string" },
      },
    });
    if (!values.sender) {
      throw new Error(
        "Usage: concordium-didis-gateway build-register --sender <ConcordiumAddress> [--network testnet|mainnet] [--agent-uri <url>] [--metadata-hash <sha256hex>]",
      );
    }
    const built = buildCis8004RegisterPayload({
      network: parseNetwork(values.network),
      sender: values.sender,
      agentUri: values["agent-uri"] ?? null,
      metadataHashHex: values["metadata-hash"] ?? null,
    });
    const { parameterBytes: _bytes, ...printable } = built;
    return emitJson(printable);
  }

  if (sub === "build-set-uri") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        "token-id": { type: "string" },
        "agent-uri": { type: "string" },
        "metadata-hash": { type: "string" },
        sender: { type: "string" },
      },
    });
    if (!values["token-id"]) {
      throw new Error(
        "Usage: concordium-didis-gateway build-set-uri --token-id <u64> [--network testnet|mainnet] [--agent-uri <url>] [--metadata-hash <sha256hex>] [--sender <ConcordiumAddress>]",
      );
    }
    const built = buildCis8004SetAgentUriPayload({
      network: parseNetwork(values.network),
      tokenId: values["token-id"],
      agentUri: values["agent-uri"] ?? null,
      metadataHashHex: values["metadata-hash"] ?? null,
      sender: values.sender,
    });
    const { parameterBytes: _bytes, ...printable } = built;
    return emitJson(printable);
  }

  if (sub === "register-onchain") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        owner: { type: "string" },
        "owner-key": { type: "string" },
        wallet: { type: "string" },
        "wallet-key": { type: "string" },
        name: { type: "string", default: "DID.is Institutional FX Counterparty Agent" },
        description: {
          type: "string",
          default:
            "Concordium CIS-8004 + DID.is X.509 LEI & RFC 8785 JCS verified institutional agent.",
        },
        "agent-uri": {
          type: "string",
          default: "https://concordium.did.is/.well-known/agent-card.json",
        },
        "invocation-url": {
          type: "string",
          default: "https://concordium.did.is/v1/agent/invoke",
        },
        "subject-did": { type: "string" },
        "card-out": { type: "string" },
        "grpc-host": { type: "string" },
        "grpc-port": { type: "string" },
      },
    });
    const ownerAddress = values.owner ?? process.env.CCD_SPONSOR_ADDRESS?.trim();
    const ownerKey = values["owner-key"] ?? process.env.CCD_SPONSOR_PRIVATE_KEY?.trim();
    if (!ownerAddress || !ownerKey) {
      throw new Error(
        "Usage: concordium-didis-gateway register-onchain --owner <ConcordiumAddress> --owner-key <hexKey> [--wallet <ConcordiumAddress> --wallet-key <hexKey>] [--network testnet|mainnet] [--agent-uri <url>] [--invocation-url <url>] [--subject-did <did>] [--card-out <path>]",
      );
    }
    const walletAddress = values.wallet ?? process.env.CCD_PAY_TO_ADDRESS?.trim() ?? ownerAddress;
    const walletKey = values["wallet-key"] ?? process.env.CCD_PAY_TO_PRIVATE_KEY?.trim() ?? null;
    const network = parseNetwork(values.network);
    const provisioned = await registerAndConfigureCis8004AgentOnChain({
      cardInput: {
        network,
        name: values.name!,
        description: values.description!,
        agentUri: values["agent-uri"]!,
        invocationUrl: values["invocation-url"],
        ...(values["subject-did"]?.trim()
          ? { subjectDid: values["subject-did"].trim() }
          : {}),
        provider: {
          organization: "DID.is Institutional Verification Adapter",
          url: "https://did.is",
        },
        skills: [
          {
            id: SANDBOX_TOOL_NAME,
            name: "Institutional FX Indicative Quote",
            description: SANDBOX_TOOL_DEFINITION.description,
            tags: ["fx", "lei", "concordium", "x402"],
          },
        ],
      },
      ownerAddress,
      ownerPrivateKeyHex: ownerKey,
      agentWalletAddress: walletAddress,
      agentWalletPrivateKeyHex: walletKey,
      ...(values["grpc-host"] ? { grpcHost: values["grpc-host"] } : {}),
      ...(values["grpc-port"] ? { grpcPort: Number.parseInt(values["grpc-port"], 10) } : {}),
    });

    if (values["card-out"]) {
      writeFileSync(values["card-out"], provisioned.agentCard.rawJson + "\n", "utf8");
    }

    return emitJson({
      network: provisioned.network,
      tokenId: provisioned.tokenId,
      tokenAddress: provisioned.tokenAddress,
      ownerAddress: provisioned.ownerAddress,
      agentWalletAddress: provisioned.agentWalletAddress,
      agentUri: provisioned.agentCard.agentUri,
      metadataHashHex: provisioned.agentCard.metadataHashHex,
      registerTx: provisioned.registerTx,
      setAgentUriTx: provisioned.setAgentUriTx,
      setAgentWalletTx: provisioned.setAgentWalletTx,
      card: provisioned.agentCard.card,
    });
  }

  if (sub === "set-uri-onchain") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        "token-id": { type: "string" },
        "token-address": { type: "string" },
        "agent-uri": { type: "string" },
        "metadata-hash": { type: "string" },
        "card-file": { type: "string" },
        sender: { type: "string" },
        "sender-key": { type: "string" },
        "grpc-host": { type: "string" },
        "grpc-port": { type: "string" },
      },
    });
    const senderAddress = values.sender ?? process.env.CCD_SPONSOR_ADDRESS?.trim();
    const senderKey = values["sender-key"] ?? process.env.CCD_SPONSOR_PRIVATE_KEY?.trim();
    const resolvedTokenId =
      values["token-id"] ??
      (values["token-address"]
        ? parseCis2TokenAddress(values["token-address"]).tokenId.toString()
        : null);
    if (!senderAddress || !senderKey || !resolvedTokenId) {
      throw new Error(
        "Usage: concordium-didis-gateway set-uri-onchain (--token-id <u64> | --token-address <addr>) --sender <addr> --sender-key <hexKey> [--agent-uri <url>] [--metadata-hash <sha256> | --card-file <path>]",
      );
    }
    let metadataHashHex = values["metadata-hash"] ?? null;
    if (!metadataHashHex && values["card-file"]) {
      const rawCard = readFileSync(values["card-file"], "utf8").replace(/\r?\n$/, "");
      metadataHashHex = computeAgentCardMetadataHash(rawCard);
    }
    const network = parseNetwork(values.network);
    const call = buildCis8004SetAgentUriPayload({
      network,
      tokenId: resolvedTokenId,
      agentUri: values["agent-uri"] ?? null,
      metadataHashHex,
      sender: senderAddress,
    });
    const receipt = await submitCis8004ContractCall({
      call,
      senderAddress,
      senderPrivateKeyHex: senderKey,
      ...(values["grpc-host"] ? { grpcHost: values["grpc-host"] } : {}),
      ...(values["grpc-port"] ? { grpcPort: Number.parseInt(values["grpc-port"], 10) } : {}),
    });
    return emitJson({
      ...receipt,
      tokenId: resolvedTokenId,
      tokenAddress: formatCis8004NetworkTokenAddress(network, resolvedTokenId),
      agentUri: values["agent-uri"] ?? null,
      metadataHashHex,
    });
  }

  if (sub === "set-wallet-onchain") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        "token-id": { type: "string" },
        "token-address": { type: "string" },
        owner: { type: "string" },
        "owner-key": { type: "string" },
        wallet: { type: "string" },
        "wallet-key": { type: "string" },
        "grpc-host": { type: "string" },
        "grpc-port": { type: "string" },
      },
    });
    const ownerAddress = values.owner ?? process.env.CCD_SPONSOR_ADDRESS?.trim();
    const ownerKey = values["owner-key"] ?? process.env.CCD_SPONSOR_PRIVATE_KEY?.trim();
    const walletAddress = values.wallet ?? process.env.CCD_PAY_TO_ADDRESS?.trim();
    const walletKey = values["wallet-key"] ?? process.env.CCD_PAY_TO_PRIVATE_KEY?.trim();
    const resolvedTokenId =
      values["token-id"] ??
      (values["token-address"]
        ? parseCis2TokenAddress(values["token-address"]).tokenId.toString()
        : null);
    if (!ownerAddress || !ownerKey || !walletAddress || !walletKey || !resolvedTokenId) {
      throw new Error(
        "Usage: concordium-didis-gateway set-wallet-onchain (--token-id <u64> | --token-address <addr>) --owner <addr> --owner-key <hexKey> --wallet <addr> --wallet-key <hexKey>",
      );
    }
    const network = parseNetwork(values.network);
    const grpcOpts = {
      ...(values["grpc-host"] ? { grpcHost: values["grpc-host"] } : {}),
      ...(values["grpc-port"] ? { grpcPort: Number.parseInt(values["grpc-port"], 10) } : {}),
    };
    const nonce = await queryCis8004AgentWalletNonce({
      network,
      tokenId: resolvedTokenId,
      ...grpcOpts,
    });
    const deadlineUnixMs = BigInt(Date.now() + 300_000);
    const canonical = buildCis8004SetAgentWalletCanonicalBytes({
      network,
      tokenId: resolvedTokenId,
      ownerAccount: ownerAddress,
      newWalletAccount: walletAddress,
      walletSetNonce: nonce,
      deadlineUnixMs,
    });
    const sigHex = signEd25519RawHex(canonical.bytes, walletKey);
    const call = buildCis8004SetAgentWalletPayload({
      network,
      tokenId: resolvedTokenId,
      newWalletAccount: walletAddress,
      deadlineUnixMs,
      signatureHex: sigHex,
      sender: ownerAddress,
    });
    const receipt = await submitCis8004ContractCall({
      call,
      senderAddress: ownerAddress,
      senderPrivateKeyHex: ownerKey,
      ...grpcOpts,
    });
    return emitJson({
      ...receipt,
      tokenId: resolvedTokenId,
      tokenAddress: formatCis8004NetworkTokenAddress(network, resolvedTokenId),
      newWalletAccount: walletAddress,
      walletSetNonceUsed: nonce.toString(),
    });
  }

  if (sub === "killswitch-sign") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        secret: { type: "string" },
        action: { type: "string", default: "TRIP" },
        target: { type: "string" },
        "event-id": { type: "string" },
        reason: { type: "string", default: "MANUAL_EMERGENCY_TRIP" },
        detail: { type: "string", default: "Emergency counterparty kill-switch event." },
        "subject-did": { type: "string" },
        "token-address": { type: "string" },
        lei: { type: "string" },
        "emitted-at": { type: "string" },
        timestamp: { type: "string" },
      },
    });
    const webhookSecret = values.secret ?? process.env.KILL_SWITCH_WEBHOOK_SECRET?.trim();
    if (!webhookSecret || !values.target) {
      throw new Error(
        "Usage: concordium-didis-gateway killswitch-sign --target <targetKey> --secret <hmacSecret> [--action TRIP|CLEAR] [--reason <ReasonCode>] [--detail <text>] [--event-id <id>] [--timestamp <epochSec>]",
      );
    }
    const action = values.action === "CLEAR" ? "CLEAR" : "TRIP";
    const emittedAt = values["emitted-at"] ?? new Date().toISOString();
    const eventId = values["event-id"] ?? `ks_cli_${Date.now()}`;
    const timestampEpochSec =
      values.timestamp !== undefined ? Number.parseInt(values.timestamp, 10) : undefined;

    const signed = signKillSwitchWebhook(
      {
        eventId,
        emittedAt,
        action,
        targetKey: values.target,
        ...(values["subject-did"] ? { subjectDid: values["subject-did"] } : {}),
        ...(values["token-address"] ? { tokenAddress: values["token-address"] } : {}),
        ...(values.lei ? { expectedLei: values.lei } : {}),
        reasonCode: values.reason as KillSwitchReasonCode,
        detail: values.detail!,
      },
      webhookSecret,
      timestampEpochSec,
    );
    return emitJson(signed);
  }

  if (sub === "killswitch-verify") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        secret: { type: "string" },
        "webhook-file": { type: "string" },
        body: { type: "string" },
        timestamp: { type: "string" },
        signature: { type: "string" },
        tolerance: { type: "string" },
        now: { type: "string" },
      },
    });
    const webhookSecret = values.secret ?? process.env.KILL_SWITCH_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      throw new Error(
        "Usage: concordium-didis-gateway killswitch-verify --secret <hmacSecret> (--webhook-file <path> | --body <json> --timestamp <sec> --signature <sig>)",
      );
    }

    let body = values.body;
    let timestamp = values.timestamp;
    let signatureHeader = values.signature;

    if (values["webhook-file"]) {
      const parsed = JSON.parse(
        readFileSync(values["webhook-file"], "utf8"),
      ) as Partial<SignedKillSwitchWebhook>;
      body = body ?? parsed.body;
      timestamp = timestamp ?? parsed.timestamp ?? parsed.headers?.["x-didis-timestamp"];
      signatureHeader =
        signatureHeader ??
        parsed.signatureHeader ??
        parsed.headers?.["x-didis-signature-256"];
    }

    if (!body || !timestamp || !signatureHeader) {
      throw new Error(
        "killswitch-verify requires body, timestamp, and signature (either via --webhook-file or --body/--timestamp/--signature).",
      );
    }

    const verified = await verifyKillSwitchWebhook({
      secret: webhookSecret,
      timestamp,
      body,
      signatureHeader,
      ...(values.tolerance !== undefined
        ? { toleranceSeconds: Number.parseInt(values.tolerance, 10) }
        : {}),
      ...(values.now !== undefined
        ? { nowEpochSeconds: Number.parseInt(values.now, 10) }
        : {}),
    });

    return emitJson(verified, verified.valid ? 0 : 1);
  }

  if (sub === "killswitch-status") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        gateway: { type: "string", default: "http://127.0.0.1:8788" },
        target: { type: "string" },
      },
    });
    const base = values.gateway!.replace(/\/+$/, "");
    const query = values.target
      ? `?targetKey=${encodeURIComponent(values.target)}`
      : "";
    const res = await fetchImpl(`${base}/v1/killswitch/status${query}`, {
      method: "GET",
      headers: { accept: "application/json" },
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`GET /v1/killswitch/status failed with HTTP ${res.status}.`);
    }
    return emitJson(payload);
  }

  if (sub === "spend-check") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        network: { type: "string", default: "testnet" },
        "allowed-networks": { type: "string" },
        asset: { type: "string", default: "CCD" },
        decimals: { type: "string" },
        "amount-atomic": { type: "string" },
        amount: { type: "string" },
        "max-per-tx-atomic": { type: "string" },
        "max-per-tx": { type: "string" },
        "max-daily-atomic": { type: "string" },
        "max-daily": { type: "string" },
        "spent-before-atomic": { type: "string" },
        "pay-to": { type: "string", default: SANDBOX_PAY_TO_ACCOUNT },
        "allowed-pay-to": { type: "string" },
        "fee-payer": { type: "string" },
        "allowed-fee-payers": { type: "string" },
      },
    });

    const asset = values.asset!.trim();
    const decimals = resolveAssetDecimals(asset, values.decimals);
    const networkCaip2 = resolveNetworkCaip2(values.network);
    const allowedNetworks = values["allowed-networks"]
      ? splitCsv(values["allowed-networks"]).map((n) => resolveNetworkCaip2(n))
      : [CONCORDIUM_CHAIN_PROFILES.testnet.caip2, CONCORDIUM_CHAIN_PROFILES.mainnet.caip2];

    const requestedAtomic =
      values["amount-atomic"] !== undefined
        ? values["amount-atomic"]
        : values.amount !== undefined
          ? parseHumanAmountToAtomic(values.amount, decimals).toString()
          : null;
    if (requestedAtomic === null) {
      throw new Error(
        "Usage: concordium-didis-gateway spend-check (--amount-atomic <int> | --amount <decimal>) [--asset CCD|USDR|EURR] [--max-per-tx <decimal>] [--max-daily <decimal>] [--pay-to <addr>]",
      );
    }

    const maxPerTxAtomic =
      values["max-per-tx-atomic"] !== undefined
        ? BigInt(values["max-per-tx-atomic"])
        : values["max-per-tx"] !== undefined
          ? parseHumanAmountToAtomic(values["max-per-tx"], decimals)
          : parseHumanAmountToAtomic("100", decimals);

    const maxDailyAtomic =
      values["max-daily-atomic"] !== undefined
        ? BigInt(values["max-daily-atomic"])
        : values["max-daily"] !== undefined
          ? parseHumanAmountToAtomic(values["max-daily"], decimals)
          : parseHumanAmountToAtomic("1000", decimals);

    const allowedPayTo = splitCsv(values["allowed-pay-to"]);
    const allowedFeePayers = splitCsv(values["allowed-fee-payers"]);

    const guard = new ConcordiumSpendPolicyGuard({
      allowedNetworks,
      assetLimits: [
        {
          asset,
          decimals,
          maxPerTxAtomic,
          maxDailyAtomic,
        },
      ],
      ...(allowedPayTo.length > 0 ? { allowedPayToAccounts: allowedPayTo } : {}),
      ...(allowedFeePayers.length > 0 ? { allowedFeePayers } : {}),
    });

    if (values["spent-before-atomic"]) {
      const priorAtomic = BigInt(values["spent-before-atomic"]);
      if (priorAtomic > 0n) {
        const seedGuard = new ConcordiumSpendPolicyGuard({
          allowedNetworks,
          assetLimits: [
            {
              asset,
              decimals,
              maxPerTxAtomic: priorAtomic > maxPerTxAtomic ? priorAtomic : maxPerTxAtomic,
              maxDailyAtomic: priorAtomic + maxDailyAtomic,
            },
          ],
        });
        void seedGuard;
        // Record prior spend against guard (temporarily lift per-tx cap if prior cumulative exceeds single tx cap)
        guard.updateConfig({
          assetLimits: [
            {
              asset,
              decimals,
              maxPerTxAtomic: priorAtomic > maxPerTxAtomic ? priorAtomic : maxPerTxAtomic,
              maxDailyAtomic: priorAtomic > maxDailyAtomic ? priorAtomic : maxDailyAtomic,
            },
          ],
        });
        guard.recordDirectSpend({
          network: networkCaip2,
          asset,
          amountAtomic: priorAtomic,
          payTo: allowedPayTo[0] ?? values["pay-to"]!,
          feePayer: allowedFeePayers[0] ?? values["fee-payer"] ?? null,
        });
        guard.updateConfig({
          assetLimits: [
            {
              asset,
              decimals,
              maxPerTxAtomic,
              maxDailyAtomic,
            },
          ],
        });
      }
    }

    const decision = guard.evaluate({
      network: networkCaip2,
      asset,
      amountAtomic: requestedAtomic,
      payTo: values["pay-to"]!,
      feePayer: values["fee-payer"] ?? null,
    });
    return emitJson(decision, decision.allowed ? 0 : 1);
  }

  if (sub === "check-binding") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        "subject-did": { type: "string" },
        network: { type: "string", default: "testnet" },
        "token-address": { type: "string" },
        owner: { type: "string" },
        "pay-to": { type: "string" },
        "did-doc-file": { type: "string" },
        "card-file": { type: "string" },
        "didis-base-url": { type: "string", default: "https://did.is/api" },
      },
    });

    if (!values["subject-did"]) {
      throw new Error(
        "Usage: concordium-didis-gateway check-binding --subject-did <did> [--network testnet|mainnet] [--token-address <addr>] [--owner <addr>] [--pay-to <addr>] [--did-doc-file <path>] [--card-file <path>]",
      );
    }

    const didDocument = values["did-doc-file"]
      ? (JSON.parse(readFileSync(values["did-doc-file"], "utf8")) as Record<string, unknown>)
      : null;

    let agentCard: unknown;
    if (values["card-file"]) {
      const parsedCardFile = JSON.parse(readFileSync(values["card-file"], "utf8")) as Record<
        string,
        unknown
      >;
      agentCard =
        parsedCardFile && typeof parsedCardFile.card === "object" && parsedCardFile.card !== null
          ? parsedCardFile.card
          : parsedCardFile;
    }

    const didisKey = process.env.DIDIS_API_KEY?.trim();
    const didisClient = didDocument
      ? undefined
      : new DidisClient({
          baseUrl: values["didis-base-url"]!,
          ...(didisKey ? { apiKey: didisKey } : {}),
        });

    const result = await evaluateBidirectionalBinding({
      subjectDid: values["subject-did"],
      network: parseNetwork(values.network),
      expectedTokenAddress: values["token-address"] ?? null,
      onChainOwnerAccount: values.owner ?? null,
      expectedPayToAccount: values["pay-to"] ?? null,
      didDocument,
      ...(didisClient ? { didisClient } : {}),
      agentCard,
    });

    return emitJson(result, result.status === "PASS" ? 0 : 1);
  }

  if (sub === "build-proof-pack") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        "receipt-file": { type: "string" },
        "card-file": { type: "string" },
        "did-doc-file": { type: "string" },
        gateway: { type: "string" },
        "receipt-sha256": { type: "string" },
        out: { type: "string" },
      },
    });

    let proofPack;
    if (values.gateway && values["receipt-sha256"]) {
      const base = values.gateway.replace(/\/+$/, "");
      const res = await fetchImpl(`${base}/v1/audit/proof-pack`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          receiptSha256: values["receipt-sha256"],
          includeKillSwitchSnapshot: true,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        proofPack?: unknown;
        detail?: string;
      } | null;
      if (!res.ok || !body?.proofPack) {
        throw new Error(
          body?.detail ?? `POST /v1/audit/proof-pack failed with HTTP ${res.status}.`,
        );
      }
      proofPack = body.proofPack;
    } else if (values["receipt-file"]) {
      const parsedReceiptFile = JSON.parse(
        readFileSync(values["receipt-file"], "utf8"),
      ) as Record<string, unknown>;
      const receipt = (
        parsedReceiptFile.receipt && typeof parsedReceiptFile.receipt === "object"
          ? parsedReceiptFile.receipt
          : parsedReceiptFile
      ) as AuditReceipt;
      const agentCardRawUtf8 = values["card-file"]
        ? readFileSync(values["card-file"], "utf8")
        : null;
      const didDocument = values["did-doc-file"]
        ? (JSON.parse(readFileSync(values["did-doc-file"], "utf8")) as Record<string, unknown>)
        : null;

      proofPack = buildAuditProofPack({
        receipt,
        agentCardRawUtf8,
        didDocument,
      });
    } else {
      throw new Error(
        "Usage: concordium-didis-gateway build-proof-pack (--receipt-file <path> [--card-file <path>] [--did-doc-file <path>] | --gateway <url> --receipt-sha256 <hex>) [--out <path>]",
      );
    }

    if (values.out) {
      writeFileSync(values.out, formatJsonOutput(proofPack), "utf8");
    }
    return emitJson(proofPack);
  }

  if (sub === "verify-proof-pack") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      allowPositionals: true,
      options: {
        file: { type: "string" },
        json: { type: "string" },
      },
    });
    const filePath = values.file ?? positionals[0];
    let parsedPack: unknown;
    if (values.json) {
      parsedPack = JSON.parse(values.json);
    } else if (filePath) {
      const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
      parsedPack =
        raw && typeof raw.proofPack === "object" && raw.proofPack !== null
          ? raw.proofPack
          : raw;
    } else {
      throw new Error(
        "Usage: concordium-didis-gateway verify-proof-pack (--file <path> | <path> | --json <json>)",
      );
    }

    const verification = verifyAuditProofPackOffline(parsedPack);
    return emitJson(verification, verification.valid ? 0 : 1);
  }

  throw new Error(
    `Unknown command '${sub}'. Supported commands: ${SUPPORTED_CLI_COMMANDS.join(", ")}.`,
  );
}

async function main(): Promise<void> {
  const subResult = await runCliSubcommand(process.argv.slice(2));
  if (subResult.handled) {
    if (subResult.exitCode !== 0) {
      process.exitCode = subResult.exitCode;
    }
    return;
  }

  const host = process.env.HOST?.trim() || "127.0.0.1";
  const port = Number.parseInt(process.env.PORT?.trim() || "8788", 10);
  const network: ConcordiumNetworkName =
    process.env.CCD_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const didisBaseUrl = process.env.DIDIS_BASE_URL?.trim() || "https://did.is/api";
  const didisKey = process.env.DIDIS_API_KEY?.trim() || undefined;
  const operatorRootDid =
    process.env.OPERATOR_ROOT_DID?.trim() || SANDBOX_OPERATOR_ROOT_DID;
  const agentDid = process.env.AGENT_DID?.trim() || SANDBOX_AGENT_DID;
  const payTo = process.env.CCD_PAY_TO_ADDRESS?.trim() || SANDBOX_PAY_TO_ACCOUNT;
  const amount = process.env.CCD_PRICE_ATOMIC?.trim() || "100000";
  const asset = process.env.CCD_ASSET?.trim() || "CCD";

  const sponsorAddress = process.env.CCD_SPONSOR_ADDRESS?.trim();
  const sponsorPrivateKeyHex = process.env.CCD_SPONSOR_PRIVATE_KEY?.trim();
  const facilitatorUrl = process.env.X402_FACILITATOR_URL?.trim();
  const allowSandboxFacilitator = process.env.ALLOW_SANDBOX_FACILITATOR === "1";

  const killSwitchWebhookSecret = process.env.KILL_SWITCH_WEBHOOK_SECRET?.trim() || undefined;
  const didisWatchSecret = process.env.DIDIS_WATCH_WEBHOOK_SECRET?.trim() || undefined;
  const killSwitch = new CounterpartyKillSwitch({
    ...(killSwitchWebhookSecret ? { webhookSecret: killSwitchWebhookSecret } : {}),
  });

  const extraCerts = process.env.TRUSTED_ISSUER_CERT_PEM?.trim()
    ? [process.env.TRUSTED_ISSUER_CERT_PEM.trim()]
    : [SANDBOX_ROOT_CA_PEM];

  const didisClient = new DidisClient({
    baseUrl: didisBaseUrl,
    ...(didisKey ? { apiKey: didisKey } : {}),
  });

  let x402Gate;
  if (sponsorAddress && sponsorPrivateKeyHex) {
    x402Gate = await createConcordiumX402Gate({
      network,
      payTo,
      asset,
      amount,
      sponsorAddress,
      sponsorPrivateKeyHex,
    });
  } else if (facilitatorUrl) {
    x402Gate = await createConcordiumX402Gate({
      network,
      payTo,
      asset,
      amount,
      facilitatorUrl,
    });
  } else if (allowSandboxFacilitator) {
    const harness = createDeterministicConcordiumHarness({
      network,
      sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
      payToAddress: payTo,
    });
    x402Gate = await createConcordiumX402Gate({
      network,
      payTo,
      asset,
      amount,
      facilitatorSigner: harness.facilitatorSigner,
    });
  } else {
    throw new Error(
      "Missing x402 facilitator configuration: set (CCD_SPONSOR_ADDRESS + CCD_SPONSOR_PRIVATE_KEY), X402_FACILITATOR_URL, or ALLOW_SANDBOX_FACILITATOR=1 for local sandbox testing.",
    );
  }

  const publicOrigin =
    process.env.PUBLIC_ORIGIN?.trim().replace(/\/+$/, "") ||
    `http://${host}:${port}`;
  const cardOwner =
    process.env.CCD_AGENT_OWNER_ADDRESS?.trim() ||
    sponsorAddress ||
    SANDBOX_SPONSOR_ACCOUNT;
  const cardTokenAddress =
    process.env.CCD_AGENT_TOKEN_ADDRESS?.trim() || SANDBOX_TOKEN_ADDRESS;

  const rateLimitEnabled = process.env.RATE_LIMIT_ENABLED !== "0";
  const trustProxyHeaders =
    process.env.TRUST_PROXY_HEADERS !== undefined
      ? process.env.TRUST_PROXY_HEADERS === "1"
      : host === "127.0.0.1" || host === "::1" || host === "localhost";
  const rateLimitWindowMs = Number.parseInt(
    process.env.RATE_LIMIT_WINDOW_MS?.trim() || "60000",
    10,
  );
  const invokeMaxPerWindow = Number.parseInt(
    process.env.RATE_LIMIT_INVOKE_MAX?.trim() || "20",
    10,
  );
  const evaluateMaxPerWindow = Number.parseInt(
    process.env.RATE_LIMIT_EVALUATE_MAX?.trim() || "60",
    10,
  );
  const workbenchMaxPerWindow = Number.parseInt(
    process.env.RATE_LIMIT_WORKBENCH_MAX?.trim() || "120",
    10,
  );
  const webhookMaxPerWindow = Number.parseInt(
    process.env.RATE_LIMIT_WEBHOOK_MAX?.trim() || "60",
    10,
  );

  const agentCard = buildCis8004AgentCard({
    network,
    name: "DID.is Institutional FX Counterparty Agent",
    description:
      "Concordium CIS-8004 + DID.is X.509 LEI & RFC 8785 JCS verified institutional agent.",
    agentUri: `${publicOrigin}/.well-known/agent-card.json`,
    invocationUrl: `${publicOrigin}/v1/agent/invoke`,
    ownerAccount: cardOwner,
    agentWallet: payTo,
    tokenAddress: cardTokenAddress,
    subjectDid: agentDid,
    provider: {
      organization: "DID.is Institutional Verification Adapter",
      url: "https://did.is",
    },
    skills: [
      {
        id: SANDBOX_TOOL_NAME,
        name: "Institutional FX Indicative Quote",
        description: SANDBOX_TOOL_DEFINITION.description,
        tags: ["fx", "lei", "concordium", "x402"],
      },
    ],
  });

  const app = createConcordiumTrustedGatewayApp({
    didisBaseUrl,
    agentCard,
    killSwitch,
    ...(killSwitchWebhookSecret ? { killSwitchWebhookSecret } : {}),
    ...(didisWatchSecret ? { didisWatchSecret } : {}),
    ...(rateLimitEnabled
      ? {
          rateLimit: {
            enabled: true,
            trustProxyHeaders,
            buckets: {
              invoke: { maxRequests: invokeMaxPerWindow, windowMs: rateLimitWindowMs },
              evaluate: { maxRequests: evaluateMaxPerWindow, windowMs: rateLimitWindowMs },
              workbench: { maxRequests: workbenchMaxPerWindow, windowMs: rateLimitWindowMs },
              webhook: { maxRequests: webhookMaxPerWindow, windowMs: rateLimitWindowMs },
            },
          },
        }
      : {}),
    customRouteHandler: createWorkbenchRouteHandler({
      didisBaseUrl,
      networkCaip2: x402Gate.networkCaip2,
      operatorRootDid,
    }),
    trustConfig: {
      didisClient,
      agentDid,
      operatorRootDid,
      operatorTrustedIssuerCertificates: extraCerts,
      allowPreviewTrustOverride: process.env.ALLOW_PREVIEW_TRUST_OVERRIDE === "1",
      killSwitch,
      autoTripKillSwitchOnPlaneFailure: process.env.AUTO_TRIP_KILL_SWITCH !== "0",
      expectedPayToAccount: payTo,
      toolPins: {
        [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256,
      },
      toolDefinitions: {
        [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION,
      },
    },
    x402Gate,
  });

  const handle = await app.listen(port, host);
  process.stdout.write(
    JSON.stringify({
      event: "concordium_trusted_gateway_listening",
      host,
      port: handle.port,
      publicOrigin,
      networkCaip2: x402Gate.networkCaip2,
      operatorRootDid,
      agentDid,
      agentTokenAddress: agentCard.tokenAddress,
      didisBaseUrl,
      rateLimitEnabled,
      trustProxyHeaders,
      agentCardMetadataSha256: agentCard.metadataHashHex,
    }) + "\n",
  );
}

function isDirectCliEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return fileURLToPath(import.meta.url) === entry;
  }
}

if (isDirectCliEntrypoint()) {
  main().catch((err) => {
    process.stderr.write(
      `[concordium-gateway] fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
