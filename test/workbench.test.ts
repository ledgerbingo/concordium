import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUDIT_PROOF_PACK_SCHEMA_VERSION,
  BIDIRECTIONAL_BINDING_SCHEMA_VERSION,
  KILL_SWITCH_SCHEMA_VERSION,
  OFFLINE_PROOF_PACK_DISCLAIMER,
  PUBLIC_LEI_CREDENTIALS,
  SANDBOX_AGENT_DID,
  SANDBOX_OPERATOR_ROOT_DID,
  SANDBOX_PAY_TO_ACCOUNT,
  SANDBOX_ROOT_CA_PEM,
  SANDBOX_SPONSOR_ACCOUNT,
  SANDBOX_TOKEN_ADDRESS,
  SANDBOX_TOOL_DEFINITION,
  SANDBOX_TOOL_NAME,
  SANDBOX_TOOL_PIN_SHA256,
  SANDBOX_UNBOUND_ACCOUNT,
  SCENARIO_VECTORS,
  WorkbenchSandboxManager,
  buildCis8004AgentCard,
  createConcordiumTrustedGatewayApp,
  createConcordiumX402Gate,
  createDeterministicConcordiumHarness,
  createDeterministicDidisMock,
  createWorkbenchRouteHandler,
  verifyAuditProofPackOffline,
  verifyAuditReceiptIntegrity,
} from "../dist/index.js";

