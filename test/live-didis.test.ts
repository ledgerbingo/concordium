import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";
import { AccountAddress, buildBasicAccountSigner } from "@concordium/web-sdk";
import { ExactConcordiumScheme } from "@x402/concordium/exact/client";
import { DidisClient } from "@didis/client";
import {
  CONCORDIUM_CHAIN_PROFILES,
  ConcordiumAgentRegistryMcpClient,
  PUBLIC_LEI_CREDENTIALS,
  SANDBOX_ACTIVE_LEI,
  SANDBOX_LAPSED_LEI,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_SUBJECT_DID,
  SANDBOX_TOKEN_ADDRESS,
  buildCis8004RegisterPayload,
  buildCis8004SetAgentUriPayload,
  evaluateConcordiumPlane,
  evaluateOrganizationLeiPlane,
} from "../dist/index.js";

const runLive = process.env.RUN_LIVE_DIDIS_VECTORS === "1";
const LIVE_VALID_TESTNET_TOKEN = "JyP9XE9fpnt6gzZviag6R";
const LIVE_VALID_TESTNET_OWNER = "3mC9tNFNDhTLJNjHHEdrjkqvcCDLDbff1ceA1b9xah9cfxeCKA";

describe(
  "Live Public DID.is & Concordium Agent Registry Integration Vectors",
  { skip: !runLive },
  () => {
    const client = new DidisClient({ baseUrl: "https://did.is/api" });

    it("verifies live lei-confirmed PASS, rogue-ca INDETERMINATE, lei-lapsed FAIL, and claim-spoof INDETERMINATE against https://did.is/api", async () => {
      const confirmed = await evaluateOrganizationLeiPlane(
        {
          subjectDid: SANDBOX_SUBJECT_DID,
          expectedOrganizationLei: SANDBOX_ACTIVE_LEI,
          credential: PUBLIC_LEI_CREDENTIALS["lei-confirmed"],
        },
        {
          client,
          operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        },
      );
      assert.equal(confirmed.status, "PASS");
      assert.equal(confirmed.issuerTrustResult, "CALLER_ANCHORED");
      assert.equal(confirmed.organizationStatus, "CONFIRMED");

      const unanchored = await evaluateOrganizationLeiPlane(
        {
          subjectDid: SANDBOX_SUBJECT_DID,
          expectedOrganizationLei: SANDBOX_ACTIVE_LEI,
          credential: PUBLIC_LEI_CREDENTIALS["rogue-ca-unanchored"],
        },
        {
          client,
          operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        },
      );
      assert.equal(unanchored.status, "INDETERMINATE");

      const lapsed = await evaluateOrganizationLeiPlane(
        {
          subjectDid: SANDBOX_SUBJECT_DID,
          expectedOrganizationLei: SANDBOX_LAPSED_LEI,
          credential: PUBLIC_LEI_CREDENTIALS["lei-lapsed"],
        },
        {
          client,
          operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        },
      );
      assert.equal(lapsed.status, "FAIL");
      assert.equal(lapsed.registrationStatus, "LAPSED");

      const spoof = await evaluateOrganizationLeiPlane(
        {
          subjectDid: SANDBOX_SUBJECT_DID,
          expectedOrganizationLei: SANDBOX_ACTIVE_LEI,
          credential: PUBLIC_LEI_CREDENTIALS["claim-spoof"],
        },
        {
          client,
          operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        },
      );
      assert.equal(spoof.status, "INDETERMINATE");
    });

    it("queries live Concordium Agent Registry testnet token JyP9TtQC3HCNrTYR3sc2T and catches HTTP 404 card failure fail-closed", async () => {
      const concordiumRes = await evaluateConcordiumPlane({
        network: "testnet",
        tokenAddress: SANDBOX_TOKEN_ADDRESS,
      });
      assert.equal(concordiumRes.checks.onChainAgentFound, true);
      assert.equal(concordiumRes.status, "FAIL");
    });

    it("verifies live active Concordium Testnet CIS-8004 token JyP9XE9fpnt6gzZviag6R (PASS), MCP byte parity, and live Testnet gRPC V1 sponsored signing", async () => {
      // 1. Live Plane C PASS on real minted & hosted Testnet CIS-8004 agent
      const livePass = await evaluateConcordiumPlane({
        network: "testnet",
        tokenAddress: LIVE_VALID_TESTNET_TOKEN,
        expectedOwnerAccount: LIVE_VALID_TESTNET_OWNER,
        didCcd: `did:ccd:testnet:acc:${LIVE_VALID_TESTNET_OWNER}`,
      });
      assert.equal(livePass.status, "PASS");
      assert.equal(livePass.ownerAccount, LIVE_VALID_TESTNET_OWNER);
      assert.equal(livePass.onChainMetadataHashHex, livePass.servedCardSha256Hex);

      // 2. Byte-exact CIS-8004 parameter serialization parity against live Concordium MCP server
      const mcp = new ConcordiumAgentRegistryMcpClient();
      const testUri = "https://concordium.did.is/.well-known/agent-card.json";
      const testHash =
        "092a9a0f6e3d5092944f0ac9904c5384a5bf17c25d547df5dadb7242b0144bd7";

      const [localReg, remoteReg, localSet, remoteSet] = await Promise.all([
        Promise.resolve(
          buildCis8004RegisterPayload({
            network: "testnet",
            sender: LIVE_VALID_TESTNET_OWNER,
            agentUri: testUri,
            metadataHashHex: testHash,
          }),
        ),
        mcp.buildRegister({
          network: "testnet",
          sender: LIVE_VALID_TESTNET_OWNER,
          agentUri: testUri,
          metadataHashHex: testHash,
        }),
        Promise.resolve(
          buildCis8004SetAgentUriPayload({
            network: "testnet",
            tokenId: 1457,
            agentUri: testUri,
            metadataHashHex: testHash,
            sender: LIVE_VALID_TESTNET_OWNER,
          }),
        ),
        mcp.buildSetAgentUri({
          network: "testnet",
          tokenId: 1457,
          agentUri: testUri,
          metadataHashHex: testHash,
          sender: LIVE_VALID_TESTNET_OWNER,
        }),
      ]);
      assert.equal(localReg.parameterHex, remoteReg.parameter_hex);
      assert.equal(localSet.parameterHex, remoteSet.parameter_hex);

      // 3. Live Concordium Testnet gRPC (`grpc.testnet.concordium.com:20000`) nonce lookup & V1 sponsored tx creation
      const kp = generateKeyPairSync("ed25519");
      const privHex = kp.privateKey
        .export({ format: "der", type: "pkcs8" })
        .subarray(-32)
        .toString("hex");
      const liveScheme = new ExactConcordiumScheme({
        accountAddress: AccountAddress.fromBase58(LIVE_VALID_TESTNET_OWNER),
        signer: buildBasicAccountSigner(privHex),
      });
      const builtPayload = await liveScheme.createPaymentPayload(2, {
        scheme: "exact",
        network: CONCORDIUM_CHAIN_PROFILES.testnet.caip2 as `${string}:${string}`,
        asset: "CCD",
        amount: "100000",
        payTo: SANDBOX_SPONSOR_ACCOUNT,
        maxTimeoutSeconds: 300,
        extra: {
          feePayer: SANDBOX_SPONSOR_ACCOUNT,
        },
      });
      assert.equal(builtPayload.x402Version, 2);
      const signedTx = (
        builtPayload.payload as {
          signedTransaction: { version: number; header: { nonce: number; sender: string } };
        }
      ).signedTransaction;
      assert.equal(signedTx.version, 1);
      assert.equal(signedTx.header.sender, LIVE_VALID_TESTNET_OWNER);
      assert.equal(typeof signedTx.header.nonce, "number");
      assert.equal(signedTx.header.nonce >= 1, true);
    });
  },
);
