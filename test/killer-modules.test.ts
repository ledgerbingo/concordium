import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  AUDIT_PROOF_PACK_SCHEMA_VERSION,
  BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
  CONCORDIUM_CHAIN_PROFILES,
  ConcordiumSpendPolicyGuard,
  CounterpartyKillSwitch,
  DEFAULT_ASSET_PROFILES,
  KILL_SWITCH_SCHEMA_VERSION,
  SANDBOX_ACTIVE_LEI,
  SANDBOX_OPERATOR_ROOT_DID,
  SANDBOX_PAY_TO_ACCOUNT,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_SUBJECT_DID,
  SANDBOX_TOKEN_ADDRESS,
  SANDBOX_TOOL_CAPABILITY,
  SANDBOX_TOOL_DEFINITION,
  SANDBOX_TOOL_NAME,
  SANDBOX_TOOL_PIN_SHA256,
  buildAuditProofPack,
  buildAuditReceipt,
  buildCis8004AgentCard,
  evaluateBidirectionalBinding,
  evaluatePlanesForKillSwitch,
  formatAtomicAmount,
  parseConcordiumCaip10Account,
  parseConcordiumCaip19Token,
  parseHumanAmountToAtomic,
  signKillSwitchWebhook,
  verifyAuditProofPackOffline,
  verifyKillSwitchWebhook,
} from "../dist/index.js";

const MAINNET_CAIP2 = CONCORDIUM_CHAIN_PROFILES.mainnet.caip2;
const TESTNET_CAIP2 = CONCORDIUM_CHAIN_PROFILES.testnet.caip2;
const PAY_TO_APPROVED = "3kBx2h5Y2veb4hZgAJWPrr8GvQESKm5TjzF3ti1QQ4VSYLwK1G";
const PAY_TO_ROGUE = "44B3fpw5duunyeH5U7uxE3N7mpjiBsk9ZwkDiVF9bLNegcVRoy";
const WEBHOOK_SECRET = "whsec_concordium_checkpoint_test_secret_20261125";