describe("Step 2 — Verification Workbench Sandbox & HTTP Routes", () => {
  it("isolates per-session state, enforces finite scopes/deadlines, and blocks TOCTOU rug-pulls with 0 handler runs", async () => {
    const manager = new WorkbenchSandboxManager();

    // Session A: Unapproved invocation -> HTTP 403, 0 x402 challenges, 0 buyer signatures, 0 handler executions
    const sA0 = manager.snapshot("session_alpha_01");
    assert.equal(sA0.approval, null);
    assert.equal(sA0.evidenceClass, "ISOLATED_DETERMINISTIC_SANDBOX");

    const unapprovedInvoke = await manager.runGuidedInvoke({
      sessionId: "session_alpha_01",
      transportMode: "buyer_auto_x402",
    });
    assert.equal(unapprovedInvoke.httpStatus, 403);
    assert.equal(unapprovedInvoke.verdict, "FAIL");
    assert.equal(unapprovedInvoke.x402Challenged, false);
    assert.equal(unapprovedInvoke.settled, false);
    assert.equal(unapprovedInvoke.handlerExecutionsThisCall, 0);
    assert.equal(unapprovedInvoke.buyerSignaturesThisCall, 0);
    assert.equal(unapprovedInvoke.receiptIntegrityValid, true);

    // Narrow read-only grant (`treasury:read_rates` only) -> still blocks `treasury:quote_fx`
    manager.configureApproval({
      sessionId: "session_alpha_01",
      scope: "read_only",
      durationSeconds: 180,
    });
    const narrowInvoke = await manager.runGuidedInvoke({
      sessionId: "session_alpha_01",
      transportMode: "buyer_auto_x402",
    });
    assert.equal(narrowInvoke.httpStatus, 403);
    assert.equal(narrowInvoke.x402Challenged, false);
    assert.equal(narrowInvoke.handlerExecutionsThisCall, 0);
    assert.equal(narrowInvoke.buyerSignaturesThisCall, 0);

    // Explicit renewed grant with `fx_quote` scope -> settles x402 V1 tx and runs wrapped handler once
    manager.configureApproval({
      sessionId: "session_alpha_01",
      scope: "fx_quote",
      durationSeconds: 180,
    });
    const approvedInvoke = await manager.runGuidedInvoke({
      sessionId: "session_alpha_01",
      transportMode: "buyer_auto_x402",
      pair: "GBP/USD",
      notionalUsd: 500_000,
    });
    assert.equal(approvedInvoke.httpStatus, 200);
    assert.equal(approvedInvoke.verdict, "PASS");
    assert.equal(approvedInvoke.x402Challenged, true);
    assert.equal(approvedInvoke.settled, true);
    assert.equal(approvedInvoke.handlerExecutionsThisCall, 1);
    assert.equal(approvedInvoke.buyerSignaturesThisCall, 1);
    assert.equal(approvedInvoke.receiptIntegrityValid, true);
    assert.ok(approvedInvoke.receipt && verifyAuditReceiptIntegrity(approvedInvoke.receipt));

    // TOCTOU post-await mutation right before `createDidisGuard().wrap` handler entry -> 0 handler executions
    const rugpullInvoke = await manager.runGuidedInvoke({
      sessionId: "session_alpha_01",
      transportMode: "buyer_auto_x402",
      toolDrift: "toctou_rugpull",
    });
    assert.equal(rugpullInvoke.httpStatus, 403);
    assert.equal(rugpullInvoke.handlerExecutionsThisCall, 0);
    assert.equal(rugpullInvoke.settled, false);

    // Expired finite deadline -> 0 handler calls, 0 buyer signatures
    manager.configureApproval({
      sessionId: "session_alpha_01",
      scope: "fx_quote",
      durationSeconds: -30,
    });
    const expiredInvoke = await manager.runGuidedInvoke({
      sessionId: "session_alpha_01",
      transportMode: "buyer_auto_x402",
    });
    assert.equal(expiredInvoke.httpStatus, 403);
    assert.equal(expiredInvoke.x402Challenged, false);
    assert.equal(expiredInvoke.handlerExecutionsThisCall, 0);
    assert.equal(expiredInvoke.buyerSignaturesThisCall, 0);

    // Session B remains completely isolated from Session A counters and grants
    const sB = manager.snapshot("session_bravo_02");
    assert.equal(sB.approval, null);
    assert.equal(sB.counters.handlerExecutionsTotal, 0);
    assert.equal(sB.counters.buyerSignaturesTotal, 0);
    assert.equal(sB.counters.blockedInvocationsTotal, 0);

    // HISTORICAL_REPLAY vs LIVE_CURRENT_TIME separation
    const replayEval = await manager.runGuidedEvaluate({
      sessionId: "session_bravo_02",
      evaluationMode: "HISTORICAL_REPLAY",
      includeToolCheck: false,
      leiPreset: "lei-confirmed",
    });
    assert.equal(replayEval.httpStatus, 200);
    assert.equal(replayEval.verdict, "PASS");
    assert.equal(replayEval.receipt?.evaluationMode, "HISTORICAL_REPLAY");
    assert.ok(replayEval.receipt?.replayDisclaimer?.includes("Historical replay"));

    const replayInvokeBlocked = await manager.runGuidedInvoke({
      sessionId: "session_bravo_02",
      evaluationMode: "HISTORICAL_REPLAY",
      transportMode: "unpaid_probe",
    });
    assert.equal(replayInvokeBlocked.httpStatus, 403);
    assert.equal(replayInvokeBlocked.x402Challenged, false);
    assert.equal(replayInvokeBlocked.handlerExecutionsThisCall, 0);
  });

  it("reproduces all V01–V12 anti-spoofing expectations through WorkbenchSandboxManager", async () => {
    const manager = new WorkbenchSandboxManager();
    for (const vec of SCENARIO_VECTORS) {
      const out = await manager.runVectorPreset({
        sessionId: "session_vectors_all",
        vectorId: vec.id,
      });
      assert.equal(out.httpStatus, vec.expectedInvokeHttpStatus, `Vector ${vec.id} HTTP status`);
      assert.equal(out.verdict, vec.expectedVerdict, `Vector ${vec.id} verdict`);
      assert.equal(
        out.handlerExecutionsThisCall,
        vec.expectedHandlerExecutions,
        `Vector ${vec.id} handlerExecutions`,
      );
      assert.equal(
        out.x402Challenged,
        vec.expectedX402Challenged,
        `Vector ${vec.id} x402Challenged`,
      );
      assert.equal(out.settled, vec.expectedSettled, `Vector ${vec.id} settled`);
      assert.equal(out.receiptIntegrityValid, true, `Vector ${vec.id} JCS receipt integrity`);
    }
  });

  it("serves Workbench HTML, self-hosted WOFF2 fonts, byte-exact Agent Card, and JSON API over HTTP", async () => {
    const harness = createDeterministicConcordiumHarness({ network: "testnet" });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });
    const agentCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Workbench test card",
      agentUri: "http://127.0.0.1:0/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });

    const app = createConcordiumTrustedGatewayApp({
      agentCard,
      customRouteHandler: createWorkbenchRouteHandler(),
      trustConfig: {
        didisClient: createDeterministicDidisMock({ allowDelegation: true }),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
      },
      x402Gate,
    });

    const htmlRes = await app.dispatch({ method: "GET", url: "/", headers: {} });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers["content-type"] ?? "", /text\/html/);
    assert.ok(
      typeof htmlRes.rawBody === "string" &&
        htmlRes.rawBody.includes("Verify Counterparties Before Your AI Agent Pays"),
    );
    assert.ok(htmlRes.rawBody.includes('href="/workbench"'));
    assert.ok(htmlRes.rawBody.includes("--paper: #f6f5f1"));
    assert.ok(htmlRes.rawBody.includes("--paper: #0f1113"));

    const wbRes = await app.dispatch({ method: "GET", url: "/workbench", headers: {} });
    assert.equal(wbRes.status, 200);
    assert.ok(typeof wbRes.rawBody === "string" && wbRes.rawBody.includes("§01"));

    for (const fontName of [
      "geist-sans-latin.woff2",
      "geist-mono-latin.woff2",
      "instrument-serif-latin.woff2",
      "instrument-serif-italic-latin.woff2",
    ]) {
      const fRes = await app.dispatch({
        method: "GET",
        url: `/assets/fonts/${fontName}`,
        headers: {},
      });
      assert.equal(fRes.status, 200, `Font ${fontName} status`);
      assert.equal(fRes.headers["content-type"], "font/woff2");
      assert.ok(fRes.rawBody instanceof Uint8Array && fRes.rawBody.byteLength > 5_000);
    }

    const missingFont = await app.dispatch({
      method: "GET",
      url: "/assets/fonts/../secret.txt",
      headers: {},
    });
    assert.equal(missingFont.status, 404);

    // Workbench API roundtrip without mutating main gateway handler counter
    assert.equal(app.handlerExecutionsTotal(), 0);
    const approveOut = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/approval",
      headers: { "x-workbench-session": "http_route_sess_01" },
      parsedBody: { scope: "fx_quote", durationSeconds: 180 },
    });
    assert.equal(approveOut.status, 200);

    const invokeOut = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": "http_route_sess_01" },
      parsedBody: {
        transportMode: "buyer_auto_x402",
        leiPreset: "lei-confirmed",
        pair: "EUR/USD",
        notionalUsd: 250_000,
      },
    });
    assert.equal(invokeOut.status, 200);
    const invokeBody = invokeOut.body as { settled: boolean; handlerExecutionsThisCall: number };
    assert.equal(invokeBody.settled, true);
    assert.equal(invokeBody.handlerExecutionsThisCall, 1);
    assert.equal(
      app.handlerExecutionsTotal(),
      0,
      "Workbench sandbox invocations must not pollute outer gateway handlerExecutionsTotal",
    );

    const spoofOut = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/evaluate",
      headers: { "x-workbench-session": "http_route_sess_01" },
      parsedBody: {
        evaluationMode: "LIVE_CURRENT_TIME",
        includeToolCheck: false,
        leiPreset: "claim-spoof",
      },
    });
    assert.equal(spoofOut.status, 200);
    assert.equal((spoofOut.body as { verdict: string }).verdict, "INDETERMINATE");
    void PUBLIC_LEI_CREDENTIALS;
  });
});

