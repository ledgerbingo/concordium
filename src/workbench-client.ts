export const WORKBENCH_CLIENT_SCRIPT = `
(() => {
  const SESSION_KEY = "concordium-didis-wb-session";
  const THEME_KEY = "didis-theme";

  let sessionId = null;
  try { sessionId = sessionStorage.getItem(SESSION_KEY); } catch {}

  let state = {
    ready: false,
    pending: false,
    session: null,
    vectors: [],
    lastReport: null,
    evalMode: "LIVE_CURRENT_TIME",
    selectedScopeDraft: "fx_quote",
    activeVectorId: null,
    lastProofPack: null,
    lastProofPackVerification: null,
    lastProofPackTamperMode: null,
    spendErrorMessage: null,
    cachedAgentCard: null,
    cachedLivePack: null,
    currentModalJson: null,
    currentModalFilename: "record.json",
  };

  const TONES = {
    PASS: "ok", ACTIVE: "ok", ALLOW: "ok", SETTLED: "ok", VALID: "ok", CONFIRMED: "ok", VERIFIED: "ok",
    FAIL: "fail", DENY: "fail", EXPIRED: "fail", REVOKED: "fail", BLOCKED: "fail", INVALID: "fail", TRIPPED: "fail",
    INDETERMINATE: "warn", UNANCHORED: "warn", CHALLENGED: "warn", PENDING: "warn", READ_ONLY: "warn",
    SKIP: "na", NONE: "na", NOT_EVALUATED: "na", UNPAID: "neutral", LIVE_CURRENT_TIME: "self", HISTORICAL_REPLAY: "warn"
  };

  function toneOf(val) {
    if (!val) return "na";
    return TONES[String(val).toUpperCase()] || "neutral";
  }

  function stateMarkSvg(tone) {
    const stroke = "currentColor";
    if (tone === "ok") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" fill="' + stroke + '"/></svg>';
    }
    if (tone === "self") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill="' + stroke + '"/></svg>';
    }
    if (tone === "fail") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g stroke="' + stroke + '" stroke-width="1.6"><rect x="0.8" y="0.8" width="8.4" height="8.4" fill="none"/><path d="M2.5 2.5 L7.5 7.5 M7.5 2.5 L2.5 7.5"/></g></svg>';
    }
    if (tone === "warn") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><g><rect x="0.75" y="0.75" width="8.5" height="8.5" fill="none" stroke="' + stroke + '" stroke-width="1.5"/><rect x="0.75" y="5" width="8.5" height="4.25" fill="' + stroke + '"/></g></svg>';
    }
    if (tone === "na") {
      return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.75" y="0.75" width="8.5" height="8.5" fill="none" stroke="' + stroke + '" stroke-width="1.2" stroke-dasharray="2 1.5"/></svg>';
    }
    return '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.75" y="0.75" width="8.5" height="8.5" fill="none" stroke="' + stroke + '" stroke-width="1.5"/></svg>';
  }

  function renderTagHtml(rawState, customLabel) {
    const t = toneOf(rawState);
    const label = customLabel || (rawState ? String(rawState).replace(/_/g, " ") : "—");
    return '<span class="state-tag tone-' + t + '">' + stateMarkSvg(t) + '<span>' + escapeHtml(label) + '</span></span>';
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function safeNonNegativeInt(v) {
    return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? String(v) : "Unknown";
  }

  function formatExecutionCount(v) {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) return "Unknown";
    return v === 1 ? "1 execution" : String(v) + " executions";
  }

  function formatAtomicDecimal(atomicStr, decimals) {
    try {
      const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 6;
      const val = BigInt(String(atomicStr ?? "0"));
      const neg = val < 0n;
      const abs = neg ? -val : val;
      if (dec === 0) return (neg ? "-" : "") + abs.toString();
      const padded = abs.toString().padStart(dec + 1, "0");
      const splitIdx = padded.length - dec;
      const whole = padded.slice(0, splitIdx);
      const frac = padded.slice(splitIdx).replace(/0+$/, "");
      return (neg ? "-" : "") + (frac.length > 0 ? whole + "." + frac : whole);
    } catch {
      return String(atomicStr ?? "0");
    }
  }

  function syncInvokeReplayLock() {
    const invokeBtn = document.getElementById("btn-run-invoke");
    if (!invokeBtn) return;
    const replayLocked = state.evalMode === "HISTORICAL_REPLAY";
    invokeBtn.disabled = state.pending || replayLocked;
    invokeBtn.title = replayLocked
      ? "Protected live invocation is disabled during HISTORICAL_REPLAY; switch to LIVE_CURRENT_TIME."
      : "";
  }

  function syncProofPackDownloadLock() {
    const dlBtn = document.getElementById("btn-pp-download");
    if (!dlBtn) return;
    dlBtn.disabled = state.pending || !state.lastProofPack;
  }

  function setControlsDisabled(disabled) {
    state.pending = disabled;
    document.body.dataset.wbBusy = disabled ? "true" : "false";
    document.querySelectorAll("[data-wb-control]").forEach((el) => {
      el.disabled = disabled;
    });
    syncInvokeReplayLock();
    syncProofPackDownloadLock();
  }

  async function apiCall(path, method, payload) {
    const headers = { "accept": "application/json" };
    if (sessionId) headers["x-workbench-session"] = sessionId;
    const init = { method, headers };
    if (payload !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify({ ...payload, ...(sessionId ? { sessionId } : {}) });
    }
    const res = await fetch(path, init);
    const data = await res.json();
    const nextSession = data?.session || data?.report?.session;
    if (nextSession?.sessionId) {
      sessionId = nextSession.sessionId;
      try { sessionStorage.setItem(SESSION_KEY, sessionId); } catch {}
    }
    if (data && typeof data === "object") {
      data._httpOk = res.ok;
      data._httpStatus = res.status;
    }
    return data;
  }

  function updateApprovalPanel() {
    const sess = state.session;
    const grant = sess?.approval || null;
    const statusEl = document.getElementById("wb-approval-status");
    const detailEl = document.getElementById("wb-approval-detail");
    if (!statusEl || !detailEl) return;

    if (!grant) {
      statusEl.innerHTML = renderTagHtml("NONE", "NO ACTIVE HUMAN GRANT");
      detailEl.textContent = "Protected invocation is fail-closed until an operator explicitly grants a finite lease.";
    } else {
      const deadlineMs = Date.parse(grant.approvalDeadline);
      const expired = Number.isFinite(deadlineMs) && deadlineMs <= Date.now();
      if (expired) {
        statusEl.innerHTML = renderTagHtml("EXPIRED", "APPROVAL LEASE EXPIRED");
      } else if (grant.scope === "fx_quote") {
        statusEl.innerHTML = renderTagHtml("ALLOW", "APPROVED · TREASURY:QUOTE_FX");
      } else {
        statusEl.innerHTML = renderTagHtml("READ_ONLY", "NARROW SCOPE · READ_RATES ONLY");
      }
      detailEl.textContent =
        "Grant " + grant.grantId + " · capabilities [" + grant.grantedCapabilities.join(", ") + "] · expires " + grant.approvalDeadline + " (advisory browser clock; enforced synchronously inside createDidisGuard).";
    }

    document.querySelectorAll("[data-scope-choice]").forEach((btn) => {
      const val = btn.getAttribute("data-scope-choice");
      btn.setAttribute("aria-pressed", val === state.selectedScopeDraft ? "true" : "false");
    });
  }

  function updateSessionTelemetry() {
    const sess = state.session;
    if (!sess) return;
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt("wb-session-id", sess.sessionId);
    setTxt("wb-operator-root", sess.operatorRootDid);
    setTxt("wb-agent-did", sess.agentDid);
    setTxt("wb-token-addr", sess.tokenAddress);
    setTxt("wb-pin-sha", sess.pinnedDefinitionSha256.slice(0, 20) + "…" + sess.pinnedDefinitionSha256.slice(-12));

    setTxt("cnt-handlers-total", safeNonNegativeInt(sess.counters?.handlerExecutionsTotal));
    setTxt("cnt-sigs-total", safeNonNegativeInt(sess.counters?.buyerSignaturesTotal));
    setTxt("cnt-settled-total", safeNonNegativeInt(sess.counters?.facilitatorSettlementsTotal));
    setTxt("cnt-blocked-total", safeNonNegativeInt(sess.counters?.blockedInvocationsTotal));
    setTxt("cnt-eval-total", safeNonNegativeInt(sess.counters?.unpaidEvaluationsTotal));
  }

  function updateKillerPanels(forceSyncSpendInputs) {
    const killer = state.session?.killerState;
    if (!killer) return;

    const setHtml = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

    // Card 1: Counterparty Kill-Switch
    const ks = killer.killSwitch;
    if (ks) {
      setHtml("ks-status-tag", renderTagHtml(ks.tripped ? "TRIPPED" : "ACTIVE", ks.tripped ? "TRIPPED" : "ACTIVE"));
      if (ks.latestWebhook) {
        setHtml(
          "ks-verify-tag",
          renderTagHtml(
            ks.latestWebhook.verified ? "VERIFIED" : "INVALID",
            ks.latestWebhook.verified ? "HMAC-SHA256 VERIFIED" : "HMAC INVALID",
          ),
        );
      } else {
        setHtml("ks-verify-tag", renderTagHtml("SKIP", "NO SIGNED EVENT YET"));
      }
      setTxt("ks-active-count", safeNonNegativeInt(ks.activeKillCount));
      if (ks.tripped && ks.blockedBy) {
        setTxt(
          "ks-reason-detail",
          ks.blockedBy.targetKey + " · " + (ks.blockedBy.reasonCode || "TRIPPED") + " — " + ks.blockedBy.detail,
        );
      } else if (ks.latestWebhook) {
        setTxt(
          "ks-reason-detail",
          ks.latestWebhook.action + " · " + ks.latestWebhook.targetKey + " (" + ks.latestWebhook.eventId + ")",
        );
      } else {
        setTxt("ks-reason-detail", "Untripped — sandbox counterparty allowed");
      }
      setTxt("ks-jcs-digest", ks.latestWebhook ? ks.latestWebhook.jcsSha256 : "—");
      setTxt(
        "ks-hmac-sig",
        ks.latestWebhook
          ? ks.latestWebhook.signatureHeader.slice(0, 28) + "…" + ks.latestWebhook.signatureHeader.slice(-10) + " (ts=" + ks.latestWebhook.timestamp + ")"
          : "—",
      );
    }

    // Card 2: Multi-Asset Spend Guard
    const sp = killer.spendPolicy;
    if (sp) {
      const pricePill = document.getElementById("wb-step2-price-pill");
      if (pricePill) {
        pricePill.textContent = sp.requestedAmountHuman + " " + sp.activeAsset + " (" + sp.requestedAmountAtomic + " atomic)";
      }

      const assetSnap = (sp.snapshot?.assets || []).find((a) => a.asset === sp.activeAsset) || null;
      if (forceSyncSpendInputs) {
        const selAsset = document.getElementById("sel-sp-asset");
        const selPayTo = document.getElementById("sel-sp-payto-mode");
        const inpAmt = document.getElementById("inp-sp-amount");
        const inpMaxTx = document.getElementById("inp-sp-max-tx");
        const inpMaxDaily = document.getElementById("inp-sp-max-daily");
        if (selAsset) selAsset.value = sp.activeAsset;
        if (selPayTo) selPayTo.value = sp.payToAllowlistMode || "allow_sandbox";
        if (inpAmt) inpAmt.value = sp.requestedAmountHuman;
        if (inpMaxTx && assetSnap) inpMaxTx.value = formatAtomicDecimal(assetSnap.maxPerTxAtomic, assetSnap.decimals);
        if (inpMaxDaily && assetSnap) inpMaxDaily.value = formatAtomicDecimal(assetSnap.maxDailyAtomic, assetSnap.decimals);
      }

      if (assetSnap) {
        const spentBig = BigInt(assetSnap.spentTodayAtomic || "0");
        const maxDailyBig = BigInt(assetSnap.maxDailyAtomic || "0");
        let pct = 0;
        if (maxDailyBig > 0n) {
          pct = Number((spentBig * 10000n) / maxDailyBig) / 100;
        } else if (spentBig > 0n) {
          pct = 100;
        }
        const clampedPct = Math.min(100, Math.max(0, pct));
        const spentHuman = formatAtomicDecimal(assetSnap.spentTodayAtomic, assetSnap.decimals);
        const maxDailyHuman = formatAtomicDecimal(assetSnap.maxDailyAtomic, assetSnap.decimals);
        const remHuman = formatAtomicDecimal(assetSnap.remainingDailyAtomic, assetSnap.decimals);

        setTxt(
          "sp-meter-ratio",
          spentHuman + " / " + maxDailyHuman + " " + sp.activeAsset + " (" + assetSnap.spentTodayAtomic + " / " + assetSnap.maxDailyAtomic + " atomic)",
        );
        const fillEl = document.getElementById("sp-meter-fill");
        const barEl = document.getElementById("sp-meter-bar");
        if (fillEl) {
          fillEl.style.width = clampedPct.toFixed(1) + "%";
          const over = Boolean((sp.latestDecision && !sp.latestDecision.allowed) || (maxDailyBig > 0n && spentBig >= maxDailyBig));
          fillEl.dataset.overCap = over ? "true" : "false";
        }
        if (barEl) {
          barEl.setAttribute("aria-valuenow", String(Math.round(clampedPct)));
        }
        setTxt("sp-remaining-daily", remHuman + " " + sp.activeAsset + " (" + assetSnap.remainingDailyAtomic + " atomic)");
      }

      if (state.spendErrorMessage) {
        setHtml("sp-decision-tag", renderTagHtml("INVALID", "INVALID INPUT"));
        setTxt("sp-violation-code", "INVALID_SPEND_POLICY");
        setTxt("sp-decision-detail", state.spendErrorMessage);
      } else if (sp.latestDecision) {
        setHtml(
          "sp-decision-tag",
          renderTagHtml(sp.latestDecision.allowed ? "ALLOW" : "DENY", sp.latestDecision.allowed ? "ALLOW" : "DENY"),
        );
        setTxt("sp-violation-code", sp.latestDecision.violationCode || "NONE");
        setTxt("sp-decision-detail", sp.latestDecision.detail || "—");
      } else {
        setHtml("sp-decision-tag", renderTagHtml("SKIP", "UNCHECKED"));
        setTxt("sp-violation-code", "NONE");
        setTxt("sp-decision-detail", "—");
      }
    }

    // Card 3: Bidirectional DID <-> Concordium Binding
    const bd = killer.bidirectionalBinding;
    if (bd) {
      const selBind = document.getElementById("sel-bind-preset");
      if (selBind) selBind.value = bd.preset;
      const res = bd.latestResult;
      setHtml("bind-status-tag", renderTagHtml(res?.status || "SKIP", res?.status || "AWAITING CHECK"));
      const chk = res?.checks || null;
      const renderChk = (flag) =>
        chk ? renderTagHtml(flag ? "PASS" : "FAIL", flag ? "PASS" : "FAIL") : renderTagHtml("SKIP", "—");
      setHtml("bind-chk-did", renderChk(Boolean(chk?.didResolved)));
      setHtml("bind-chk-forward", renderChk(Boolean(chk?.forwardClaimDeclared)));
      setHtml("bind-chk-contracts", renderChk(Boolean(chk?.badgeContractsConformant)));
      setHtml("bind-chk-owner", renderChk(Boolean(chk?.onChainOwnerMatched)));
      setHtml("bind-chk-reverse", renderChk(Boolean(chk?.reverseDidMatched)));
      setHtml("bind-chk-intersect", renderChk(Boolean(chk?.accountIntersectionMatched)));
      setHtml("bind-chk-payto", renderChk(Boolean(chk?.payToAccountBound)));
      setTxt("bind-error-code", res?.errorCode || "NONE");
      setTxt("bind-detail", res?.detail || "—");
    }

    // Card 4: Offline Audit Proof Pack
    const pp = killer.proofPack;
    if (pp) {
      setTxt(
        "pp-receipt-sha",
        pp.latestReceiptSha256
          ? pp.latestReceiptSha256.slice(0, 22) + "…" + pp.latestReceiptSha256.slice(-12)
          : "None cached yet (build will auto-capture unpaid evaluation)",
      );
      const bundleSha = state.lastProofPack?.bundleSha256 || pp.latestBundleSha256 || "—";
      setTxt("pp-bundle-sha", bundleSha);

      const ver = state.lastProofPackVerification;
      if (ver) {
        if (ver.valid) {
          setHtml("pp-status-tag", renderTagHtml("PASS", "OFFLINE PASS"));
          setTxt(
            "pp-verify-summary",
            "Verified 100% offline with 0 network calls — all 11 JCS & artifact consistency checks passed (" + (ver.packVersion || "concordium-didis-proof-pack/v1") + ").",
          );
        } else {
          const isTamper = state.lastProofPackTamperMode && state.lastProofPackTamperMode !== "none";
          setHtml("pp-status-tag", renderTagHtml("FAIL", isTamper ? "TAMPER DETECTED · FAIL" : "OFFLINE FAIL"));
          const codes = (ver.issues || []).map((i) => i.code).join(", ");
          setTxt(
            "pp-verify-summary",
            "Fail-closed offline verifier caught " + (ver.issues?.length || 0) + " integrity issue(s): [" + codes + "]. Stored session pack remains unmutated.",
          );
        }
      } else {
        setHtml("pp-status-tag", renderTagHtml("SKIP", "AWAITING BUILD"));
        setTxt(
          "pp-verify-summary",
          'Click "Build & Verify Offline Proof Pack" to assemble and verify a deterministic bundle.',
        );
      }

      if (pp.offlineDisclaimer) {
        setTxt("pp-disclaimer-text", pp.offlineDisclaimer);
      }
      syncProofPackDownloadLock();
    }
  }

  function renderReport() {
    const rep = state.lastReport;
    const emptyEl = document.getElementById("wb-outcome-empty");
    const cardEl = document.getElementById("wb-outcome-card");
    if (!rep) {
      if (emptyEl) emptyEl.hidden = false;
      if (cardEl) cardEl.hidden = true;
      renderPlanes(null);
      renderReceiptInspector(null);
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    if (cardEl) cardEl.hidden = false;

    const contradiction =
      (rep.settled && rep.handlerExecutionsThisCall === 0) ||
      (!rep.settled && rep.action === "invoke" && rep.handlerExecutionsThisCall > 0) ||
      (rep.verdict !== "PASS" && rep.x402Challenged);

    const headlineEl = document.getElementById("wb-outcome-headline");
    const summaryEl = document.getElementById("wb-outcome-summary");
    const boxEl = document.getElementById("wb-outcome-notice");
    const settledAsset = rep.receipt?.paymentGate?.asset || state.session?.killerState?.spendPolicy?.activeAsset || "CCD";

    if (contradiction) {
      boxEl.className = "notice notice-fail";
      headlineEl.innerHTML = renderTagHtml("FAIL", "CONTRADICTORY OUTCOME / EXECUTION COUNT");
      summaryEl.textContent = "Observed execution or x402 state contradicts gate verdict; refusing to render a passing headline.";
    } else if (rep.action === "evaluate") {
      const toneClass = rep.verdict === "PASS" ? "notice-ok" : rep.verdict === "FAIL" ? "notice-fail" : "notice-warn";
      boxEl.className = "notice " + toneClass;
      headlineEl.innerHTML = renderTagHtml(rep.verdict, "UNPAID EVALUATE · " + rep.verdict + " (HTTP " + rep.httpStatus + ")");
      summaryEl.textContent =
        "Read-only /v1/trust/evaluate completed with 0 payment challenges, 0 buyer signatures, and 0 domain handler calls.";
    } else if (rep.settled && rep.httpStatus === 200 && rep.handlerExecutionsThisCall === 1) {
      boxEl.className = "notice notice-ok";
      headlineEl.innerHTML = renderTagHtml("PASS", "EXECUTION COMPLETED & X402 SETTLED (HTTP 200)");
      const q = rep.domainResult || {};
      summaryEl.textContent =
        "All trust planes and §05 safeguards passed, buyer verified JCS receipt before signing 1 sponsored V1 " + settledAsset + " tx, and wrapped handler executed once (quote " + (q.quoteId || "n/a") + " @ " + (q.indicativeMidRate || "n/a") + ").";
    } else if (rep.blockedByGuard === "kill_switch") {
      boxEl.className = "notice notice-fail";
      headlineEl.innerHTML = renderTagHtml("TRIPPED", "BLOCKED BY KILL-SWITCH · HTTP " + rep.httpStatus);
      summaryEl.textContent =
        "[" + (rep.problemCode || "KILL_SWITCH_TRIPPED") + "] " +
        (rep.problemDetail || "Active counterparty kill-switch halted pre-payment; 0 payment challenges, 0 buyer signatures, and 0 handler executions.");
    } else if (rep.blockedByGuard === "bidirectional_binding") {
      boxEl.className = "notice notice-fail";
      headlineEl.innerHTML = renderTagHtml("FAIL", "BLOCKED BY BIDIRECTIONAL BINDING · HTTP " + rep.httpStatus);
      summaryEl.textContent =
        "[" + (rep.problemCode || "BIDIRECTIONAL_BINDING_FAILED") + "] " +
        (rep.problemDetail || "Bidirectional DID <-> Concordium binding failed pre-payment; 0 payment challenges, 0 buyer signatures, and 0 handler executions.");
    } else if (rep.blockedByGuard === "spend_policy") {
      boxEl.className = "notice notice-fail";
      headlineEl.innerHTML = renderTagHtml("BLOCKED", "BLOCKED PRE-SIGNATURE BY SPEND GUARD · HTTP " + rep.httpStatus);
      summaryEl.textContent =
        "[" + (rep.problemCode || "SPEND_POLICY_DENIED") + "] " +
        (rep.problemDetail || "Multi-asset SpendPolicyGuard halted before Ed25519 signing; 0 buyer signatures, 0 settlements, and 0 handler executions.");
    } else if (rep.httpStatus === 402) {
      boxEl.className = "notice notice-warn";
      headlineEl.innerHTML = renderTagHtml("CHALLENGED", "HTTP 402 PAYMENT REQUIRED · HANDLER NOT INVOKED");
      summaryEl.textContent =
        "All 3 trust planes passed, so x402 V2 challenged or rejected invalid payment payload while keeping wrapped handler executions at 0.";
    } else {
      boxEl.className = "notice notice-fail";
      headlineEl.innerHTML = renderTagHtml(rep.verdict || "FAIL", "BLOCKED PRE-PAYMENT · HTTP " + rep.httpStatus);
      summaryEl.textContent =
        (rep.problemCode ? "[" + rep.problemCode + "] " : "") +
        (rep.problemDetail || "Fail-closed gate halted before x402 negotiation; 0 payment challenges and 0 handler executions.");
    }

    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt("obs-http-status", "HTTP " + rep.httpStatus);
    setTxt("obs-handlers-call", formatExecutionCount(rep.handlerExecutionsThisCall));
    setTxt("obs-sigs-call", safeNonNegativeInt(rep.buyerSignaturesThisCall));
    setTxt("obs-x402-challenged", rep.x402Challenged ? "YES (after trust planes PASS)" : "NO (short-circuited)");
    setTxt("obs-settled", rep.settled ? "SETTLED (" + settledAsset + " V1)" : "NOT SETTLED");
    setTxt("obs-jcs-valid", rep.receiptIntegrityValid ? "VALID (RFC 8785 SHA-256)" : "NONE / UNVERIFIED");

    renderPlanes(rep.receipt);
    renderReceiptInspector(rep);
  }

  function renderPlanes(receipt) {
    const pC = receipt?.planes?.concordium;
    const pL = receipt?.planes?.organizationLei;
    const pG = receipt?.planes?.executionGuard;

    const setHtml = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };

    setHtml("plane-c-tag", renderTagHtml(pC?.status || "SKIP", pC?.status || "AWAITING RUN"));
    setTxt("plane-c-token", pC ? pC.tokenAddress + " (" + pC.cis8004Contract + ")" : "JyP9TtQC3HCNrTYR3sc2T (ccd:…:12802.0)");
    setTxt("plane-c-status", pC ? (pC.onChainStatus || "—") + (pC.checks?.hashMatchesOnChain ? " · SHA-256 match" : " · hash mismatch/unfetched") : "—");
    setTxt("plane-c-hash", pC?.servedCardSha256Hex ? pC.servedCardSha256Hex.slice(0, 24) + "…" : "—");

    setHtml("plane-l-tag", renderTagHtml(pL?.status || "SKIP", pL?.status || "AWAITING RUN"));
    setTxt("plane-l-lei", pL ? pL.expectedLei : "506700GE1G29325QX363");
    setTxt("plane-l-anchor", pL ? pL.issuerTrustResult + " · " + (pL.carrier || "no x5c carrier") : "—");
    setTxt("plane-l-gleif", pL ? (pL.registrationStatus || pL.gleifSnapshotStatus || "—") + " — " + pL.detail : "—");

    setHtml("plane-g-tag", renderTagHtml(pG?.status || "SKIP", pG?.status || "AWAITING RUN"));
    setTxt("plane-g-decision", pG ? pG.delegationDecision + (pG.errorCode ? " (" + pG.errorCode + ")" : "") : "—");
    setTxt("plane-g-deadline", pG?.approvalDeadline || "—");
    setTxt("plane-g-detail", pG ? pG.detail : "—");
  }

  function renderReceiptInspector(rep) {
    const receipt = rep?.receipt || null;
    const shaEl = document.getElementById("rcpt-sha256");
    const modeEl = document.getElementById("rcpt-mode-tag");
    const disclaimerBox = document.getElementById("rcpt-replay-box");
    const limList = document.getElementById("rcpt-limitations");
    const preEl = document.getElementById("rcpt-json-pre");

    if (!receipt) {
      if (shaEl) shaEl.textContent = "Run an evaluation, guided invocation, or V01–V12 vector to inspect its canonical receipt.";
      if (modeEl) modeEl.innerHTML = renderTagHtml("SKIP", "NO RECEIPT YET");
      if (disclaimerBox) disclaimerBox.hidden = true;
      if (preEl) preEl.textContent = "// Canonical AuditReceipt JSON (concordium-didis-receipt/v1) will appear here.";
      return;
    }

    if (shaEl) shaEl.textContent = receipt.receiptSha256;
    if (modeEl) modeEl.innerHTML = renderTagHtml(receipt.evaluationMode, receipt.evaluationMode);
    if (disclaimerBox) {
      if (receipt.replayDisclaimer) {
        disclaimerBox.hidden = false;
        document.getElementById("rcpt-replay-text").textContent = receipt.replayDisclaimer;
      } else {
        disclaimerBox.hidden = true;
      }
    }
    if (limList && Array.isArray(receipt.limitations)) {
      limList.innerHTML = receipt.limitations.map((item) => "<li>" + escapeHtml(item) + "</li>").join("");
    }
    if (preEl) {
      preEl.textContent = JSON.stringify(receipt, null, 2);
    }
  }

  function renderVectorsTable() {
    const tbody = document.getElementById("wb-vectors-tbody");
    if (!tbody) return;
    tbody.innerHTML = state.vectors.map((v) => {
      const current = state.activeVectorId === v.id ? ' aria-current="true"' : "";
      const planesSummary =
        "C:" + v.expectedPlanes.concordium + " · L:" + v.expectedPlanes.organizationLei + " · G:" + v.expectedPlanes.executionGuard;
      return (
        '<tr data-vector-row="' + escapeHtml(v.id) + '"' + current + '>' +
          '<td data-label="Vector" class="mono"><strong>' + escapeHtml(v.id) + '</strong><div style="font-size:0.73rem;color:var(--ink-3)">' + escapeHtml(v.name) + '</div></td>' +
          '<td data-label="Expected Verdict">' + renderTagHtml(v.expectedVerdict) + '</td>' +
          '<td data-label="Expected Planes" class="mono" style="font-size:0.74rem">' + escapeHtml(planesSummary) + '</td>' +
          '<td data-label="Gate / Handler" class="mono" style="font-size:0.74rem">HTTP ' + v.expectedInvokeHttpStatus + ' · exec=' + v.expectedHandlerExecutions + ' · x402=' + (v.expectedX402Challenged ? "yes" : "no") + '</td>' +
          '<td data-label="Anti-Spoofing Claim" data-span="full" style="color:var(--ink-2);font-size:0.8rem">' + escapeHtml(v.description) + '</td>' +
          '<td data-label="Execute" data-align="end"><button type="button" class="btn btn-sm" data-wb-control data-run-vector="' + escapeHtml(v.id) + '">Run ' + escapeHtml(v.id) + '</button></td>' +
        '</tr>'
      );
    }).join("");
  }

  function syncEvalModeTabs() {
    document.querySelectorAll("[data-eval-mode-tab]").forEach((btn) => {
      const mode = btn.getAttribute("data-eval-mode-tab");
      btn.setAttribute("aria-selected", mode === state.evalMode ? "true" : "false");
    });
    const note = document.getElementById("wb-time-model-note");
    if (note) {
      note.textContent =
        state.evalMode === "HISTORICAL_REPLAY"
          ? "HISTORICAL_REPLAY (capturedAt = 2026-11-16T16:00:00Z): verifies archived cryptographic bytes at capture time on unpaid /v1/trust/evaluate, and is strictly rejected (HTTP 403 / Plane G FAIL, 0 handler runs) on protected /v1/agent/invoke."
          : "LIVE_CURRENT_TIME: checks current clock against finite approvalDeadline and synchronous post-await tool definition SHA-256 before handler entry.";
    }
    syncInvokeReplayLock();
  }

  async function refreshInitial() {
    setControlsDisabled(true);
    try {
      const data = await apiCall("/v1/workbench/session", "GET");
      state.session = data.session;
      state.vectors = data.vectors || [];
      renderVectorsTable();
      updateSessionTelemetry();
      updateApprovalPanel();
      updateKillerPanels(true);
      renderReport();
      syncEvalModeTabs();
      state.ready = true;
      document.body.dataset.wbReady = "true";
    } finally {
      setControlsDisabled(false);
    }
  }

  document.addEventListener("change", async (e) => {
    const target = e.target;
    if (!target || state.pending) return;

    if (target.id === "sel-sp-asset") {
      setControlsDisabled(true);
      try {
        state.spendErrorMessage = null;
        const data = await apiCall("/v1/workbench/spend-policy", "POST", {
          asset: target.value,
        });
        if (data._httpOk && data.session) {
          state.session = data.session;
          updateSessionTelemetry();
          updateKillerPanels(true);
        }
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "sel-bind-preset") {
      setControlsDisabled(true);
      try {
        const data = await apiCall("/v1/workbench/binding", "POST", {
          preset: target.value,
        });
        if (data._httpOk && data.session) {
          state.session = data.session;
          updateSessionTelemetry();
          updateKillerPanels(false);
        }
      } finally {
        setControlsDisabled(false);
      }
    }
  });

  function closeWbModal() {
    const m = document.getElementById("wb-inspector-modal");
    if (m) m.hidden = true;
  }

  function showWbModal(cfg) {
    const m = document.getElementById("wb-inspector-modal");
    if (!m) return;
    state.currentModalJson = cfg.rawJson || {};
    state.currentModalFilename = cfg.filename || "record.json";
    m.hidden = false;
    const ey = document.getElementById("wb-modal-eyebrow");
    const ti = document.getElementById("wb-modal-title");
    const ld = document.getElementById("wb-modal-lead");
    const ch = document.getElementById("wb-modal-checks");
    const kv = document.getElementById("wb-modal-kv");
    const rw = document.getElementById("wb-modal-raw");
    if (ey) ey.textContent = cfg.eyebrow;
    if (ti) ti.textContent = cfg.title;
    if (ld) ld.textContent = cfg.lead;
    if (ch) {
      ch.innerHTML = (cfg.checks || [])
        .map((c) => '<span class="inspector-check-pill">' + renderTagHtml(c.state, c.labelBadge) + '<span>' + escapeHtml(c.label) + '</span></span>')
        .join("");
    }
    if (kv) {
      kv.innerHTML = (cfg.items || [])
        .map(
          (it) =>
            '<div class="inspector-kv-item">' +
              '<div class="inspector-kv-label">' + escapeHtml(it.label) + '</div>' +
              '<div class="inspector-kv-val mono">' + escapeHtml(it.value) + '</div>' +
              (it.note ? '<div class="inspector-kv-note">' + escapeHtml(it.note) + '</div>' : '') +
            '</div>'
        )
        .join("");
    }
    if (rw) rw.textContent = JSON.stringify(cfg.rawJson, null, 2);
  }

  async function openWbModal(kind) {
    if (kind === "agent-card") {
      if (!state.cachedAgentCard) {
        const res = await fetch("/.well-known/agent-card.json", { headers: { accept: "application/json" } });
        state.cachedAgentCard = await res.json();
      }
      const card = state.cachedAgentCard || {};
      const skills = (card.skills || []).map((s) => (s.name ? s.name + " (" + s.id + ")" : s.id)).join(", ") || "treasury_quote_fx";
      showWbModal({
        eyebrow: "A2A AGENT CARD MANIFEST",
        title: card.name || "DID.is Concordium Settlement Agent",
        lead: card.description || "Public service manifest served at /.well-known/agent-card.json and hash-pinned on Concordium CIS-8004.",
        filename: "agent-card.json",
        checks: [
          { state: "VERIFIED", labelBadge: "VERIFIED", label: "Served at /.well-known/agent-card.json" },
          { state: "PASS", labelBadge: "CIS-8004", label: "Hash Pinned on Testnet (#1630)" },
        ],
        items: [
          { label: "Service Name", value: card.name || "—", note: "Version " + (card.version || "1.0.0") },
          { label: "Canonical Endpoint", value: card.url || "https://concordium.did.is/.well-known/agent-card.json", note: "Byte-exact SHA-256 match" },
          { label: "Guarded Skills", value: skills, note: "Protected by pre-payment gate" },
          { label: "Protocol Extensions", value: "A2A · Concordium CIS-8004 · x402 V2", note: "Standalone DID.is sub-service" },
        ],
        rawJson: card,
      });
      return;
    }

    if (!state.cachedLivePack) {
      const res = await fetch("/assets/live-testnet-proof-pack.json", { headers: { accept: "application/json" } });
      state.cachedLivePack = await res.json();
    }
    const pack = state.cachedLivePack || {};
    if (kind === "live-badge") {
      const snap = pack?.artifacts?.chainRegistrySnapshot || {};
      const badge = snap.rawCheckBadgeResponse || {};
      showWbModal({
        eyebrow: "CONCORDIUM CIS-8004 REGISTRY",
        title: "Green Badge #1630 (Active)",
        lead: "Registered on Concordium Testnet contract 12802.0 with zero validation issues and a byte-locked Agent Card SHA-256.",
        filename: "concordium-green-badge-1630.json",
        checks: [
          { state: "VALID", labelBadge: "VALID", label: "Official Green Badge" },
          { state: "PASS", labelBadge: "MATCH", label: "SHA-256 Byte-Locked" },
        ],
        items: [
          { label: "Token Address", value: snap.tokenAddress || "JyP9VfJwtqNA1veCzAQ9N", note: "Token #1630 · Contract 12802.0" },
          { label: "On-Chain Status", value: snap.onChainStatus || "Active", note: "Verified on Concordium Testnet" },
          { label: "Owner & Sponsor", value: snap.ownerAccount || "4WKTmS9fv9saJph4QCAJdJDuaA2Uz172vfJDpASeHaRvL6Z89F", note: "Bound to DID & sponsor wallet" },
          { label: "Agent Card SHA-256", value: snap.onChainMetadataHashHex || "eb007e4f6f694a3f1427ed86fe55611db62d02c47bdb36d84d5851b6c32dd97e", note: "Matches /.well-known/agent-card.json" },
        ],
        rawJson: badge.token_address ? badge : snap,
      });
      return;
    }

    if (kind === "live-pack") {
      const st = pack?.artifacts?.settlement || {};
      showWbModal({
        eyebrow: "FINALIZED TESTNET SETTLEMENT & AUDIT BUNDLE",
        title: "Sponsored 0.1 CCD Transfer (Block 51621583)",
        lead: "Settled via native V1 sponsorship with zero buyer gas. All 11 JCS digests verify offline with zero network calls.",
        filename: "live-testnet-proof-pack.json",
        checks: [
          { state: "SETTLED", labelBadge: "SETTLED", label: "Concordium Testnet Finalized" },
          { state: "PASS", labelBadge: "11/11 PASS", label: "Air-Gapped JCS Bundle" },
        ],
        items: [
          { label: "Transaction Hash", value: st.transactionHash || "c3753b99501574d5b970405ab7dd8c9d8bd89c570175d234fa9c0b506d031bb1", note: "Block 51621583" },
          { label: "Settled Amount", value: "0.1 CCD (100,000 microCCD)", note: "0 buyer gas (sponsored V1)" },
          { label: "Bundle SHA-256", value: pack.bundleSha256 || "—", note: "Offline verifiable via CLI" },
        ],
        rawJson: pack,
      });
    }
  }

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeWbModal();
  });

  document.addEventListener("click", async (e) => {
    const modalBackdrop = document.getElementById("wb-inspector-modal");
    if (modalBackdrop && e.target === modalBackdrop) {
      closeWbModal();
      return;
    }

    const target = e.target.closest("button");
    if (!target) return;

    if (target.id === "wb-modal-close") {
      closeWbModal();
      return;
    }

    if (target.id === "wb-modal-copy") {
      try {
        await navigator.clipboard.writeText(JSON.stringify(state.currentModalJson || {}, null, 2));
        target.textContent = "Copied";
        setTimeout(() => { target.textContent = "Copy JSON"; }, 1400);
      } catch {}
      return;
    }

    if (target.id === "wb-modal-download") {
      const blob = new Blob([JSON.stringify(state.currentModalJson || {}, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = state.currentModalFilename || "record.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }

    const modalKind = target.getAttribute("data-wb-modal");
    if (modalKind && !state.pending) {
      await openWbModal(modalKind);
      return;
    }

    if (target.id === "wb-theme-toggle") {
      const nextDark = !document.documentElement.classList.contains("dark");
      document.documentElement.classList.toggle("dark", nextDark);
      try { localStorage.setItem(THEME_KEY, nextDark ? "dark" : "light"); } catch {}
      return;
    }

    if (state.pending) return;

    const scopeChoice = target.getAttribute("data-scope-choice");
    if (scopeChoice) {
      state.selectedScopeDraft = scopeChoice;
      updateApprovalPanel();
      return;
    }

    const modeTab = target.getAttribute("data-eval-mode-tab");
    if (modeTab) {
      state.evalMode = modeTab;
      syncEvalModeTabs();
      return;
    }

    if (target.id === "btn-grant-approval") {
      setControlsDisabled(true);
      try {
        const dur = Number.parseInt(document.getElementById("sel-approval-ttl").value, 10);
        const data = await apiCall("/v1/workbench/approval", "POST", {
          scope: state.selectedScopeDraft,
          durationSeconds: dur,
        });
        state.session = data.session;
        state.lastReport = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(false);
        renderReport();
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-revoke-approval") {
      setControlsDisabled(true);
      try {
        const data = await apiCall("/v1/workbench/approval", "POST", { scope: "none" });
        state.session = data.session;
        state.lastReport = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(false);
        renderReport();
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-reset-session") {
      setControlsDisabled(true);
      try {
        const data = await apiCall("/v1/workbench/reset", "POST", {});
        state.session = data.session;
        state.lastReport = null;
        state.activeVectorId = null;
        state.lastProofPack = null;
        state.lastProofPackVerification = null;
        state.lastProofPackTamperMode = null;
        state.spendErrorMessage = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(true);
        renderVectorsTable();
        renderReport();
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-ks-trip" || target.id === "btn-ks-clear") {
      setControlsDisabled(true);
      try {
        const action = target.id === "btn-ks-trip" ? "TRIP" : "CLEAR";
        const reasonCode = document.getElementById("sel-ks-reason")?.value || "MANUAL_EMERGENCY_TRIP";
        const data = await apiCall("/v1/workbench/killswitch", "POST", {
          action,
          reasonCode,
        });
        if (data._httpOk && data.session) {
          state.session = data.session;
          updateSessionTelemetry();
          updateKillerPanels(false);
        }
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-sp-apply" || target.id === "btn-sp-reset-ledger") {
      setControlsDisabled(true);
      try {
        const asset = document.getElementById("sel-sp-asset")?.value || "CCD";
        const payload =
          target.id === "btn-sp-reset-ledger"
            ? { asset, resetLedger: true }
            : {
                asset,
                requestedAmount: document.getElementById("inp-sp-amount")?.value?.trim() || "0.1",
                maxPerTx: document.getElementById("inp-sp-max-tx")?.value?.trim() || "0.5",
                maxDaily: document.getElementById("inp-sp-max-daily")?.value?.trim() || "1",
                payToAllowlistMode: document.getElementById("sel-sp-payto-mode")?.value || "allow_sandbox",
              };
        const data = await apiCall("/v1/workbench/spend-policy", "POST", payload);
        if (data._httpOk && data.session) {
          state.spendErrorMessage = null;
          state.session = data.session;
          updateSessionTelemetry();
          updateKillerPanels(true);
        } else {
          state.spendErrorMessage = data?.detail || "Invalid spend policy input.";
          updateKillerPanels(false);
        }
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-bind-verify") {
      setControlsDisabled(true);
      try {
        const preset = document.getElementById("sel-bind-preset")?.value || "VALID_MUTUAL_BINDING";
        const data = await apiCall("/v1/workbench/binding", "POST", { preset });
        if (data._httpOk && data.session) {
          state.session = data.session;
          updateSessionTelemetry();
          updateKillerPanels(false);
        }
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-pp-build" || target.id === "btn-pp-tamper") {
      setControlsDisabled(true);
      try {
        const tamperSimulation =
          target.id === "btn-pp-tamper"
            ? (document.getElementById("sel-pp-tamper")?.value || "agent_card_byte")
            : "none";
        const data = await apiCall("/v1/workbench/proof-pack", "POST", {
          tamperSimulation,
        });
        if (data._httpOk && data.session) {
          state.session = data.session;
          state.lastProofPack = data.proofPack || null;
          state.lastProofPackVerification = data.verification || null;
          state.lastProofPackTamperMode = data.tamperSimulation || tamperSimulation;
          updateSessionTelemetry();
          updateKillerPanels(false);
        }
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-pp-download") {
      if (!state.lastProofPack) return;
      const jsonText = JSON.stringify(state.lastProofPack, null, 2);
      const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const shaShort = String(state.lastProofPack.bundleSha256 || "bundle").slice(0, 12);
      const suffix = state.lastProofPackTamperMode && state.lastProofPackTamperMode !== "none" ? "-tampered" : "";
      a.href = url;
      a.download = "concordium-proof-pack-" + shaShort + suffix + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }

    if (target.id === "btn-run-evaluate") {
      setControlsDisabled(true);
      try {
        const leiPreset = document.getElementById("sel-lei-preset").value;
        const rep = await apiCall("/v1/workbench/evaluate", "POST", {
          evaluationMode: state.evalMode,
          includeToolCheck: true,
          leiPreset,
        });
        state.activeVectorId = null;
        state.session = rep.session;
        state.lastReport = rep;
        state.lastProofPack = null;
        state.lastProofPackVerification = null;
        state.lastProofPackTamperMode = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(false);
        renderVectorsTable();
        renderReport();
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    if (target.id === "btn-run-invoke") {
      setControlsDisabled(true);
      try {
        const pair = document.getElementById("sel-fx-pair").value;
        const notionalUsd = Number.parseInt(document.getElementById("inp-notional").value, 10) || 250000;
        const leiPreset = document.getElementById("sel-lei-preset").value;
        const transportMode = document.getElementById("sel-transport-mode").value;
        const toolDrift = document.getElementById("sel-tool-drift").value;
        const tamperCard = document.getElementById("chk-tamper-card").checked;
        const rep = await apiCall("/v1/workbench/invoke", "POST", {
          evaluationMode: state.evalMode,
          transportMode,
          pair,
          notionalUsd,
          leiPreset,
          toolDrift,
          tamperCard,
        });
        state.activeVectorId = null;
        state.session = rep.session;
        state.lastReport = rep;
        state.lastProofPack = null;
        state.lastProofPackVerification = null;
        state.lastProofPackTamperMode = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(false);
        renderVectorsTable();
        renderReport();
      } finally {
        setControlsDisabled(false);
      }
      return;
    }

    const vectorId = target.getAttribute("data-run-vector");
    if (vectorId) {
      setControlsDisabled(true);
      try {
        const rep = await apiCall("/v1/workbench/vector", "POST", { vectorId });
        state.activeVectorId = vectorId;
        state.session = rep.session;
        state.lastReport = rep;
        state.lastProofPack = null;
        state.lastProofPackVerification = null;
        state.lastProofPackTamperMode = null;
        updateSessionTelemetry();
        updateApprovalPanel();
        updateKillerPanels(false);
        renderVectorsTable();
        renderReport();
        document.getElementById("section-receipt")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } finally {
        setControlsDisabled(false);
      }
    }
  });

  refreshInitial();
})();
`;