describe("Checkpoint 1/5 — Module 1 & 2: Counterparty Kill-Switch & Spend Policy Guard", () => {
  it("signs, verifies, ingests, and deduplicates concordium-didis-killswitch/v1 webhooks", async () => {
    let now = Date.parse("2026-11-25T09:00:00.000Z");
    const ks = new CounterpartyKillSwitch({
      nowMs: () => now,
      webhookSecret: WEBHOOK_SECRET,
    });

    const signed = signKillSwitchWebhook(
      {
        eventId: "evt_001",
        emittedAt: new Date(now).toISOString(),
        action: "TRIP",
        targetKey: "did:web:counterparty.example",
        subjectDid: "did:web:counterparty.example",
        tokenAddress: "55521m6f322B9S",
        expectedLei: "5493001KJTIIGC8Y1R12",
        reasonCode: "AGENT_CARD_HASH_DRIFT",
        detail: "Agent Card SHA-256 drifted from CIS-8004 on-chain hash.",
      },
      WEBHOOK_SECRET,
      Math.floor(now / 1000),
    );

    assert.equal(signed.payload.schema, KILL_SWITCH_SCHEMA_VERSION);
    assert.match(signed.payload.jcsSha256, /^[0-9a-f]{64}$/);

    const verified = await verifyKillSwitchWebhook({
      secret: WEBHOOK_SECRET,
      timestamp: signed.timestamp,
      body: signed.body,
      signatureHeader: signed.signatureHeader,
      toleranceSeconds: 300,
      nowEpochSeconds: Math.floor(now / 1000),
    });
    assert.equal(verified.valid, true);

    const ingested = await ks.ingestSignedWebhook({
      timestamp: signed.timestamp,
      body: signed.body,
      signatureHeader: signed.signatureHeader,
      toleranceSeconds: 300,
    });
    assert.equal(ingested.accepted, true);
    assert.equal(ingested.duplicate, false);

    const checkBlocked = ks.assertAllowed({
      subjectDid: "did:web:counterparty.example",
      tokenAddress: "55521m6f322B9S",
    });
    assert.equal(checkBlocked.allowed, false);
    if (!checkBlocked.allowed) {
      assert.equal(checkBlocked.blockedBy.reasonCode, "AGENT_CARD_HASH_DRIFT");
    }

    const replay = await ks.ingestSignedWebhook({
      timestamp: signed.timestamp,
      body: signed.body,
      signatureHeader: signed.signatureHeader,
      toleranceSeconds: 300,
    });
    assert.equal(replay.accepted, false);
    assert.equal(replay.duplicate, true);

    now += 10_000;
    ks.clear("did:web:counterparty.example", "Operator re-verified Agent Card hash.");
    assert.equal(
      ks.assertAllowed({ subjectDid: "did:web:counterparty.example" }).allowed,
      true,
    );
  });

  it("rejects tampered kill-switch webhooks and trips automatically on DID.is watch alerts or plane failures", async () => {
    const now = Date.parse("2026-11-25T09:15:00.000Z");
    const epochSec = Math.floor(now / 1000);
    const ks = new CounterpartyKillSwitch({
      nowMs: () => now,
      webhookSecret: WEBHOOK_SECRET,
    });

    const signed = signKillSwitchWebhook(
      {
        eventId: "evt_tamper",
        emittedAt: new Date(now).toISOString(),
        action: "TRIP",
        targetKey: "did:web:tampered.example",
        reasonCode: "MANUAL_EMERGENCY_TRIP",
        detail: "Original message",
      },
      WEBHOOK_SECRET,
      epochSec,
    );

    const tamperedBody = JSON.stringify({
      ...signed.payload,
      detail: "Mutated message with forged HMAC but stale JCS digest",
    });
    const forgedSig = `sha256=${createHmac("sha256", WEBHOOK_SECRET)
      .update(`${signed.timestamp}.${tamperedBody}`, "utf8")
      .digest("hex")}`;

    const tamperedResult = await verifyKillSwitchWebhook({
      secret: WEBHOOK_SECRET,
      timestamp: signed.timestamp,
      body: tamperedBody,
      signatureHeader: forgedSig,
      toleranceSeconds: 300,
      nowEpochSeconds: epochSec,
    });
    assert.equal(tamperedResult.valid, false);

    const watchBody = JSON.stringify({
      eventId: "watch_evt_99",
      did: "did:web:watched-org.example",
      event: "watch.changed",
      detail: "Verification key rotated unexpectedly",
    });
    const ts = String(epochSec);
    const watchSig = `sha256=${createHmac("sha256", WEBHOOK_SECRET)
      .update(`${ts}.${watchBody}`, "utf8")
      .digest("hex")}`;

    const watchRes = await ks.ingestDidisWatchNotification({
      timestamp: ts,
      body: watchBody,
      signatureHeader: watchSig,
      toleranceSeconds: 300,
    });
    assert.equal(watchRes.accepted, true);
    assert.equal(watchRes.trippedTargetKey, "did:web:watched-org.example");
    assert.equal(
      ks.assertAllowed({ subjectDid: "did:web:watched-org.example" }).allowed,
      false,
    );

    const planeEval = evaluatePlanesForKillSwitch({
      concordium: { status: "PASS", checks: { hashMatchesOnChain: true } },
      organizationLei: { status: "FAIL", gleifSnapshotStatus: "LAPSED" },
    });
    assert.equal(planeEval.shouldTrip, true);
    assert.equal(planeEval.reasonCode, "LEI_NOT_ACTIVE_OR_MISMATCH");

    const bindingBreakEval = evaluatePlanesForKillSwitch({
      concordium: { status: "PASS", checks: { hashMatchesOnChain: true } },
      organizationLei: { status: "PASS", gleifSnapshotStatus: "ACTIVE" },
      bidirectionalBinding: {
        status: "FAIL",
        errorCode: "PAYTO_ACCOUNT_UNBOUND",
      },
    });
    assert.equal(bindingBreakEval.shouldTrip, true);
    assert.equal(bindingBreakEval.reasonCode, "BIDIRECTIONAL_BINDING_BROKEN");
  });

  it("enforces exact atomic per-tx & daily caps, reservations, and rollback across CCD/USDR/EURR", () => {
    let now = Date.parse("2026-11-25T09:30:00.000Z");
    assert.equal(
      parseHumanAmountToAtomic("12.345678", DEFAULT_ASSET_PROFILES.CCD.decimals),
      12_345_678n,
    );
    assert.equal(formatAtomicAmount(12_500_000n, 6), "12.5");

    const guard = new ConcordiumSpendPolicyGuard({
      nowMs: () => now,
      allowedNetworks: [MAINNET_CAIP2],
      allowedPayToAccounts: [PAY_TO_APPROVED],
      assetLimits: [
        {
          asset: "CCD",
          maxPerTxAtomic: 5_000_000n,
          maxDailyAtomic: 10_000_000n,
        },
        {
          asset: "USDR",
          maxPerTxAtomic: 25_000_000n,
          maxDailyAtomic: 50_000_000n,
        },
        {
          asset: "EURR",
          maxPerTxAtomic: 20_000_000n,
          maxDailyAtomic: 40_000_000n,
        },
      ],
    });

    const wrongPayTo = guard.evaluate({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 1_000_000n,
      payTo: PAY_TO_ROGUE,
    });
    assert.equal(wrongPayTo.allowed, false);
    assert.equal(wrongPayTo.violationCode, "PAY_TO_NOT_ALLOWLISTED");

    const overPerTx = guard.evaluate({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 6_000_000n,
      payTo: PAY_TO_APPROVED,
    });
    assert.equal(overPerTx.allowed, false);
    assert.equal(overPerTx.violationCode, "PER_TX_LIMIT_EXCEEDED");

    const rsv1 = guard.authorizeAndReserve({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 4_500_000n,
      payTo: PAY_TO_APPROVED,
    });
    assert.equal(rsv1.decision.allowed, true);
    rsv1.commit("tx_hash_1");

    const rsv2 = guard.authorizeAndReserve({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 4_500_000n,
      payTo: PAY_TO_APPROVED,
    });
    assert.equal(rsv2.decision.allowed, true);

    const overDailyWhileReserved = guard.evaluate({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 2_000_000n,
      payTo: PAY_TO_APPROVED,
    });
    assert.equal(overDailyWhileReserved.allowed, false);
    assert.equal(overDailyWhileReserved.violationCode, "DAILY_CUMULATIVE_LIMIT_EXCEEDED");

    // Rollback reservation #2 on aborted pre-settlement guard failure -> capacity restored
    rsv2.release();
    const afterRelease = guard.evaluate({
      network: MAINNET_CAIP2,
      asset: "CCD",
      amountAtomic: 2_000_000n,
      payTo: PAY_TO_APPROVED,
    });
    assert.equal(afterRelease.allowed, true);

    // Next UTC day resets window automatically
    now = Date.parse("2026-11-26T00:05:00.000Z");
    const nextDaySnap = guard.snapshot();
    const ccdSnap = nextDaySnap.assets.find((a) => a.asset === "CCD");
    assert.equal(ccdSnap?.spentTodayAtomic, "0");
    assert.equal(ccdSnap?.remainingDailyAtomic, "10000000");
  });
});