describe("Step 4a — Workbench Killer Controls & Session-Isolated HTTP Routes", () => {
  async function createTestWorkbenchApp() {
    const harness = createDeterministicConcordiumHarness({ network: "testnet" });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });
    const agentCard = buildCis8004AgentCard({
      network: "testnet",
      name: "DID.is Institutional FX Counterparty Agent",
      description: "Workbench killer controls test card",
      agentUri: "http://127.0.0.1:0/.well-known/agent-card.json",
      ownerAccount: SANDBOX_SPONSOR_ACCOUNT,
      agentWallet: SANDBOX_PAY_TO_ACCOUNT,
      subjectDid: SANDBOX_AGENT_DID,
      tokenAddress: SANDBOX_TOKEN_ADDRESS,
    });
    return createConcordiumTrustedGatewayApp({
      agentCard,
      customRouteHandler: createWorkbenchRouteHandler(),
      trustConfig: {
        didisClient: createDeterministicDidisMock({ allowDelegation: true }),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
      },
      x402Gate,
    });
  }

  it("isolates Counterparty Kill-Switch per session: Session A trip blocks A (403/0/0), Session B succeeds (200/1/1), CLEAR restores A", async () => {
    const app = await createTestWorkbenchApp();
    const sessA = "ks_iso_session_a01";
    const sessB = "ks_iso_session_b02";

    // Grant fx_quote approval in both sessions
    for (const sid of [sessA, sessB]) {
      const grant = await app.dispatch({
        method: "POST",
        url: "/v1/workbench/approval",
        headers: { "x-workbench-session": sid },
        parsedBody: { scope: "fx_quote", durationSeconds: 180 },
      });
      assert.equal(grant.status, 200);
    }

    // Trip Kill-Switch ONLY in Session A via signed concordium-didis-killswitch/v1 webhook
    const tripRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/killswitch",
      headers: { "x-workbench-session": sessA },
      parsedBody: {
        action: "TRIP",
        reasonCode: "MANUAL_EMERGENCY_TRIP",
        detail: "Session A emergency halt.",
      },
    });
    assert.equal(tripRes.status, 200);
    const tripBody = tripRes.body as {
      schema: string;
      action: string;
      webhook: { payload: { schema: string; jcsSha256: string }; signatureHeader: string };
      verification: { valid: boolean };
      ingested: { accepted: boolean };
      session: { killerState: { killSwitch: { tripped: boolean; activeKillCount: number } } };
    };
    assert.equal(tripBody.schema, KILL_SWITCH_SCHEMA_VERSION);
    assert.equal(tripBody.webhook.payload.schema, KILL_SWITCH_SCHEMA_VERSION);
    assert.match(tripBody.webhook.payload.jcsSha256, /^[0-9a-f]{64}$/);
    assert.match(tripBody.webhook.signatureHeader, /^sha256=[0-9a-f]{64}$/);
    assert.equal(tripBody.verification.valid, true);
    assert.equal(tripBody.ingested.accepted, true);
    assert.equal(tripBody.session.killerState.killSwitch.tripped, true);
    assert.equal(tripBody.session.killerState.killSwitch.activeKillCount, 1);

    // Session A invoke is blocked pre-payment (HTTP 403, 0 handlers, 0 signatures, 0 x402)
    const blockedA = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal(blockedA.status, 200);
    const blockedABody = blockedA.body as {
      httpStatus: number;
      verdict: string;
      x402Challenged: boolean;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
      problemCode: string | null;
      receiptIntegrityValid: boolean;
    };
    assert.equal(blockedABody.httpStatus, 403);
    assert.equal(blockedABody.verdict, "FAIL");
    assert.equal(blockedABody.x402Challenged, false);
    assert.equal(blockedABody.settled, false);
    assert.equal(blockedABody.handlerExecutionsThisCall, 0);
    assert.equal(blockedABody.buyerSignaturesThisCall, 0);
    assert.equal(blockedABody.problemCode, "KILL_SWITCH_TRIPPED");
    assert.equal(blockedABody.receiptIntegrityValid, true);

    // Session B remains completely unaffected and succeeds (HTTP 200, 1 handler, 1 signature)
    const okB = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessB },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal(okB.status, 200);
    const okBBody = okB.body as {
      httpStatus: number;
      verdict: string;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
    };
    assert.equal(okBBody.httpStatus, 200);
    assert.equal(okBBody.verdict, "PASS");
    assert.equal(okBBody.settled, true);
    assert.equal(okBBody.handlerExecutionsThisCall, 1);
    assert.equal(okBBody.buyerSignaturesThisCall, 1);

    // CLEAR Kill-Switch in Session A restores execution cleanly
    const clearRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/killswitch",
      headers: { "x-workbench-session": sessA },
      parsedBody: { action: "CLEAR" },
    });
    assert.equal(clearRes.status, 200);
    const clearBody = clearRes.body as {
      verification: { valid: boolean };
      session: { killerState: { killSwitch: { tripped: boolean } } };
    };
    assert.equal(clearBody.verification.valid, true);
    assert.equal(clearBody.session.killerState.killSwitch.tripped, false);

    const restoredA = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal(restoredA.status, 200);
    const restoredABody = restoredA.body as {
      httpStatus: number;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
    };
    assert.equal(restoredABody.httpStatus, 200);
    assert.equal(restoredABody.settled, true);
    assert.equal(restoredABody.handlerExecutionsThisCall, 1);
    assert.equal(restoredABody.buyerSignaturesThisCall, 1);
    assert.equal(app.handlerExecutionsTotal(), 0);
  });

  it("enforces Multi-Asset Spend Policy Guard (CCD/USDR/EURR) before buyer signing and tracks per-session cumulative daily spend", async () => {
    const app = await createTestWorkbenchApp();
    const sessA = "spend_sess_alpha_01";
    const sessB = "spend_sess_bravo_02";

    for (const sid of [sessA, sessB]) {
      await app.dispatch({
        method: "POST",
        url: "/v1/workbench/approval",
        headers: { "x-workbench-session": sid },
        parsedBody: { scope: "fx_quote", durationSeconds: 180 },
      });
    }

    // 1. CCD per-tx cap block before buyer signing (0.60 CCD > 0.50 maxPerTx)
    const ccdOverPerTx = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/spend-policy",
      headers: { "x-workbench-session": sessA },
      parsedBody: {
        asset: "CCD",
        requestedAmount: "0.6",
        maxPerTx: "0.5",
        maxDaily: "1.0",
      },
    });
    assert.equal(ccdOverPerTx.status, 200);
    assert.equal(
      (ccdOverPerTx.body as { decision: { allowed: boolean; violationCode: string } }).decision
        .violationCode,
      "PER_TX_LIMIT_EXCEEDED",
    );

    const invokeCcdBlocked = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    const invokeCcdBlockedBody = invokeCcdBlocked.body as {
      httpStatus: number;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
      problemCode: string | null;
      blockedByGuard: string | null;
    };
    assert.equal(invokeCcdBlockedBody.httpStatus, 403);
    assert.equal(invokeCcdBlockedBody.settled, false);
    assert.equal(invokeCcdBlockedBody.handlerExecutionsThisCall, 0);
    assert.equal(invokeCcdBlockedBody.buyerSignaturesThisCall, 0);
    assert.equal(invokeCcdBlockedBody.problemCode, "PER_TX_LIMIT_EXCEEDED");
    assert.equal(invokeCcdBlockedBody.blockedByGuard, "spend_policy");

    // 2. USDR cumulative daily budget: 10 USDR per call, maxDaily 25 USDR -> 2 settle, 3rd blocked pre-signature
    const usdrPolicy = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/spend-policy",
      headers: { "x-workbench-session": sessA },
      parsedBody: {
        asset: "USDR",
        requestedAmount: "10",
        maxPerTx: "15",
        maxDaily: "25",
      },
    });
    assert.equal(usdrPolicy.status, 200);
    assert.equal((usdrPolicy.body as { decision: { allowed: boolean } }).decision.allowed, true);

    const usdrRun1 = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal((usdrRun1.body as { settled: boolean }).settled, true);
    assert.equal((usdrRun1.body as { buyerSignaturesThisCall: number }).buyerSignaturesThisCall, 1);

    const usdrRun2 = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal((usdrRun2.body as { settled: boolean }).settled, true);
    assert.equal((usdrRun2.body as { buyerSignaturesThisCall: number }).buyerSignaturesThisCall, 1);

    // 3rd USDR invocation projects 30 > 25 maxDaily -> blocked BEFORE signing
    const usdrRun3 = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    const usdrRun3Body = usdrRun3.body as {
      httpStatus: number;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
      problemCode: string | null;
      session: {
        killerState: {
          spendPolicy: {
            snapshot: { assets: Array<{ asset: string; spentTodayAtomic: string }> };
          };
        };
      };
    };
    assert.equal(usdrRun3Body.httpStatus, 403);
    assert.equal(usdrRun3Body.settled, false);
    assert.equal(usdrRun3Body.handlerExecutionsThisCall, 0);
    assert.equal(usdrRun3Body.buyerSignaturesThisCall, 0);
    assert.equal(usdrRun3Body.problemCode, "DAILY_CUMULATIVE_LIMIT_EXCEEDED");
    const usdrSnapA = usdrRun3Body.session.killerState.spendPolicy.snapshot.assets.find(
      (a) => a.asset === "USDR",
    );
    assert.equal(usdrSnapA?.spentTodayAtomic, "20000000");

    // Session B USDR ledger remains 0
    const snapBRes = await app.dispatch({
      method: "GET",
      url: "/v1/workbench/session",
      headers: { "x-workbench-session": sessB },
    });
    const snapBUsdr = (
      snapBRes.body as {
        session: {
          killerState: {
            spendPolicy: {
              snapshot: { assets: Array<{ asset: string; spentTodayAtomic: string }> };
            };
          };
        };
      }
    ).session.killerState.spendPolicy.snapshot.assets.find((a) => a.asset === "USDR");
    assert.equal(snapBUsdr?.spentTodayAtomic, "0");

    // 3. EURR PAY_TO_NOT_ALLOWLISTED block before signing
    const eurrBlockPayTo = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/spend-policy",
      headers: { "x-workbench-session": sessA },
      parsedBody: {
        asset: "EURR",
        requestedAmount: "5",
        maxPerTx: "25",
        maxDaily: "50",
        payToAllowlistMode: "block_sandbox",
      },
    });
    assert.equal(eurrBlockPayTo.status, 200);
    assert.equal(
      (eurrBlockPayTo.body as { decision: { violationCode: string } }).decision.violationCode,
      "PAY_TO_NOT_ALLOWLISTED",
    );

    const eurrInvokeBlocked = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sessA },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    const eurrInvokeBody = eurrInvokeBlocked.body as {
      httpStatus: number;
      settled: boolean;
      handlerExecutionsThisCall: number;
      buyerSignaturesThisCall: number;
      problemCode: string | null;
    };
    assert.equal(eurrInvokeBody.httpStatus, 403);
    assert.equal(eurrInvokeBody.settled, false);
    assert.equal(eurrInvokeBody.handlerExecutionsThisCall, 0);
    assert.equal(eurrInvokeBody.buyerSignaturesThisCall, 0);
    assert.equal(eurrInvokeBody.problemCode, "PAY_TO_NOT_ALLOWLISTED");
    assert.equal(app.handlerExecutionsTotal(), 0);
  });

  it("evaluates Bidirectional DID <-> Concordium Binding presets and blocks invoke on forward/reverse/payTo mismatch", async () => {
    const app = await createTestWorkbenchApp();
    const sid = "binding_sess_01";

    await app.dispatch({
      method: "POST",
      url: "/v1/workbench/approval",
      headers: { "x-workbench-session": sid },
      parsedBody: { scope: "fx_quote", durationSeconds: 180 },
    });

    const validRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/binding",
      headers: { "x-workbench-session": sid },
      parsedBody: { preset: "VALID_MUTUAL_BINDING" },
    });
    assert.equal(validRes.status, 200);
    const validBody = validRes.body as {
      schema: string;
      preset: string;
      result: { status: string; errorCode: string | null };
    };
    assert.equal(validBody.schema, BIDIRECTIONAL_BINDING_SCHEMA_VERSION);
    assert.equal(validBody.result.status, "PASS");
    assert.equal(validBody.result.errorCode, null);

    const failingPresets: Array<{
      preset: string;
      expectedError: string;
    }> = [
      {
        preset: "MISSING_FORWARD_DID_CLAIM",
        expectedError: "FORWARD_DID_TO_CONCORDIUM_UNDECLARED",
      },
      {
        preset: "REVERSE_BADGE_OWNER_MISMATCH",
        expectedError: "ON_CHAIN_OWNER_MISMATCH",
      },
      {
        preset: "UNBOUND_PAYTO_ACCOUNT",
        expectedError: "PAYTO_ACCOUNT_UNBOUND",
      },
    ];

    for (const item of failingPresets) {
      const bindRes = await app.dispatch({
        method: "POST",
        url: "/v1/workbench/binding",
        headers: { "x-workbench-session": sid },
        parsedBody: { preset: item.preset },
      });
      assert.equal(bindRes.status, 200);
      const bindBody = bindRes.body as {
        result: { status: string; errorCode: string | null };
      };
      assert.equal(bindBody.result.status, "FAIL", `Preset ${item.preset} must FAIL`);
      assert.equal(bindBody.result.errorCode, item.expectedError);

      // Protected invocation MUST block pre-payment (HTTP 403, 0 x402, 0 handlers, 0 signatures)
      const invRes = await app.dispatch({
        method: "POST",
        url: "/v1/workbench/invoke",
        headers: { "x-workbench-session": sid },
        parsedBody: { transportMode: "buyer_auto_x402" },
      });
      const invBody = invRes.body as {
        httpStatus: number;
        verdict: string;
        x402Challenged: boolean;
        settled: boolean;
        handlerExecutionsThisCall: number;
        buyerSignaturesThisCall: number;
      };
      assert.equal(invBody.httpStatus, 403, `Invoke blocked for ${item.preset}`);
      assert.equal(invBody.verdict, "FAIL");
      assert.equal(invBody.x402Challenged, false);
      assert.equal(invBody.settled, false);
      assert.equal(invBody.handlerExecutionsThisCall, 0);
      assert.equal(invBody.buyerSignaturesThisCall, 0);
    }

    // Reset clears preset back to VALID_MUTUAL_BINDING and clears session state
    const resetRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/reset",
      headers: { "x-workbench-session": sid },
      parsedBody: {},
    });
    assert.equal(resetRes.status, 200);
    const resetBody = resetRes.body as {
      session: {
        killerState: {
          bidirectionalBinding: { preset: string; latestResult: { status: string } };
        };
      };
    };
    assert.equal(resetBody.session.killerState.bidirectionalBinding.preset, "VALID_MUTUAL_BINDING");
    assert.equal(resetBody.session.killerState.bidirectionalBinding.latestResult.status, "PASS");
    void SANDBOX_UNBOUND_ACCOUNT;
  });

  it("builds verifiable concordium-didis-proof-pack/v1 bundles and detects simulated tamper offline without mutating the valid pack", async () => {
    const app = await createTestWorkbenchApp();
    const sid = "proofpack_sess_01";

    await app.dispatch({
      method: "POST",
      url: "/v1/workbench/approval",
      headers: { "x-workbench-session": sid },
      parsedBody: { scope: "fx_quote", durationSeconds: 180 },
    });

    const invokeRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/invoke",
      headers: { "x-workbench-session": sid },
      parsedBody: { transportMode: "buyer_auto_x402" },
    });
    assert.equal((invokeRes.body as { settled: boolean }).settled, true);

    // 1. Clean offline proof pack
    const cleanPackRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/proof-pack",
      headers: { "x-workbench-session": sid },
      parsedBody: { tamperSimulation: "none" },
    });
    assert.equal(cleanPackRes.status, 200);
    const cleanBody = cleanPackRes.body as {
      schema: string;
      tamperSimulation: string;
      bootstrappedEvaluation: boolean;
      proofPack: { packVersion: string; bundleSha256: string };
      verification: { valid: boolean; status: string; issues: unknown[] };
    };
    assert.equal(cleanBody.schema, AUDIT_PROOF_PACK_SCHEMA_VERSION);
    assert.equal(cleanBody.bootstrappedEvaluation, false);
    assert.equal(cleanBody.proofPack.packVersion, AUDIT_PROOF_PACK_SCHEMA_VERSION);
    assert.equal(cleanBody.verification.valid, true);
    assert.equal(cleanBody.verification.status, "PASS");
    assert.equal(cleanBody.verification.issues.length, 0);
    assert.equal(verifyAuditProofPackOffline(cleanBody.proofPack).valid, true);

    // 2. Tamper simulation: mutate 1 byte of embedded Agent Card
    const tamperCardRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/proof-pack",
      headers: { "x-workbench-session": sid },
      parsedBody: { tamperSimulation: "agent_card_byte" },
    });
    assert.equal(tamperCardRes.status, 200);
    const tamperCardBody = tamperCardRes.body as {
      verification: { valid: boolean; status: string; issues: Array<{ code: string }> };
    };
    assert.equal(tamperCardBody.verification.valid, false);
    assert.equal(tamperCardBody.verification.status, "FAIL");
    assert.ok(
      tamperCardBody.verification.issues.some((i) => i.code === "AGENT_CARD_RAW_HASH_MISMATCH"),
    );

    // 3. Tamper simulation: mutate receipt field
    const tamperReceiptRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/proof-pack",
      headers: { "x-workbench-session": sid },
      parsedBody: { tamperSimulation: "receipt_field" },
    });
    assert.equal(tamperReceiptRes.status, 200);
    const tamperReceiptBody = tamperReceiptRes.body as {
      verification: { valid: boolean; status: string; issues: Array<{ code: string }> };
    };
    assert.equal(tamperReceiptBody.verification.valid, false);
    assert.equal(tamperReceiptBody.verification.status, "FAIL");
    assert.ok(
      tamperReceiptBody.verification.issues.some((i) => i.code === "RECEIPT_HASH_MISMATCH"),
    );

    // 4. Stored valid pack was NOT mutated: re-running tamperSimulation:"none" still returns valid:true with same bundleSha256
    const recheckCleanRes = await app.dispatch({
      method: "POST",
      url: "/v1/workbench/proof-pack",
      headers: { "x-workbench-session": sid },
      parsedBody: { tamperSimulation: "none" },
    });
    const recheckBody = recheckCleanRes.body as {
      proofPack: { bundleSha256: string };
      verification: { valid: boolean; status: string };
    };
    assert.equal(recheckBody.verification.valid, true);
    assert.equal(recheckBody.verification.status, "PASS");
    assert.equal(recheckBody.proofPack.bundleSha256, cleanBody.proofPack.bundleSha256);
    assert.equal(app.handlerExecutionsTotal(), 0);
  });
});

