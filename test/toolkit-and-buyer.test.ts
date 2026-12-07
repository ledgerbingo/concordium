import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  CIS8004_SET_AGENT_WALLET_DOMAIN_PREFIX,
  CONCORDIUM_CHAIN_PROFILES,
  CONCORDIUM_GENESIS_HASH_HEX,
  ConcordiumSpendPolicyGuard,
  ConcordiumTrustedBuyerClient,
  CounterpartyKillSwitch,
  GatewayRateLimiter,
  OfflineConcordiumExactClientScheme,
  PUBLIC_LEI_CREDENTIALS,
  SANDBOX_AGENT_DID,
  SANDBOX_OPERATOR_ROOT_DID,
  SANDBOX_PAY_TO_ACCOUNT,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_TOOL_DEFINITION,
  SANDBOX_TOOL_NAME,
  SANDBOX_TOOL_PIN_SHA256,
  SUPPORTED_CLI_COMMANDS,
  buildBaselineInvokeRequest,
  buildCis8004AgentCard,
  buildCis8004RegisterPayload,
  buildCis8004SetAgentUriPayload,
  buildCis8004SetAgentWalletCanonicalBytes,
  buildCis8004SetAgentWalletPayload,
  buildConformantSandboxDidDocument,
  classifyGatewayRateLimitBucket,
  computeAgentCardMetadataHash,
  createConcordiumTrustedGatewayApp,
  createConcordiumX402Gate,
  createDeterministicConcordiumHarness,
  createDeterministicDidisMock,
  evaluateConcordiumPlane,
  extractCis8004TokenIdFromLogs,
  formatCis8004NetworkTokenAddress,
  parseCis2TokenAddress,
  resolveRateLimitClientKey,
  runCliSubcommand,
  signEd25519RawHex,
  verifyAuditReceiptIntegrity,
} from "../dist/index.js";