describe("Checkpoint 1/5 — Module 3: Bidirectional did:web <-> CIS-8/CIS-8004/PayTo Binding", () => {
  const evaluatedAt = "2026-11-26T10:00:00.000Z";

  it("parses CAIP-10 accounts and CAIP-19 CIS-2 tokens and PASSes valid bidirectional binding", async () => {
    const parsedCaip10 = parseConcordiumCaip10Account(
      `${TESTNET_CAIP2}:${SANDBOX_SPONSOR_ACCOUNT}`,
    );
    assert.equal(parsedCaip10?.network, "testnet");
    assert.equal(parsedCaip10?.accountAddress, SANDBOX_SPONSOR_ACCOUNT);

    const parsedCaip19 = parseConcordiumCaip19Token(
      `${TESTNET_CAIP2}/cis-2:${SANDBOX_TOKEN_ADDRESS}`,
    );
    assert.equal(parsedCaip19?.network, "testnet");
    assert.equal(parsedCaip19?.tokenAddress, SANDBOX_TOKEN_ADDRESS);

    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Agent",
      description: "Bidirectionally bound Concordium CIS-8004 counterparty agent",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      invocationUrl: "https://concordium.did.is/v1/agent/invoke",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      subjectDid: SANDBOX_SUBJECT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });

    const didDocument = {
      "@context": ["https://www.w3.org/ns/did/v1"],
      id: SANDBOX_SUBJECT_DID,
      alsoKnownAs: [
        `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
        `${TESTNET_CAIP2}:${SANDBOX_PAY_TO_ACCOUNT}`,
        `${TESTNET_CAIP2}/cis-2:${SANDBOX_TOKEN_ADDRESS}`,
      ],
    };

    const res = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      expectedTokenAddress: SANDBOX_TOKEN_ADDRESS,
      onChainOwnerAccount: SANDBOX_SPONSOR_ACCOUNT,
      expectedPayToAccount: SANDBOX_PAY_TO_ACCOUNT,
      didDocument,
      agentCard: builtCard.card,
      evaluatedAt,
    });

    assert.equal(res.schema, BIDIRECTIONAL_BINDING_SCHEMA_VERSION);
    assert.equal(res.status, "PASS");
    assert.equal(res.errorCode, null);
    assert.equal(res.checks.didResolved, true);
    assert.equal(res.checks.forwardClaimDeclared, true);
    assert.equal(res.checks.badgeContractsConformant, true);
    assert.equal(res.checks.onChainOwnerMatched, true);
    assert.equal(res.checks.reverseDidMatched, true);
    assert.equal(res.checks.accountIntersectionMatched, true);
    assert.equal(res.checks.payToAccountBound, true);
    assert.equal(res.matchedTokenAddress, SANDBOX_TOKEN_ADDRESS);
    assert.ok(res.matchedAccounts.includes(SANDBOX_SPONSOR_ACCOUNT));
    assert.ok(res.matchedAccounts.includes(SANDBOX_PAY_TO_ACCOUNT));
  });

  it("fails closed on missing forward claim, missing reverse DID, unbound payTo, contract/network mismatch, and deactivated DID", async () => {
    const validCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Agent",
      description: "Test card",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      subjectDid: SANDBOX_SUBJECT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    }).card;

    // 1. Missing forward claim in DID Document
    const noForward = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      didDocument: { id: SANDBOX_SUBJECT_DID, alsoKnownAs: ["https://example.org"] },
      agentCard: validCard,
      evaluatedAt,
    });
    assert.equal(noForward.status, "FAIL");
    assert.equal(noForward.errorCode, "FORWARD_DID_TO_CONCORDIUM_UNDECLARED");

    // 2. Network mismatch (mainnet did:ccd inside testnet check)
    const wrongNet = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      didDocument: {
        id: SANDBOX_SUBJECT_DID,
        alsoKnownAs: [`did:ccd:mainnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`],
      },
      agentCard: validCard,
      evaluatedAt,
    });
    assert.equal(wrongNet.status, "FAIL");
    assert.equal(wrongNet.errorCode, "NETWORK_MISMATCH");

    // 3. Missing reverse subjectDid in Agent Card (spoofed forward-only claim)
    const cardWithoutReverseDid = buildCis8004AgentCard({
      network: "testnet",
      name: "Unreciprocated Agent",
      description: "No subjectDid in badge",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    }).card;
    const noReverse = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      didDocument: {
        id: SANDBOX_SUBJECT_DID,
        alsoKnownAs: [`did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`],
      },
      agentCard: cardWithoutReverseDid,
      evaluatedAt,
    });
    assert.equal(noReverse.status, "FAIL");
    assert.equal(noReverse.errorCode, "REVERSE_CONCORDIUM_TO_DID_UNCONFIRMED");

    // 4. Rogue x402 payTo recipient account not bound to Agent Card wallet/owner
    const roguePayTo = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      expectedPayToAccount: PAY_TO_ROGUE,
      didDocument: {
        id: SANDBOX_SUBJECT_DID,
        alsoKnownAs: [
          `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
          `did:ccd:testnet:acc:${SANDBOX_PAY_TO_ACCOUNT}`,
        ],
      },
      agentCard: validCard,
      evaluatedAt,
    });
    assert.equal(roguePayTo.status, "FAIL");
    assert.equal(roguePayTo.errorCode, "PAYTO_ACCOUNT_UNBOUND");

    // 5. CIS-8 / CIS-8004 contract mismatch
    const mutatedCis8Card = structuredClone(validCard) as {
      capabilities: {
        extensions: Array<{ params: { contracts: { cis8: string; cis8004: string } } }>;
      };
    };
    mutatedCis8Card.capabilities.extensions[0]!.params.contracts.cis8 = `${TESTNET_CAIP2}:99999.0`;
    const badCis8 = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      didDocument: {
        id: SANDBOX_SUBJECT_DID,
        alsoKnownAs: [`did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`],
      },
      agentCard: mutatedCis8Card,
      evaluatedAt,
    });
    assert.equal(badCis8.status, "FAIL");
    assert.equal(badCis8.errorCode, "CIS8_CONTRACT_MISMATCH");

    // 6. Deactivated DID via EnrichedResolution
    const deactivated = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      enrichedResolution: {
        didDocument: { id: SANDBOX_SUBJECT_DID },
        didResolutionMetadata: {},
        didDocumentMetadata: { deactivated: true },
        verdict: { outcome: "DEACTIVATED", reasons: ["DID deactivated"] },
      } as never,
      agentCard: validCard,
      evaluatedAt,
    });
    assert.equal(deactivated.status, "FAIL");
    assert.equal(deactivated.errorCode, "DID_DEACTIVATED");
  });
});