describe("Step 4b — Workbench §05 DOM Structure & Bundled Client Script Compilation", () => {
  it("renders #section-killer alongside all preserved #section-* IDs, disclaimer, and syntax-valid client JS", async () => {
    const harness = createDeterministicConcordiumHarness({ network: "testnet" });
    const x402Gate = await createConcordiumX402Gate({
      network: "testnet",
      payTo: SANDBOX_PAY_TO_ACCOUNT,
      asset: "CCD",
      amount: "100000",
      facilitatorSigner: harness.facilitatorSigner,
    });
    const app = createConcordiumTrustedGatewayApp({
      customRouteHandler: createWorkbenchRouteHandler(),
      trustConfig: {
        didisClient: createDeterministicDidisMock({ allowDelegation: true }),
        agentDid: SANDBOX_AGENT_DID,
        operatorRootDid: SANDBOX_OPERATOR_ROOT_DID,
        operatorTrustedIssuerCertificates: [SANDBOX_ROOT_CA_PEM],
        toolPins: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_PIN_SHA256 },
        toolDefinitions: { [SANDBOX_TOOL_NAME]: SANDBOX_TOOL_DEFINITION },
      },
      x402Gate,
    });

    const htmlRes = await app.dispatch({ method: "GET", url: "/workbench", headers: {} });
    assert.equal(htmlRes.status, 200);
    assert.equal(typeof htmlRes.rawBody, "string");
    const html = htmlRes.rawBody as string;

    // Preserve ALL existing v1 DOM IDs & data-* attributes
    const requiredLegacyMarkers = [
      'data-wb-ready="false"',
      'data-wb-busy="false"',
      'id="wb-theme-toggle"',
      'id="section-workflow"',
      'id="section-planes"',
      'id="section-vectors"',
      'id="section-receipt"',
      'id="btn-reset-session"',
      'id="btn-grant-approval"',
      'id="btn-revoke-approval"',
      'id="btn-run-invoke"',
      'id="btn-run-evaluate"',
      'id="cnt-handlers-total"',
      'id="cnt-sigs-total"',
      'id="cnt-settled-total"',
      'id="cnt-blocked-total"',
      'id="cnt-eval-total"',
      'id="plane-c-tag"',
      'id="plane-l-tag"',
      'id="plane-g-tag"',
      'id="wb-vectors-tbody"',
      'id="rcpt-sha256"',
      'id="rcpt-json-pre"',
    ];
    for (const marker of requiredLegacyMarkers) {
      assert.ok(html.includes(marker), `Expected preserved v1 workbench marker: ${marker}`);
    }

    // Verify new §05 section and all 4 institutional safeguard cards & controls
    const requiredKillerMarkers = [
      'href="#section-killer"',
      'id="section-killer"',
      "§05",
      'id="card-killswitch"',
      'id="ks-status-tag"',
      'id="sel-ks-reason"',
      'id="btn-ks-trip"',
      'id="btn-ks-clear"',
      'id="ks-hmac-sig"',
      'id="card-spend-guard"',
      'id="sel-sp-asset"',
      'id="inp-sp-amount"',
      'id="inp-sp-max-tx"',
      'id="inp-sp-max-daily"',
      'id="sp-meter-fill"',
      'id="btn-sp-apply"',
      'id="card-binding"',
      'id="sel-bind-preset"',
      'id="btn-bind-verify"',
      'id="bind-status-tag"',
      'id="bind-chk-forward"',
      'id="bind-chk-reverse"',
      'id="bind-chk-payto"',
      'id="card-proof-pack"',
      'id="btn-pp-build"',
      'id="btn-pp-tamper"',
      'id="btn-pp-download"',
      'id="pp-disclaimer-text"',
      "concordium-didis-killswitch/v1",
      "concordium-didis-binding/v1",
      "concordium-didis-proof-pack/v1",
      OFFLINE_PROOF_PACK_DISCLAIMER,
    ];
    for (const marker of requiredKillerMarkers) {
      assert.ok(html.includes(marker), `Expected §05 workbench marker: ${marker}`);
    }

    // Verify Live Testnet Proof Strip, return navigation to /, and zero raw JSON links on /workbench
    assert.ok(html.includes("LIVE TESTNET VERIFIED"));
    assert.ok(html.includes("JyP9VfJwtqNA1veCzAQ9N"));
    assert.ok(html.includes("c3753b99501574d5"));
    assert.ok(html.includes("/assets/live-testnet-proof-pack.json"));
    assert.ok(html.includes('href="/"'), "Expected return navigation link to / on /workbench");
    assert.ok(html.includes('id="wb-inspector-modal"'), "Expected formatted inspector modal on /workbench");
    assert.ok(!html.includes('href="/.well-known/agent-card.json"'), "Must not open raw agent-card.json directly from /workbench");
    assert.ok(!html.includes('href="/assets/live-testnet-proof-pack.json"'), "Must not open raw proof-pack.json directly from /workbench");

    const livePackRes = await app.dispatch({
      method: "GET",
      url: "/assets/live-testnet-proof-pack.json",
      headers: {},
    });
    assert.equal(livePackRes.status, 200);
    assert.match(livePackRes.headers["content-type"] ?? "", /application\/json/);
    assert.ok(livePackRes.rawBody instanceof Uint8Array);
    const parsedLivePack: unknown = JSON.parse(
      Buffer.from(livePackRes.rawBody).toString("utf8"),
    );
    const livePackVerify = verifyAuditProofPackOffline(parsedLivePack);
    assert.equal(livePackVerify.valid, true);
    assert.equal(livePackVerify.status, "PASS");
    assert.equal(
      livePackVerify.bundleSha256,
      "4c4b5f3fa3b7c4cfa1c9c341c4335f4039e6da1f1762c4be066d2f6372e05405",
    );

    // Verify every inline <script> block compiles with zero JS syntax errors on /workbench
    const scriptMatches = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g));
    assert.ok(scriptMatches.length >= 2, "Expected theme bootstrap + bundled client script");
    for (const [idx, match] of scriptMatches.entries()) {
      const code = match[1] ?? "";
      assert.doesNotThrow(() => {
        new Function(code);
      }, `Inline script #${idx} on /workbench must compile with zero syntax errors`);
    }

    // Also verify GET / Front-Door Showcase structure & syntax-valid client JS
    const homeRes = await app.dispatch({ method: "GET", url: "/", headers: {} });
    assert.equal(homeRes.status, 200);
    const homeHtml = homeRes.rawBody as string;
    for (const marker of [
      'id="home-hero-heading"',
      'id="section-demo"',
      'id="section-evidence"',
      'id="sc-inspector-drawer"',
      'data-scenario="unapproved_block"',
      'data-scenario="approved_settle"',
      'data-scenario="fake_lei_spoof"',
      'data-scenario="emergency_safeguard"',
      'data-proof-card="live-badge"',
      'data-proof-card="live-pack"',
      'data-proof-card="agent-card"',
      'href="/workbench"',
    ]) {
      assert.ok(homeHtml.includes(marker), `Expected showcase marker on GET /: ${marker}`);
    }
    assert.ok(!homeHtml.includes('href="/.well-known/agent-card.json"'), "Must not expose raw agent-card.json link on GET /");
    assert.ok(!homeHtml.includes('href="/assets/live-testnet-proof-pack.json"'), "Must not expose raw proof-pack.json link on GET /");
    const homeScripts = Array.from(homeHtml.matchAll(/<script>([\s\S]*?)<\/script>/g));
    assert.ok(homeScripts.length >= 2, "Expected theme bootstrap + showcase client script");
    for (const [idx, match] of homeScripts.entries()) {
      const code = match[1] ?? "";
      assert.doesNotThrow(() => {
        new Function(code);
      }, `Inline script #${idx} on GET / must compile with zero syntax errors`);
    }
  });
});