describe("Step 1 — CIS-8004 Agent Registry Toolkit & x402 V2 Buyer Counterparty Suite", () => {
  it("parses and formats CIS-2 / CIS-8004 token addresses losslessly (including live token JyP9XE9fpnt6gzZviag6R)", () => {
    const parsed = parseCis2TokenAddress("JyP9XE9fpnt6gzZviag6R");
    assert.equal(parsed.contractIndex, 12802n);
    assert.equal(parsed.contractSubindex, 0n);
    assert.equal(parsed.tokenIdHex, "b105000000000000");
    assert.equal(parsed.tokenId, 1457n);

    const formatted = formatCis8004NetworkTokenAddress("testnet", 1457);
    assert.equal(formatted, "JyP9XE9fpnt6gzZviag6R");

    const zeroFormatted = formatCis8004NetworkTokenAddress("testnet", 0n);
    assert.equal(zeroFormatted, "JyP9TtQC3HCNrTYR3sc2T");
    const zeroParsed = parseCis2TokenAddress(zeroFormatted);
    assert.equal(zeroParsed.tokenId, 0n);

    const mainnetAddr = formatCis8004NetworkTokenAddress("mainnet", 42);
    const mainnetParsed = parseCis2TokenAddress(mainnetAddr);
    assert.equal(mainnetParsed.contractIndex, 10082n);
    assert.equal(mainnetParsed.tokenId, 42n);
  });

  it("serializes CIS-8004.register and CIS-8004.setAgentURI contract parameters deterministically", () => {
    const sender = "3mC9tNFNDhTLJNjHHEdrjkqvcCDLDbff1ceA1b9xah9cfxeCKA";
    const uri = "https://concordium.did.is/.well-known/agent-card.json";
    const hash = "092a9a0f6e3d5092944f0ac9904c5384a5bf17c25d547df5dadb7242b0144bd7";

    const reg = buildCis8004RegisterPayload({
      network: "testnet",
      sender,
      agentUri: uri,
      metadataHashHex: hash,
    });
    assert.equal(reg.receiveName, "CIS-8004.register");
    assert.deepEqual(reg.contractAddress, { index: 12802, subindex: 0 });
    assert.equal(reg.suggestedEnergy, 30_000);
    // Option<String>::Some (0x01 + u32LE(52)) + utf8 + Option<[u8;32]>::Some (0x01 + 32B) + None(0x00) + Vec len 0 (4B)
    assert.equal(reg.parameterBytes.length, 1 + 4 + Buffer.byteLength(uri) + 1 + 32 + 1 + 4);

    const setUri = buildCis8004SetAgentUriPayload({
      network: "testnet",
      tokenId: 1457,
      agentUri: uri,
      metadataHashHex: hash,
      sender,
    });
    assert.equal(setUri.receiveName, "CIS-8004.setAgentURI");
    assert.equal(setUri.tokenIdHex, "b105000000000000");
    // TokenIdU64 (0x08 + 8B) + Option<String>::Some (1 + 4 + len) + Option<[u8;32]>::Some (1 + 32)
    assert.equal(setUri.parameterBytes.length, 9 + 1 + 4 + Buffer.byteLength(uri) + 1 + 32);
    assert.equal(setUri.parameterHex.startsWith("08b10500000000000001"), true);
  });

  it("builds a CIS-8004 + concordium-badge/v1 Agent Card served byte-exact at /.well-known/agent-card.json and verified by Plane C", async () => {
    const tokenAddress = formatCis8004NetworkTokenAddress("testnet", 77);
    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Verified CIS-8004 + LEI institutional counterparty.",
      agentUri: "http://127.0.0.1:8788/.well-known/agent-card.json",
      invocationUrl: "http://127.0.0.1:8788/v1/agent/invoke",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      tokenId: 77,
    });
    assert.equal(builtCard.tokenAddress, tokenAddress);

    const harness = createDeterministicConcordiumHarness({
      network: "testnet",
      sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
      payToAddress: SANDBOX_PAY_TO_ACCOUNT,
    });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });
    const app = createConcordiumTrustedGatewayApp({
      agentCard: builtCard,
      trustConfig: {
        didisClient: createDeterministicDidisMock(),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
      },
      x402Gate,
    });

    const handle = await app.listen(0, "127.0.0.1");
    try {
      const liveCardUrl = `http://127.0.0.1:${handle.port}/.well-known/agent-card.json`;
      const fetchedCardRes = await fetch(liveCardUrl);
      assert.equal(fetchedCardRes.status, 200);
      assert.equal(
        fetchedCardRes.headers.get("x-concordium-metadata-sha256"),
        builtCard.metadataHashHex,
      );
      const rawFetchedBytes = new Uint8Array(await fetchedCardRes.arrayBuffer());
      assert.equal(
        computeAgentCardMetadataHash(rawFetchedBytes),
        builtCard.metadataHashHex,
      );

      // Verify Plane C passes against this exact served Agent Card
      const planeC = await evaluateConcordiumPlane(
        {
          network: "testnet",
          tokenAddress,
          expectedOwnerAccount: SANDBOX_SPONSOR_ACCOUNT,
          didCcd: `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
        },
        {
          fetchImpl: async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            if (url.includes("/v1/check-badge/")) {
              return new Response(
                JSON.stringify({
                  token_id: 77,
                  token_address: tokenAddress,
                  agent_uri: liveCardUrl,
                  http_status: 200,
                  card_sha256: builtCard.metadataHashHex,
                  on_chain: {
                    owner_account: SANDBOX_SPONSOR_ACCOUNT,
                    status: "Active",
                    agent_uri: liveCardUrl,
                    metadata_hash_hex: builtCard.metadataHashHex,
                  },
                  checks: {
                    on_chain_agent_found: true,
                    status_active: true,
                    has_agent_uri: true,
                    card_fetched: true,
                    hash_matches_on_chain: true,
                    badge_present: true,
                    badge_well_formed: true,
                  },
                  badge_valid: true,
                  issues: [],
                  network: "testnet",
                  expected: {
                    chain: CONCORDIUM_CHAIN_PROFILES.testnet.caip2,
                    contracts: {
                      cis8004: CONCORDIUM_CHAIN_PROFILES.testnet.cis8004Caip,
                      cis8: CONCORDIUM_CHAIN_PROFILES.testnet.cis8Caip,
                    },
                  },
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return await fetch(url);
          },
        },
      );
      assert.equal(planeC.status, "PASS");
      assert.equal(planeC.servedCardSha256Hex, builtCard.metadataHashHex);
    } finally {
      await handle.close();
    }
  });

  it("executes full x402 V2 Buyer -> Gateway flow: 0 signatures on 403 refusal, 1 signature + settled JCS receipt on PASS", async () => {
    const tokenAddress = formatCis8004NetworkTokenAddress("testnet", 88);
    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Verified CIS-8004 + LEI institutional counterparty.",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      tokenId: 88,
    });

    const harness = createDeterministicConcordiumHarness({
      network: "testnet",
      sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
      payToAddress: SANDBOX_PAY_TO_ACCOUNT,
    });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });

    const app = createConcordiumTrustedGatewayApp({
      agentCard: builtCard,
      trustConfig: {
        didisClient: createDeterministicDidisMock(),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
        concordiumOptions: {
          fetchImpl: async (input) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            if (url.includes("/v1/check-badge/")) {
              return new Response(
                JSON.stringify({
                  token_id: 88,
                  token_address: tokenAddress,
                  agent_uri: builtCard.agentUri,
                  http_status: 200,
                  card_sha256: builtCard.metadataHashHex,
                  on_chain: {
                    owner_account: SANDBOX_SPONSOR_ACCOUNT,
                    status: "Active",
                    agent_uri: builtCard.agentUri,
                    metadata_hash_hex: builtCard.metadataHashHex,
                  },
                  checks: {
                    on_chain_agent_found: true,
                    status_active: true,
                    has_agent_uri: true,
                    card_fetched: true,
                    hash_matches_on_chain: true,
                    badge_present: true,
                    badge_well_formed: true,
                  },
                  badge_valid: true,
                  issues: [],
                  network: "testnet",
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return new Response(Buffer.from(builtCard.rawBytes), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        },
      },
      x402Gate,
    });

    const handle = await app.listen(0, "127.0.0.1");
    try {
      const offlineScheme = new OfflineConcordiumExactClientScheme({
        signer: harness.payerSigner,
      });
      const buyer = new ConcordiumTrustedBuyerClient({
        gatewayBaseUrl: `http://127.0.0.1:${handle.port}`,
        network: "testnet",
        signer: harness.payerSigner,
        schemeOverride: offlineScheme,
        maxAtomicAmountPerPayment: 250_000n,
      });

      // 1. Unpaid Stage A evaluateTrust
      const evalReq = buildBaselineInvokeRequest({ tokenAddress });
      delete (evalReq as { toolCall?: unknown }).toolCall;
      const unpaidEval = await buyer.evaluateTrust(evalReq);
      assert.equal(unpaidEval.status, 200);
      assert.equal(unpaidEval.ok, true);
      assert.equal(unpaidEval.verdict, "PASS");
      assert.equal(buyer.getTotalSignaturesCreated(), 0);

      // 2. Denied Stage B invokeProtectedTool (rogue unanchored CA) -> HTTP 403, ZERO buyer signatures!
      const deniedOutcome = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({
          tokenAddress,
          credential: PUBLIC_LEI_CREDENTIALS["rogue-ca-unanchored"],
        }),
      );
      assert.equal(deniedOutcome.kind, "denied_pre_payment");
      assert.equal(deniedOutcome.status, 403);
      assert.equal(deniedOutcome.paymentSignaturesCreated, 0);
      assert.equal(buyer.getTotalSignaturesCreated(), 0);
      assert.equal(harness.settlementCount(), 0);
      assert.equal(app.handlerExecutionsTotal(), 0);
      assert.equal(deniedOutcome.receiptIntegrityValid, true);

      // 3. Positive Stage B invokeProtectedTool -> 402 challenge -> 1 sponsored V1 tx signature -> 200 settled!
      const settledOutcome = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({ tokenAddress }),
      );
      assert.equal(settledOutcome.kind, "settled");
      if (settledOutcome.kind === "settled") {
        assert.equal(settledOutcome.paymentSignaturesCreated, 1);
        assert.equal(settledOutcome.settleResponse.success, true);
        assert.equal(settledOutcome.settleResponse.payer, harness.payerAddress);
        assert.match(settledOutcome.settleResponse.transaction, /^[0-9a-f]{64}$/);
        assert.equal(settledOutcome.handlerExecutions, 1);
        assert.equal(settledOutcome.receiptIntegrityValid, true);
        assert.equal(verifyAuditReceiptIntegrity(settledOutcome.receipt), true);
        assert.equal(settledOutcome.receipt.paymentGate?.settled, true);
      }
      assert.equal(buyer.getTotalSignaturesCreated(), 1);
      assert.equal(harness.settlementCount(), 1);
      assert.equal(app.handlerExecutionsTotal(), 1);

      // 4. Spend ceiling enforcement (`maxAtomicAmountPerPayment`)
      const tightBuyer = new ConcordiumTrustedBuyerClient({
        gatewayBaseUrl: `http://127.0.0.1:${handle.port}`,
        network: "testnet",
        signer: harness.payerSigner,
        schemeOverride: offlineScheme,
        maxAtomicAmountPerPayment: 50_000n, // gateway asks 100_000n
      });
      await assert.rejects(
        () => tightBuyer.invokeProtectedTool(buildBaselineInvokeRequest({ tokenAddress })),
        /spendControls|maxAtomicAmountPerPayment/,
      );
    } finally {
      await handle.close();
    }
  });

  it("Checkpoint 3/5 — Buyer SDK pre-signature guards: Kill-Switch, Bidirectional Binding, Spend Policy reservation/rollback, and Proof Pack verification", async () => {
    const tokenAddress = formatCis8004NetworkTokenAddress("testnet", 91);
    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Verified CIS-8004 + LEI institutional counterparty.",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      tokenId: 91,
      subjectDid: SANDBOX_AGENT_DID,
    });

    const harness = createDeterministicConcordiumHarness({
      network: "testnet",
      sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
      payToAddress: SANDBOX_PAY_TO_ACCOUNT,
    });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });

    const gatewayKillSwitch = new CounterpartyKillSwitch({
      webhookSecret: "test_ks_secret_checkpoint_3",
    });

    const app = createConcordiumTrustedGatewayApp({
      agentCard: builtCard,
      killSwitch: gatewayKillSwitch,
      killSwitchWebhookSecret: "test_ks_secret_checkpoint_3",
      trustConfig: {
        didisClient: createDeterministicDidisMock({
          didDocument: buildConformantSandboxDidDocument({
            subjectDid: SANDBOX_AGENT_DID,
            network: "testnet",
            ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
            payToAccount: SANDBOX_PAY_TO_ACCOUNT,
            tokenAddress,
          }),
        }),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        expectedPayToAccount: SANDBOX_PAY_TO_ACCOUNT,
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
        concordiumOptions: {
          fetchImpl: async (input) => {
            const url =
              typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.toString()
                  : input.url;
            if (url.includes("/v1/check-badge/")) {
              return new Response(
                JSON.stringify({
                  token_id: 91,
                  token_address: tokenAddress,
                  agent_uri: builtCard.agentUri,
                  http_status: 200,
                  card_sha256: builtCard.metadataHashHex,
                  on_chain: {
                    owner_account: SANDBOX_SPONSOR_ACCOUNT,
                    status: "Active",
                    agent_uri: builtCard.agentUri,
                    metadata_hash_hex: builtCard.metadataHashHex,
                  },
                  checks: {
                    on_chain_agent_found: true,
                    status_active: true,
                    has_agent_uri: true,
                    card_fetched: true,
                    hash_matches_on_chain: true,
                    badge_present: true,
                    badge_well_formed: true,
                  },
                  badge_valid: true,
                  issues: [],
                  network: "testnet",
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return new Response(Buffer.from(builtCard.rawBytes), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        },
      },
      x402Gate,
    });

    const handle = await app.listen(0, "127.0.0.1");
    try {
      const gatewayBaseUrl = `http://127.0.0.1:${handle.port}`;
      const buyerKillSwitch = new CounterpartyKillSwitch();
      const spendPolicyGuard = new ConcordiumSpendPolicyGuard({
        allowedNetworks: [CONCORDIUM_CHAIN_PROFILES.testnet.caip2],
        allowedPayToAccounts: [SANDBOX_PAY_TO_ACCOUNT],
        allowedFeePayers: [SANDBOX_SPONSOR_ACCOUNT],
        assetLimits: [
          {
            asset: "CCD",
            maxPerTxAtomic: 150_000n,
            maxDailyAtomic: 250_000n, // allows 2 × 100,000 atomic CCD, blocks 3rd
          },
        ],
      });

      const offlineScheme = new OfflineConcordiumExactClientScheme({
        signer: harness.payerSigner,
      });

      const buyer = new ConcordiumTrustedBuyerClient({
        gatewayBaseUrl,
        network: "testnet",
        signer: harness.payerSigner,
        schemeOverride: offlineScheme,
        killSwitch: buyerKillSwitch,
        spendPolicyGuard,
        bidirectionalBinding: {
          required: true,
          expectedPayToAccount: SANDBOX_PAY_TO_ACCOUNT,
          didDocument: buildConformantSandboxDidDocument({
            subjectDid: SANDBOX_AGENT_DID,
            network: "testnet",
            ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
            payToAccount: SANDBOX_PAY_TO_ACCOUNT,
            tokenAddress,
          }),
        },
      });

      // A. Pre-signature block when buyer Kill-Switch is tripped: 0 network calls, 0 Ed25519 signatures
      buyerKillSwitch.trip({
        targetKey: SANDBOX_AGENT_DID,
        subjectDid: SANDBOX_AGENT_DID,
        reasonCode: "MANUAL_EMERGENCY_TRIP",
        detail: "Counterparty frozen by buyer risk desk.",
      });

      const blockedByKs = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({ tokenAddress }),
      );
      assert.equal(blockedByKs.kind, "blocked_by_buyer_guard");
      if (blockedByKs.kind === "blocked_by_buyer_guard") {
        assert.equal(blockedByKs.guard, "kill_switch");
        assert.equal(blockedByKs.x402Challenged, false);
        assert.equal(blockedByKs.paymentSignaturesCreated, 0);
        assert.equal(blockedByKs.code, "KILL_SWITCH_TRIPPED");
      }
      assert.equal(buyer.getTotalSignaturesCreated(), 0);
      assert.equal(offlineScheme.getSignatureCount(), 0);

      // Clear Kill-Switch
      buyerKillSwitch.clear(SANDBOX_AGENT_DID);

      // B. Pre-signature block when buyer pins a different expectedPayToAccount (PayTo substitution attempt): 0 signatures
      const wrongPayToBuyer = new ConcordiumTrustedBuyerClient({
        gatewayBaseUrl,
        network: "testnet",
        signer: harness.payerSigner,
        schemeOverride: offlineScheme,
        bidirectionalBinding: {
          required: true,
          expectedPayToAccount: SANDBOX_SPONSOR_ACCOUNT, // gateway challenges with SANDBOX_PAY_TO_ACCOUNT
        },
      });
      const blockedByBinding = await wrongPayToBuyer.invokeProtectedTool(
        buildBaselineInvokeRequest({ tokenAddress }),
      );
      assert.equal(blockedByBinding.kind, "blocked_by_buyer_guard");
      if (blockedByBinding.kind === "blocked_by_buyer_guard") {
        assert.equal(blockedByBinding.guard, "bidirectional_binding");
        assert.equal(blockedByBinding.x402Challenged, true);
        assert.equal(blockedByBinding.paymentSignaturesCreated, 0);
        assert.equal(blockedByBinding.code, "PAYTO_ACCOUNT_UNBOUND");
      }
      assert.equal(offlineScheme.getSignatureCount(), 0);

      // C. Valid invocation #1 & #2 settle and commit 100,000 atomic CCD each (200,000 / 250,000 daily budget)
      const pass1 = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({
          tokenAddress,
          bidirectionalBinding: { enabled: true },
        }),
      );
      assert.equal(pass1.kind, "settled");
      assert.equal(offlineScheme.getSignatureCount(), 1);
      assert.equal(spendPolicyGuard.snapshot().assets[0]?.spentTodayAtomic, "100000");

      const pass2 = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({
          tokenAddress,
          bidirectionalBinding: { enabled: true },
        }),
      );
      assert.equal(pass2.kind, "settled");
      assert.equal(offlineScheme.getSignatureCount(), 2);
      assert.equal(spendPolicyGuard.snapshot().assets[0]?.spentTodayAtomic, "200000");

      // D. Invocation #3 (projected 300,000 > 250,000 daily cap) blocked BEFORE signing!
      const blockedBySpend = await buyer.invokeProtectedTool(
        buildBaselineInvokeRequest({
          tokenAddress,
          bidirectionalBinding: { enabled: true },
        }),
      );
      assert.equal(blockedBySpend.kind, "blocked_by_buyer_guard");
      if (blockedBySpend.kind === "blocked_by_buyer_guard") {
        assert.equal(blockedBySpend.guard, "spend_policy");
        assert.equal(blockedBySpend.code, "DAILY_CUMULATIVE_LIMIT_EXCEEDED");
        assert.equal(blockedBySpend.paymentSignaturesCreated, 0);
      }
      assert.equal(offlineScheme.getSignatureCount(), 2); // still 2!
      assert.equal(spendPolicyGuard.snapshot().assets[0]?.reservedAtomic, "0");

      // E. Fetch Proof Pack & verify 100% offline via Buyer SDK
      if (pass2.kind === "settled") {
        const ksStatus = await buyer.fetchKillSwitchStatus();
        assert.equal(ksStatus.configured, true);
        const proofPack = await buyer.requestAuditProofPack({
          receiptSha256: pass2.receipt.receiptSha256,
          includeKillSwitchSnapshot: true,
          spendDecision: pass2.spendDecision ?? null,
        });
        const offlineVerify = buyer.verifyAuditProofPackOffline(proofPack);
        assert.equal(offlineVerify.valid, true);
        assert.equal(offlineVerify.checks.bundleHashValid, true);
        assert.equal(offlineVerify.checks.receiptHashValid, true);
        assert.equal(offlineVerify.checks.agentCardArtifactValid, true);
      }
    } finally {
      await handle.close();
    }
  });

  it("Checkpoint 3/5 — CLI subcommands: killswitch-sign/verify, spend-check, check-binding, build-proof-pack, and verify-proof-pack", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "ccd-cli-cp3-"));
    try {
      // 0. Empty args or `serve` yields handled=false so `node dist/cli.js` starts HTTP server cleanly
      const serveCheck = await runCliSubcommand([]);
      assert.equal(serveCheck.handled, false);
      const explicitServeCheck = await runCliSubcommand(["serve"]);
      assert.equal(explicitServeCheck.handled, false);

      // 1. killswitch-sign & killswitch-verify
      const chunks: string[] = [];
      const signRes = await runCliSubcommand(
        [
          "killswitch-sign",
          "--target",
          SANDBOX_AGENT_DID,
          "--secret",
          "cli_hmac_secret_2026",
          "--action",
          "TRIP",
          "--reason",
          "LEI_NOT_ACTIVE_OR_MISMATCH",
          "--detail",
          "GLEIF registration LAPSED",
          "--event-id",
          "evt_cli_01",
          "--emitted-at",
          "2026-11-27T00:00:00.000Z",
          "--timestamp",
          "1795737600",
        ],
        { writeStdout: (c) => chunks.push(c) },
      );
      assert.equal(signRes.handled, true);
      assert.equal(signRes.exitCode, 0);

      const webhookPath = join(tmpDir, "signed-webhook.json");
      writeFileSync(webhookPath, chunks.join(""), "utf8");

      const verifyOk = await runCliSubcommand(
        [
          "killswitch-verify",
          "--secret",
          "cli_hmac_secret_2026",
          "--webhook-file",
          webhookPath,
          "--now",
          "1795737650",
        ],
        { writeStdout: () => {} },
      );
      assert.equal(verifyOk.exitCode, 0);
      assert.equal((verifyOk.output as { valid: boolean }).valid, true);

      const verifyBadSecret = await runCliSubcommand(
        [
          "killswitch-verify",
          "--secret",
          "wrong_secret",
          "--webhook-file",
          webhookPath,
          "--now",
          "1795737650",
        ],
        { writeStdout: () => {} },
      );
      assert.equal(verifyBadSecret.exitCode, 1);
      assert.equal((verifyBadSecret.output as { valid: boolean }).valid, false);

      // 2. spend-check (allow vs deny)
      const spendAllow = await runCliSubcommand(
        [
          "spend-check",
          "--network",
          "testnet",
          "--asset",
          "USDR",
          "--amount",
          "12.50",
          "--max-per-tx",
          "25",
          "--max-daily",
          "100",
          "--pay-to",
          SANDBOX_PAY_TO_ACCOUNT,
        ],
        { writeStdout: () => {} },
      );
      assert.equal(spendAllow.exitCode, 0);
      assert.equal((spendAllow.output as { allowed: boolean; requestedAtomic: string }).allowed, true);
      assert.equal((spendAllow.output as { requestedAtomic: string }).requestedAtomic, "12500000");

      const spendDeny = await runCliSubcommand(
        [
          "spend-check",
          "--network",
          "testnet",
          "--asset",
          "EURR",
          "--amount",
          "40",
          "--max-per-tx",
          "25",
          "--max-daily",
          "100",
          "--pay-to",
          SANDBOX_PAY_TO_ACCOUNT,
        ],
        { writeStdout: () => {} },
      );
      assert.equal(spendDeny.exitCode, 1);
      assert.equal(
        (spendDeny.output as { violationCode: string }).violationCode,
        "PER_TX_LIMIT_EXCEEDED",
      );

      // 3. build-card (--subject-did) + check-binding
      const tokenAddr = formatCis8004NetworkTokenAddress("testnet", 105);
      const cardChunks: string[] = [];
      await runCliSubcommand(
        [
          "build-card",
          "--network",
          "testnet",
          "--owner",
          SANDBOX_SPONSOR_ACCOUNT,
          "--wallet",
          SANDBOX_PAY_TO_ACCOUNT,
          "--token-id",
          "105",
          "--subject-did",
          SANDBOX_AGENT_DID,
          "--raw-only",
        ],
        { writeStdout: (c) => cardChunks.push(c) },
      );
      const cardPath = join(tmpDir, "agent-card.json");
      writeFileSync(cardPath, cardChunks.join("").trimEnd(), "utf8");

      const didDocPath = join(tmpDir, "did-doc.json");
      writeFileSync(
        didDocPath,
        JSON.stringify(
          buildConformantSandboxDidDocument({
            subjectDid: SANDBOX_AGENT_DID,
            network: "testnet",
            ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
            payToAccount: SANDBOX_PAY_TO_ACCOUNT,
            tokenAddress: tokenAddr,
          }),
          null,
          2,
        ),
        "utf8",
      );

      const bindingOk = await runCliSubcommand(
        [
          "check-binding",
          "--subject-did",
          SANDBOX_AGENT_DID,
          "--network",
          "testnet",
          "--token-address",
          tokenAddr,
          "--owner",
          SANDBOX_SPONSOR_ACCOUNT,
          "--pay-to",
          SANDBOX_PAY_TO_ACCOUNT,
          "--did-doc-file",
          didDocPath,
          "--card-file",
          cardPath,
        ],
        { writeStdout: () => {} },
      );
      assert.equal(bindingOk.exitCode, 0);
      assert.equal((bindingOk.output as { status: string }).status, "PASS");

      // 4. build-proof-pack + verify-proof-pack (intact + tampered)
      const builtCardObj = buildCis8004AgentCard({
        network: "testnet",
        name: "DID.is Institutional FX Counterparty Agent",
        description: "Concordium CIS-8004 + DID.is X.509 LEI & RFC 8785 JCS verified institutional agent.",
        agentUri: "https://concordium.did.is/.well-known/agent-card.json",
        invocationUrl: "https://concordium.did.is/v1/agent/invoke",
        ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
        agentWallet: SANDBOX_PAY_TO_ACCOUNT,
        tokenId: 105,
        subjectDid: SANDBOX_AGENT_DID,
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
      writeFileSync(cardPath, Buffer.from(builtCardObj.rawBytes));

      const harness = createDeterministicConcordiumHarness({
        network: "testnet",
        sponsorAddress: SANDBOX_SPONSOR_ACCOUNT,
        payToAddress: SANDBOX_PAY_TO_ACCOUNT,
      });
      const x402Gate = await createConcordiumX402Gate({
        network: "testnet",
        payTo: SANDBOX_PAY_TO_ACCOUNT,
        asset: "CCD",
        amount: "100000",
        facilitatorSigner: harness.facilitatorSigner,
      });
      const app = createConcordiumTrustedGatewayApp({
        agentCard: builtCardObj,
        trustConfig: {
          didisClient: createDeterministicDidisMock(),
          agentDid: SANDBOX_AGENT_DID,
          operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
          operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
          toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
          toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
          concordiumOptions: {
            fetchImpl: async (input) => {
              const url =
                typeof input === "string"
                  ? input
                  : input instanceof URL
                    ? input.toString()
                    : input.url;
              if (url.includes("/v1/check-badge/")) {
                return new Response(
                  JSON.stringify({
                    token_id: 105,
                    token_address: tokenAddr,
                    agent_uri: builtCardObj.agentUri,
                    http_status: 200,
                    card_sha256: builtCardObj.metadataHashHex,
                    on_chain: {
                      owner_account: SANDBOX_SPONSOR_ACCOUNT,
                      status: "Active",
                      agent_uri: builtCardObj.agentUri,
                      metadata_hash_hex: builtCardObj.metadataHashHex,
                    },
                    checks: {
                      on_chain_agent_found: true,
                      status_active: true,
                      has_agent_uri: true,
                      card_fetched: true,
                      hash_matches_on_chain: true,
                      badge_present: true,
                      badge_well_formed: true,
                    },
                    badge_valid: true,
                    issues: [],
                    network: "testnet",
                  }),
                  { status: 200, headers: { "content-type": "application/json" } },
                );
              }
              return new Response(Buffer.from(builtCardObj.rawBytes), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            },
          },
        },
        x402Gate,
      });

      const evalReq = buildBaselineInvokeRequest({ tokenAddress: tokenAddr });
      delete (evalReq as { toolCall?: unknown }).toolCall;
      const evalDispatch = await app.dispatch({
        method: "POST",
        url: "/v1/trust/evaluate",
        headers: { "content-type": "application/json" },
        parsedBody: evalReq,
      });
      assert.equal(evalDispatch.status, 200);
      const receiptPath = join(tmpDir, "receipt.json");
      writeFileSync(receiptPath, JSON.stringify(evalDispatch.body, null, 2), "utf8");

      const packPath = join(tmpDir, "proof-pack.json");
      const builtPackRes = await runCliSubcommand(
        [
          "build-proof-pack",
          "--receipt-file",
          receiptPath,
          "--card-file",
          cardPath,
          "--did-doc-file",
          didDocPath,
          "--out",
          packPath,
        ],
        { writeStdout: () => {} },
      );
      assert.equal(builtPackRes.exitCode, 0);

      const verifiedPackRes = await runCliSubcommand(
        ["verify-proof-pack", "--file", packPath],
        { writeStdout: () => {} },
      );
      assert.equal(verifiedPackRes.exitCode, 0);
      assert.equal((verifiedPackRes.output as { valid: boolean }).valid, true);

      // Mutate 1 character inside proof-pack JSON -> verify-proof-pack exits with 1
      const tamperedPack = JSON.parse(JSON.stringify(builtPackRes.output)) as {
        createdAt: string;
      };
      tamperedPack.createdAt = "2099-01-01T00:00:00.000Z";
      const tamperedRes = await runCliSubcommand(
        ["verify-proof-pack", "--json", JSON.stringify(tamperedPack)],
        { writeStdout: () => {} },
      );
      assert.equal(tamperedRes.exitCode, 1);
      assert.equal((tamperedRes.output as { valid: boolean }).valid, false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Step 5 — CIS-8004 setAgentWallet canonical signing, minted log parser, CLI on-chain command validation, and Public Gateway HTTP hardening", async () => {
    // 1. Live Testnet minted token address round-trip (tokenId 1630 -> JyP9VfJwtqNA1veCzAQ9N)
    assert.equal(formatCis8004NetworkTokenAddress("testnet", 1630), "JyP9VfJwtqNA1veCzAQ9N");
    const parsedLive = parseCis2TokenAddress("JyP9VfJwtqNA1veCzAQ9N");
    assert.equal(parsedLive.contractIndex, 12802n);
    assert.equal(parsedLive.contractSubindex, 0n);
    assert.equal(parsedLive.tokenId, 1630n);

    // 2. Minted token extraction from live CIS-2 Mint / CIS-8004 AgentRegistered logs
    const extractedFromEvents = extractCis8004TokenIdFromLogs(
      [
        "fe085e060000000000000100cda8b9346ce1e049f9f0305e0713ebdb3cdbb4b0f568b001250b7b53238086e4",
      ],
      null,
    );
    assert.equal(extractedFromEvents, 1630n);
    const extractedFromReturn = extractCis8004TokenIdFromLogs([], "085e06000000000000");
    assert.equal(extractedFromReturn, 1630n);

    // 3. Exact 162-byte CIS-8004/v1/setAgentWallet canonical bytes & AccountSignatures parameter serialization
    const ownerAddress = "4WKTmS9fv9saJph4QCAJdJDuaA2Uz172vfJDpASeHaRvL6Z89F";
    const walletAddress = "3KXsCtx2BeDgox9toTqGZc46NZ5ks4nRc3Apmgp8nBZshPCqBw";
    const canonical = buildCis8004SetAgentWalletCanonicalBytes({
      network: "testnet",
      tokenId: 1630n,
      ownerAccount: ownerAddress,
      newWalletAccount: walletAddress,
      walletSetNonce: 0n,
      deadlineUnixMs: 1_800_000_000_000n,
    });
    assert.equal(canonical.bytes.length, 162);
    assert.equal(
      Buffer.from(canonical.bytes.subarray(0, 26)).toString("utf8"),
      CIS8004_SET_AGENT_WALLET_DOMAIN_PREFIX,
    );
    assert.equal(
      Buffer.from(canonical.bytes.subarray(130, 162)).toString("hex"),
      CONCORDIUM_GENESIS_HASH_HEX.testnet,
    );

    const testPrivKeyHex = "11".repeat(32);
    const sigHex = signEd25519RawHex(canonical.bytes, testPrivKeyHex);
    assert.equal(sigHex.length, 128);

    const setWalletCall = buildCis8004SetAgentWalletPayload({
      network: "testnet",
      tokenId: 1630n,
      newWalletAccount: walletAddress,
      deadlineUnixMs: 1_800_000_000_000n,
      signatureHex: sigHex,
      sender: ownerAddress,
    });
    assert.equal(setWalletCall.receiveName, "CIS-8004.setAgentWallet");
    // 9 (TokenId) + 32 (AccountAddress) + 8 (Timestamp) + 73 (AccountSignatures {0: {0: Ed25519(64B)}}) = 122 bytes
    assert.equal(setWalletCall.parameterBytes.length, 122);

    // 4. Supported CLI commands expose on-chain provisioning subcommands and fail closed on missing keys
    assert.ok(SUPPORTED_CLI_COMMANDS.includes("register-onchain"));
    assert.ok(SUPPORTED_CLI_COMMANDS.includes("set-uri-onchain"));
    assert.ok(SUPPORTED_CLI_COMMANDS.includes("set-wallet-onchain"));
    await assert.rejects(
      () => runCliSubcommand(["register-onchain"], { writeStdout: () => {} }),
      /Usage: concordium-didis-gateway register-onchain/,
    );
    await assert.rejects(
      () => runCliSubcommand(["set-uri-onchain"], { writeStdout: () => {} }),
      /Usage: concordium-didis-gateway set-uri-onchain/,
    );
    await assert.rejects(
      () => runCliSubcommand(["set-wallet-onchain"], { writeStdout: () => {} }),
      /Usage: concordium-didis-gateway set-wallet-onchain/,
    );

    // 5. Client IP extraction & bucket classification
    assert.equal(
      resolveRateLimitClientKey({
        headers: {
          "cf-connecting-ip": "203.0.113.42",
          "x-forwarded-for": "198.51.100.10, 198.51.100.11",
        },
        remoteAddress: "127.0.0.1",
        trustProxyHeaders: true,
      }),
      "203.0.113.42",
    );
    assert.equal(
      resolveRateLimitClientKey({
        headers: {
          "cf-connecting-ip": "203.0.113.42",
        },
        remoteAddress: "127.0.0.1",
        trustProxyHeaders: false,
      }),
      "127.0.0.1",
    );
    assert.equal(classifyGatewayRateLimitBucket("GET", "/healthz"), null);
    assert.equal(classifyGatewayRateLimitBucket("GET", "/.well-known/agent-card.json"), null);
    assert.equal(classifyGatewayRateLimitBucket("POST", "/v1/agent/invoke"), "invoke");
    assert.equal(classifyGatewayRateLimitBucket("POST", "/v1/trust/evaluate"), "evaluate");
    assert.equal(classifyGatewayRateLimitBucket("POST", "/v1/workbench/invoke"), "workbench");
    assert.equal(classifyGatewayRateLimitBucket("POST", "/v1/killswitch/webhook"), "webhook");

    let clock = 1_000;
    const unitLimiter = new GatewayRateLimiter({
      maxTrackedKeys: 64,
      trustProxyHeaders: true,
      nowMs: () => clock,
      buckets: { invoke: { maxRequests: 1, windowMs: 60_000 } },
    });
    assert.equal(
      unitLimiter.check({
        method: "POST",
        pathname: "/v1/agent/invoke",
        headers: { "cf-connecting-ip": "203.0.113.99" },
      }).allowed,
      true,
    );
    clock = 1_001;
    assert.equal(
      unitLimiter.check({
        method: "POST",
        pathname: "/v1/agent/invoke",
        headers: { "cf-connecting-ip": "203.0.113.99" },
      }).allowed,
      false,
    );

    // 6. Live HTTP Gateway hardening: /healthz branding, security headers, and per-IP 429 rate limiting without double counting
    const harness = createDeterministicConcordiumHarness({
      network: "testnet",
      sponsorAddress: ownerAddress,
      payToAddress: walletAddress,
    });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: walletAddress,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });
    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Verified institutional FX agent.",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      invocationUrl: "https://concordium.did.is/v1/agent/invoke",
      ownerAccount: ownerAddress,
      agentWallet: walletAddress,
      tokenAddress: "JyP9VfJwtqNA1veCzAQ9N",
      subjectDid: SANDBOX_AGENT_DID,
    });
    const hardenedApp = createConcordiumTrustedGatewayApp({
      agentCard: builtCard,
      rateLimit: {
        enabled: true,
        trustProxyHeaders: true,
        buckets: {
          invoke: { maxRequests: 2, windowMs: 60_000 },
          evaluate: { maxRequests: 2, windowMs: 60_000 },
        },
      },
      trustConfig: {
        didisClient: createDeterministicDidisMock(),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        expectedPayToAccount: walletAddress,
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
      },
      x402Gate,
    });

    const handle = await hardenedApp.listen(0, "127.0.0.1");
    try {
      const base = `http://127.0.0.1:${handle.port}`;
      const healthRes = await fetch(`${base}/healthz`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
      assert.equal(
        healthRes.headers.get("referrer-policy"),
        "strict-origin-when-cross-origin",
      );
      const healthBody = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(healthBody.service, "concordium-trusted-agent-gateway");
      assert.equal(healthBody.rateLimitEnabled, true);
      assert.equal(healthBody.agentTokenAddress, "JyP9VfJwtqNA1veCzAQ9N");

      // Send 2 requests from client IP A (both allowed because maxRequests=2, proving no double-count between handleNodeRequest and dispatchCore)
      for (const expectedRemaining of ["1", "0"]) {
        const res = await fetch(`${base}/v1/trust/evaluate`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.77",
          },
          body: "{}",
        });
        // Empty body produces 400 INVALID_EVALUATE_PAYLOAD, not 429
        assert.equal(res.status, 400);
        assert.equal(res.headers.get("x-ratelimit-limit"), "2");
        assert.equal(res.headers.get("x-ratelimit-remaining"), expectedRemaining);
      }

      // 3rd request from client IP A -> HTTP 429 RATE_LIMIT_EXCEEDED
      const throttledRes = await fetch(`${base}/v1/trust/evaluate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.77",
        },
        body: "{}",
      });
      assert.equal(throttledRes.status, 429);
      assert.equal(throttledRes.headers.get("x-ratelimit-bucket"), "evaluate");
      assert.ok(Number(throttledRes.headers.get("retry-after") ?? "0") >= 1);
      const throttledJson = (await throttledRes.json()) as {
        code: string;
        handlerExecutions: number;
        x402Challenged: boolean;
      };
      assert.equal(throttledJson.code, "RATE_LIMIT_EXCEEDED");
      assert.equal(throttledJson.handlerExecutions, 0);
      assert.equal(throttledJson.x402Challenged, false);

      // Different client IP B is isolated and still allowed!
      const otherIpRes = await fetch(`${base}/v1/trust/evaluate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.88",
        },
        body: "{}",
      });
      assert.equal(otherIpRes.status, 400);
      assert.equal(otherIpRes.headers.get("x-ratelimit-remaining"), "1");
    } finally {
      await handle.close();
    }
  });
});