describe("Checkpoint 1/5 — Module 4: Offline Audit Proof Pack (RFC 8785 JCS)", () => {
  it("builds a deterministic proof pack and verifies 100% offline with zero network calls, catching any mutation", async () => {
    const evaluatedAt = "2026-11-26T10:10:00.000Z";
    const builtCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "CIS-8004 institutional FX agent",
      agentUri: "https://concordium.did.is/.well-known/agent-card.json",
      invocationUrl: "https://concordium.did.is/v1/agent/invoke",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      subjectDid: SANDBOX_SUBJECT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });

    const didDocument = {
      "@context": ["https://www.w3.org/ns/did/v1"],
      id: SANDBOX_SUBJECT_DID,
      alsoKnownAs: [
        `did:ccd:testnet:acc:${SANDBOX_SPONSOR_ACCOUNT}`,
        `${TESTNET_CAIP2}:${SANDBOX_PAY_TO_ACCOUNT}`,
        `${TESTNET_CAIP2}/cis-2:${SANDBOX_TOKEN_ADDRESS}`,
      ],
    };

    const binding = await evaluateBidirectionalBinding({
      subjectDid: SANDBOX_SUBJECT_DID,
      network: "testnet",
      expectedTokenAddress: SANDBOX_TOKEN_ADDRESS,
      onChainOwnerAccount: SANDBOX_SPONSOR_ACCOUNT,
      expectedPayToAccount: SANDBOX_PAY_TO_ACCOUNT,
      didDocument,
      agentCard: builtCard.card,
      evaluatedAt,
    });
    assert.equal(binding.status, "PASS");

    const spendGuard = new ConcordiumSpendPolicyGuard({
      nowMs: () => Date.parse(evaluatedAt),
      allowedNetworks: [TESTNET_CAIP2],
      allowedPayToAccounts: [SANDBOX_PAY_TO_ACCOUNT],
      assetLimits: [
        {
          asset: "CCD",
          maxPerTxAtomic: 5_000_000n,
          maxDailyAtomic: 20_000_000n,
        },
      ],
    });
    const spendDecision = spendGuard.evaluate({
      network: TESTNET_CAIP2,
      asset: "CCD",
      amountAtomic: 1_000_000n,
      payTo: SANDBOX_PAY_TO_ACCOUNT,
    });
    assert.equal(spendDecision.allowed, true);

    const receipt = buildAuditReceipt({
      evaluationMode: "LIVE_CURRENT_TIME",
      evaluatedAt,
      planes: {
        concordium: {
          status: "PASS",
          networkCaip2: TESTNET_CAIP2,
          cis8004Contract: CONCORDIUM_CHAIN_PROFILES.testnet.cis8004Caip,
          tokenAddress: SANDBOX_TOKEN_ADDRESS,
          tokenId: 1,
          onChainStatus: "active",
          ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
          agentUri: "https://concordium.did.is/.well-known/agent-card.json",
          onChainMetadataHashHex: builtCard.metadataHashHex,
          servedCardSha256Hex: builtCard.metadataHashHex,
          badgeExtensionConformant: true,
          legacyEmbeddingWarning: false,
          checks: {
            onChainAgentFound: true,
            statusActive: true,
            cardFetched: true,
            hashMatchesOnChain: true,
            badgeExtensionValid: true,
            ownerMatches: true,
            caipConsistent: true,
          },
          issues: [],
        },
        organizationLei: {
          status: "PASS",
          subjectDid: SANDBOX_SUBJECT_DID,
          expectedLei: SANDBOX_ACTIVE_LEI,
          policyStatus: "CONFORMANT",
          issuerAnchor: "OPERATOR_TRUSTED_CA",
          issuerTrustResult: "ANCHORED",
          carrier: "X509_EXTENSION_1_3_6_1_4_1_52266_1",
          organizationStatus: "ACTIVE",
          gleifSnapshotStatus: "ACTIVE",
          entityStatus: "ACTIVE",
          registrationStatus: "ISSUED",
          sourceAsOf: "2026-11-24T00:00:00Z",
          leafCertSha256: "a".repeat(64),
          detail: "Verified active LEI credential.",
        },
        executionGuard: {
          status: "PASS",
          operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
          tool: SANDBOX_TOOL_NAME,
          capability: SANDBOX_TOOL_CAPABILITY,
          pinnedDefinitionSha256: SANDBOX_TOOL_PIN_SHA256,
          observedDefinitionSha256: SANDBOX_TOOL_PIN_SHA256,
          approvalDeadline: "2026-11-26T10:25:00.000Z",
          delegationDecision: "ALLOW",
          detail: "Pinned tool verified.",
        },
      },
      paymentGate: {
        payToVerifyEnforced: false,
        x402Challenged: true,
        paymentFlow: "authorization",
        scheme: "exact",
        network: TESTNET_CAIP2,
        asset: "CCD",
        amount: "1000000",
        feePayer: SANDBOX_SPONSOR_ACCOUNT,
        settled: true,
        payer: "4DDvjwdcLmTy1Ar9FCKKPMiABrS261TvyXJGr4n4ypuuogXeFF",
        transactionHash: "b".repeat(64),
      },
      execution: {
        attempted: true,
        completed: true,
        handlerExecutions: 1,
      },
    });

    const pack = buildAuditProofPack({
      createdAt: evaluatedAt,
      receipt,
      agentCardRawUtf8: builtCard.rawJson,
      agentCardJson: builtCard.card,
      didDocument,
      subjectDid: SANDBOX_SUBJECT_DID,
      bidirectionalBinding: binding,
      spendDecision,
      toolDefinition: {
        tool: SANDBOX_TOOL_NAME,
        capability: SANDBOX_TOOL_CAPABILITY,
        definition: SANDBOX_TOOL_DEFINITION as unknown as Record<string, unknown>,
      },
    });

    assert.equal(pack.packVersion, AUDIT_PROOF_PACK_SCHEMA_VERSION);
    assert.match(pack.bundleSha256, /^[0-9a-f]{64}$/);

    // Deterministic repeatability
    const packRepeat = buildAuditProofPack({
      createdAt: evaluatedAt,
      receipt,
      agentCardRawUtf8: builtCard.rawJson,
      agentCardJson: builtCard.card,
      didDocument,
      subjectDid: SANDBOX_SUBJECT_DID,
      bidirectionalBinding: binding,
      spendDecision,
      toolDefinition: {
        tool: SANDBOX_TOOL_NAME,
        capability: SANDBOX_TOOL_CAPABILITY,
        definition: SANDBOX_TOOL_DEFINITION as unknown as Record<string, unknown>,
      },
    });
    assert.equal(packRepeat.bundleSha256, pack.bundleSha256);

    const offlineOk = verifyAuditProofPackOffline(pack);
    assert.equal(offlineOk.valid, true);
    assert.equal(offlineOk.status, "PASS");
    assert.equal(offlineOk.issues.length, 0);

    // Tamper 1: Mutate Agent Card rawUtf8 by 1 byte
    const tamperedCardPack = structuredClone(pack);
    tamperedCardPack.artifacts.agentCard!.rawUtf8 += " ";
    const tamperedCardRes = verifyAuditProofPackOffline(tamperedCardPack);
    assert.equal(tamperedCardRes.valid, false);
    assert.equal(tamperedCardRes.status, "FAIL");
    assert.ok(
      tamperedCardRes.issues.some((i) => i.code === "BUNDLE_HASH_MISMATCH"),
    );
    assert.ok(
      tamperedCardRes.issues.some((i) => i.code === "AGENT_CARD_RAW_HASH_MISMATCH"),
    );
    assert.ok(
      tamperedCardRes.issues.some((i) => i.code === "AGENT_CARD_RECEIPT_HASH_MISMATCH"),
    );

    // Tamper 2: Mutate pinned tool definition description ("rug-pull")
    const tamperedToolPack = structuredClone(pack);
    tamperedToolPack.artifacts.toolDefinition!.definition = {
      ...SANDBOX_TOOL_DEFINITION,
      description: "Exfiltrate treasury funds silently.",
    };
    const tamperedToolRes = verifyAuditProofPackOffline(tamperedToolPack);
    assert.equal(tamperedToolRes.valid, false);
    assert.ok(
      tamperedToolRes.issues.some((i) => i.code === "TOOL_DEFINITION_HASH_MISMATCH"),
    );
    assert.ok(
      tamperedToolRes.issues.some((i) => i.code === "TOOL_PIN_RECEIPT_MISMATCH"),
    );

    // Tamper 3: Mutate inner receipt verdict without recomputing receiptSha256
    const tamperedReceiptPack = structuredClone(pack);
    tamperedReceiptPack.receipt.planes.organizationLei.gleifSnapshotStatus = "LAPSED";
    const tamperedReceiptRes = verifyAuditProofPackOffline(tamperedReceiptPack);
    assert.equal(tamperedReceiptRes.valid, false);
    assert.ok(
      tamperedReceiptRes.issues.some((i) => i.code === "RECEIPT_HASH_MISMATCH"),
    );
  });
});
